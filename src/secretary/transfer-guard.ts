import type { UiaPort, PortResult } from "./transfer";

export interface StepGuardOptions {
  /** Per-call timeout for reads (snapshot). Default 5000. */
  readTimeoutMs?: number;
  /** Per-call timeout for clicks/drive actions. Default 12000. */
  actionTimeoutMs?: number;
  /** Max retries after a snapshot timeout or error (so up to 1 + snapshotRetries attempts). Default 3. */
  snapshotRetries?: number;
  /**
   * Sleep (ms) before retry N (1-based) is backoff[N - 1], falling back to 1500 past the end of the list.
   * A value of 0 skips the sleep. Default [400, 800, 1500].
   */
  snapshotBackoffMs?: readonly number[];
  /** Optional timer injection for tests. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

export interface StepTimers {
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

export class StepTimeoutError extends Error {
  readonly step: string;
  readonly ms: number;

  constructor(step: string, ms: number) {
    super(`step "${step}" timed out after ${ms}ms`);
    this.name = "StepTimeoutError";
    this.step = step;
    this.ms = ms;
    Object.setPrototypeOf(this, StepTimeoutError.prototype);
  }
}

interface TimerGlobals {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
}

function defaultSetTimer(fn: () => void, ms: number): unknown {
  return (globalThis as unknown as TimerGlobals).setTimeout(fn, ms);
}

function defaultClearTimer(h: unknown): void {
  (globalThis as unknown as TimerGlobals).clearTimeout(h);
}

/**
 * Race a promise against a timer. The timer is cleared as soon as the
 * promise settles, so a normal resolve adds no delay.
 */
export function withStepTimeout<T>(
  p: Promise<T>,
  ms: number,
  step: string,
  timers?: StepTimers,
): Promise<T> {
  const setT = timers?.setTimer ?? defaultSetTimer;
  const clearT = timers?.clearTimer ?? defaultClearTimer;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const handle = setT(() => {
      if (settled) return;
      settled = true;
      reject(new StepTimeoutError(step, ms));
    }, ms);
    p.then(
      (v) => {
        if (settled) return;
        settled = true;
        clearT(handle);
        resolve(v);
      },
      (e) => {
        if (settled) return;
        settled = true;
        clearT(handle);
        reject(e);
      },
    );
  });
}

const SLOW_LOG_MS = 1500;

/** fix37: snapshot retries after a timeout/error (was 1). */
const DEFAULT_SNAPSHOT_RETRIES = 3;
/** fix37: sleep before retry N is [N - 1]; past the end of the list the last-resort value below is used. */
const DEFAULT_SNAPSHOT_BACKOFF_MS: readonly number[] = [400, 800, 1500];
const SNAPSHOT_BACKOFF_FALLBACK_MS = 1500;

type ActionKey =
  | "clickHangup"
  | "openDeepLink"
  | "clickSidebarBot"
  | "clickEndAndChat"
  | "clickStartVoiceChat"
  | "clickMuteToggle";

type BoostResult = Awaited<ReturnType<UiaPort["boostVolume"]>>;

function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

export function guardPort(
  port: UiaPort,
  log: (line: string) => void,
  opts: StepGuardOptions = {},
): UiaPort {
  const readMs = opts.readTimeoutMs ?? 5000;
  const actionMs = opts.actionTimeoutMs ?? 12000;
  const timers: StepTimers = { setTimer: opts.setTimer, clearTimer: opts.clearTimer };

  const rawRetries = opts.snapshotRetries ?? DEFAULT_SNAPSHOT_RETRIES;
  const maxRetries = Number.isFinite(rawRetries) ? Math.max(0, Math.floor(rawRetries)) : DEFAULT_SNAPSHOT_RETRIES;
  const backoffList = opts.snapshotBackoffMs ?? DEFAULT_SNAPSHOT_BACKOFF_MS;
  /** Backoff before retry `attempt` (1-based). Returns 0 when no sleep is wanted. */
  const backoffFor = (attempt: number): number => {
    const v = backoffList[attempt - 1] ?? SNAPSHOT_BACKOFF_FALLBACK_MS;
    return Number.isFinite(v) && v > 0 ? v : 0;
  };

  /** Run one underlying call with a timeout; log only if slow (and not timed out). */
  async function timed<T>(step: string, ms: number, call: () => Promise<T>): Promise<T> {
    const start = port.now();
    try {
      const v = await withStepTimeout(call(), ms, step, timers);
      const elapsed = port.now() - start;
      if (elapsed > SLOW_LOG_MS) log(`transfer-guard ${step} ms=${elapsed}`);
      return v;
    } catch (e) {
      if (!(e instanceof StepTimeoutError)) {
        const elapsed = port.now() - start;
        if (elapsed > SLOW_LOG_MS) log(`transfer-guard ${step} ms=${elapsed}`);
      }
      throw e;
    }
  }

  const snapshot: UiaPort["snapshot"] = (async (...args: unknown[]) => {
    const call = () =>
      (port.snapshot as (...a: unknown[]) => Promise<unknown>).apply(port, args);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await timed("snapshot", readMs, call);
      } catch (e) {
        if (attempt >= maxRetries) {
          // Out of retries: log the final failure and let the caller decide.
          if (e instanceof StepTimeoutError) {
            log(`transfer-guard snapshot timeout ms=${readMs}`);
          } else {
            log(`transfer-guard snapshot error=${errText(e)}`);
          }
          throw e;
        }
        const next = attempt + 1;
        if (e instanceof StepTimeoutError) {
          log(`transfer-guard snapshot timeout ms=${readMs} retry ${next}/${maxRetries}`);
        } else {
          log(`transfer-guard snapshot error=${errText(e)} retry ${next}/${maxRetries}`);
        }
        const wait = backoffFor(next);
        if (wait > 0) await port.sleep(wait);
      }
    }
  }) as UiaPort["snapshot"];

  function guardAction<K extends ActionKey>(key: K): UiaPort[K] {
    const fn = (async (...args: unknown[]): Promise<PortResult> => {
      try {
        return await timed(key, actionMs, () =>
          (port[key] as unknown as (...a: unknown[]) => Promise<PortResult>).apply(port, args),
        );
      } catch (e) {
        if (e instanceof StepTimeoutError) {
          log(`transfer-guard ${key} timeout ms=${actionMs}`);
          return { ok: false, reason: "step-timeout" } as PortResult;
        }
        log(`transfer-guard ${key} error=${errText(e)}`);
        return { ok: false, reason: "step-error" } as PortResult;
      }
    });
    return fn as unknown as UiaPort[K];
  }

  const boostVolume: UiaPort["boostVolume"] = async (...args: unknown[]) => {
    try {
      return await timed("boostVolume", actionMs, () =>
        (port.boostVolume as unknown as (...a: unknown[]) => Promise<BoostResult>).apply(
          port,
          args,
        ),
      );
    } catch (e) {
      if (e instanceof StepTimeoutError) {
        log(`transfer-guard boostVolume timeout ms=${actionMs}`);
      } else {
        log(`transfer-guard boostVolume error=${errText(e)}`);
      }
      return { ok: false, before: 0, after: 0 };
    }
  };

  const guarded: UiaPort = {
    ...port,
    snapshot,
    clickHangup: guardAction("clickHangup"),
    openDeepLink: guardAction("openDeepLink"),
    clickSidebarBot: guardAction("clickSidebarBot"),
    clickEndAndChat: guardAction("clickEndAndChat"),
    clickStartVoiceChat: guardAction("clickStartVoiceChat"),
    clickMuteToggle: guardAction("clickMuteToggle"),
    boostVolume,
    sleep: (ms: number) => port.sleep(ms),
    now: () => port.now(),
  };
  if (port.log) {
    guarded.log = (line: string) => port.log!(line);
  }
  return guarded;
}
