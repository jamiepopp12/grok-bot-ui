import type { GrokMuteState, GrokUiState } from "./call-signals";
import { muteTogglePlan, type ToggleRead } from "./mute";

export interface PortResult {
  ok: boolean;
  reason?: string;
}

export interface UiaPort {
  snapshot(): Promise<GrokUiState>;
  clickHangup(): Promise<PortResult>;
  openDeepLink(url: string): Promise<PortResult>;
  clickSidebarBot(name: string): Promise<PortResult>;
  clickEndAndChat(): Promise<PortResult>;
  clickStartVoiceChat(): Promise<PortResult>;
  clickMuteToggle(): Promise<PortResult>;
  boostVolume(): Promise<{ ok: boolean; before: number; after: number; found?: boolean }>;
  sleep(ms: number): Promise<void>;
  now(): number;
  log?(line: string): void;
}

export interface TransferTarget {
  botId: string;
  name: string;
  /** Deep link from bots/wake-map.json. */
  chatUrl?: string | null;
}

export type TransferStage =
  | "queued"
  | "ending-old-call"
  | "opening-target"
  | "resolving-modal"
  | "starting"
  | "verifying";

export type TransferFailReason =
  | "end-failed"
  | "open-failed"
  | "modal-stuck"
  | "start-not-available"
  | "no-hangup"
  | "cancelled"
  | "superseded"
  | "error";

export type TransferOutcome =
  | { ok: true; botId: string; noop?: boolean; state?: GrokUiState }
  | { ok: false; botId: string; reason: TransferFailReason; stage: TransferStage; detail?: string };

export interface TransferJobView {
  id: number;
  botId: string;
  name: string;
  stage: TransferStage;
  startedAt: number;
}

export interface TransferRunnerOptions {
  pollMs?: number;
  endTimeoutMs?: number;
  modalTimeoutMs?: number;
  startTimeoutMs?: number;
  verifyTimeoutMs?: number;
}

export interface TransferRunner {
  startCall(target: TransferTarget, currentBotId: string | null): Promise<TransferOutcome>;
  hangup(): Promise<{ ok: boolean; reason?: string }>;
  setMute(wanted: "on" | "off"): Promise<{ ok: boolean; toggled: boolean; mute: GrokMuteState; reason?: string }>;
  getJob(): TransferJobView | null;
  cancel(): void;
}

const DEFAULT_POLL_MS = 200;
const DEFAULT_END_TIMEOUT_MS = 6000;
const DEFAULT_MODAL_TIMEOUT_MS = 5000;
const DEFAULT_START_TIMEOUT_MS = 6000;
const DEFAULT_VERIFY_TIMEOUT_MS = 10000;
const MUTE_VERIFY_MS = 3000;
/** Max End and chat clicks while the modal stays open. */
const MODAL_MAX_CLICKS = 3;

type StopReason = "cancelled" | "superseded";

class Stop extends Error {
  constructor(readonly reason: StopReason) {
    super(reason);
  }
}

class Fail extends Error {
  constructor(
    readonly reason: TransferFailReason,
    readonly detail?: string,
  ) {
    super(reason);
  }
}

/** On means muted: Grok Bot's Mute button is TogglePattern only. */
function readMute(state: GrokUiState): ToggleRead {
  const raw = String(state.mute).toLowerCase();
  if (raw === "on" || raw === "muted") return "on";
  if (raw === "off" || raw === "unmuted") return "off";
  return "unknown";
}

/**
 * A snapshot taken before the UIA tree is ready is unknown, not a call.
 * Whatever signals it carries (hangup, start, modal, return, mute) are never trusted,
 * so an unknown poll can never be treated as live or as a verified Start.
 */
function trusted(snap: GrokUiState): GrokUiState {
  if (snap.treeReady) return snap;
  return {
    ...snap,
    hangup: false,
    start: false,
    returnToCall: false,
    endChatModal: false,
    mute: "unknown",
  };
}

/**
 * One queue, one writer. Every UI-touching call runs on the same promise chain.
 * A newer startCall (or hangup, or cancel) bumps the generation. The older job
 * sees the bump at its next checkpoint and stops without clicking again.
 */
export function createTransferRunner(port: UiaPort, opts: TransferRunnerOptions = {}): TransferRunner {
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  const endTimeoutMs = opts.endTimeoutMs ?? DEFAULT_END_TIMEOUT_MS;
  const modalTimeoutMs = opts.modalTimeoutMs ?? DEFAULT_MODAL_TIMEOUT_MS;
  const startTimeoutMs = opts.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
  const verifyTimeoutMs = opts.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS;

  let generation = 0;
  let stopReason: StopReason = "cancelled";
  let nextJobId = 0;
  let current: TransferJobView | null = null;
  let tail: Promise<unknown> = Promise.resolve();

  const log = (line: string): void => {
    try {
      port.log?.(line);
    } catch {
      // Logging must never change the outcome.
    }
  };

  /** Every snapshot read goes through here so treeReady: false is never trusted. */
  async function readSnapshot(): Promise<GrokUiState> {
    return trusted(await port.snapshot());
  }

  function bump(reason: StopReason): number {
    stopReason = reason;
    generation += 1;
    return generation;
  }

  /** Checkpoint. A null token is never cancelled (used by mute). */
  function guard(token: number | null): void {
    if (token !== null && token !== generation) throw new Stop(stopReason);
  }

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = tail.then(work, work);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Snapshot until ready() is true. Returns null on timeout. Always checks at least once. */
  async function poll(
    token: number | null,
    timeoutMs: number,
    ready: (snap: GrokUiState) => boolean,
  ): Promise<GrokUiState | null> {
    const deadline = port.now() + timeoutMs;
    for (;;) {
      guard(token);
      const snap = await readSnapshot();
      guard(token);
      if (ready(snap)) return snap;
      if (port.now() >= deadline) return null;
      await port.sleep(pollMs);
    }
  }

  async function runTransfer(
    token: number,
    job: TransferJobView,
    target: TransferTarget,
    currentBotId: string | null,
  ): Promise<TransferOutcome> {
    guard(token);
    job.stage = "ending-old-call";
    const first = await readSnapshot();
    guard(token);

    if (first.hangup && currentBotId === target.botId) {
      log(`transfer noop already live on ${target.botId}`);
      return { ok: true, noop: true, botId: target.botId };
    }

    // Step 1: end the old call. On failure click nothing else.
    if (first.hangup) {
      const hit = await port.clickHangup();
      guard(token);
      if (!hit.ok) throw new Fail("end-failed", hit.reason);
      const gone = await poll(token, endTimeoutMs, (snap) => !snap.hangup);
      if (!gone) throw new Fail("end-failed", "hang up still present");
    }
    // Hang up is not mounted now (either it never was, or we just watched it go).
    let hangupAbsentSeen = true;

    // Step 2: open the target. Deep link whenever there is one. Any summon "started" claim is ignored.
    // When the deep link cannot open (for example grokbot:// is not registered), fall back to the
    // sidebar click, as 2.4.3 did through planTransferDrive.
    job.stage = "opening-target";
    const url = target.chatUrl?.trim();
    let opened = url ? await port.openDeepLink(url) : await port.clickSidebarBot(target.name);
    guard(token);
    if (!opened.ok && url) {
      log(`transfer deep link failed ${opened.reason ?? "unknown"}; sidebar fallback`);
      opened = await port.clickSidebarBot(target.name);
      guard(token);
    }
    if (!opened.ok) throw new Fail("open-failed", opened.reason);

    // Step 3: End and chat modal, if one shows up.
    // If a click is swallowed and the modal is still open, click again (up to
    // MODAL_MAX_CLICKS), spaced so all attempts fit inside modalTimeoutMs.
    job.stage = "resolving-modal";
    const modalDeadline = port.now() + modalTimeoutMs;
    const retryGapMs = Math.max(pollMs, Math.floor(modalTimeoutMs / MODAL_MAX_CLICKS));
    let modalSeen = false;
    let clicks = 0;
    let lastClickAt = 0;
    for (;;) {
      guard(token);
      const snap = await readSnapshot();
      guard(token);
      if (snap.endChatModal) {
        modalSeen = true;
        // No new click once the modal window is spent (a legacy click can take up to 4 s).
        const inWindow = port.now() < modalDeadline;
        const due =
          inWindow && (clicks === 0 || (clicks < MODAL_MAX_CLICKS && port.now() - lastClickAt >= retryGapMs));
        if (due) {
          clicks += 1;
          lastClickAt = port.now();
          if (clicks > 1) log(`end-and-chat retry ${clicks}/${MODAL_MAX_CLICKS}`);
          const hit = await port.clickEndAndChat();
          guard(token);
          // The legacy start-voice-chat path clicks End and chat, waits up to 4 s for Start, and reports
          // ok:false (start-not-available) when the modal stays open. That is a swallowed click, not a
          // failure: the next snapshot decides, and only the modal deadline fails modal-stuck.
          if (!hit.ok) {
            if (hit.reason === "click-refused") throw new Fail("modal-stuck", hit.reason);
            log(`end-and-chat click not confirmed ${hit.reason ?? "unknown"}; modal recheck`);
          }
        }
      } else {
        clicks = 0;
        const resolved = modalSeen ? !snap.hangup || snap.start : snap.start || snap.hangup;
        if (resolved) {
          if (!snap.hangup) hangupAbsentSeen = true;
          break;
        }
      }
      if (port.now() >= modalDeadline) {
        if (modalSeen) throw new Fail("modal-stuck", "modal did not resolve");
        break; // No modal ever appeared. Step 4 has its own timeout.
      }
      await port.sleep(pollMs);
    }

    // Step 4: Start voice chat (or already live after End and chat).
    job.stage = "starting";
    const ready = await poll(token, startTimeoutMs, (snap) => snap.start || (snap.hangup && hangupAbsentSeen));
    if (!ready) throw new Fail("start-not-available", "no start button and no live call");
    if (!ready.hangup) {
      const hit = await port.clickStartVoiceChat();
      guard(token);
      if (!hit.ok) throw new Fail("start-not-available", hit.reason);
    }
    const startSeq = ready.seq;

    // Step 5: verify a real Hang up. Never assume live.
    job.stage = "verifying";
    const live = await poll(
      token,
      verifyTimeoutMs,
      (snap) => snap.hangup && (hangupAbsentSeen || snap.seq > startSeq),
    );
    if (!live) throw new Fail("no-hangup", "Hang up never appeared");

    // Best effort. Never fails the transfer.
    void Promise.resolve()
      .then(() => port.boostVolume())
      .then((res) => log(`boost-volume ok=${res.ok} before=${res.before} after=${res.after}`))
      .catch(() => log("boost-volume failed"));

    log(`transfer verified ${target.botId}`);
    return { ok: true, botId: target.botId, state: live };
  }

  function startCall(target: TransferTarget, currentBotId: string | null): Promise<TransferOutcome> {
    const token = bump("superseded");
    const job: TransferJobView = {
      id: (nextJobId += 1),
      botId: target.botId,
      name: target.name,
      stage: "queued",
      startedAt: port.now(),
    };
    current = job;
    return enqueue(async (): Promise<TransferOutcome> => {
      try {
        return await runTransfer(token, job, target, currentBotId);
      } catch (err) {
        const base = { ok: false as const, botId: target.botId, stage: job.stage };
        if (err instanceof Stop) {
          log(`transfer ${err.reason} at ${job.stage}`);
          return { ...base, reason: err.reason };
        }
        if (err instanceof Fail) {
          log(`transfer failed ${err.reason} at ${job.stage}${err.detail ? `: ${err.detail}` : ""}`);
          return { ...base, reason: err.reason, detail: err.detail };
        }
        const detail = err instanceof Error ? err.message : String(err);
        log(`transfer error at ${job.stage}: ${detail}`);
        return { ...base, reason: "error", detail };
      } finally {
        if (current === job) current = null;
      }
    });
  }

  function hangup(): Promise<{ ok: boolean; reason?: string }> {
    const token = bump("cancelled"); // A hang-up request stops any transfer in flight.
    current = null;
    return enqueue(async () => {
      try {
        guard(token);
        const snap = await readSnapshot();
        guard(token);
        if (!snap.hangup) {
          return snap.returnToCall ? { ok: false, reason: "call-not-visible" } : { ok: true, reason: "no-active-call" };
        }
        const hit = await port.clickHangup();
        guard(token);
        if (!hit.ok) return { ok: false, reason: hit.reason ?? "end-failed" };
        const gone = await poll(token, endTimeoutMs, (s) => !s.hangup);
        return gone ? { ok: true } : { ok: false, reason: "end-failed" };
      } catch (err) {
        if (err instanceof Stop) return { ok: false, reason: err.reason };
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
    });
  }

  function setMute(
    wanted: "on" | "off",
  ): Promise<{ ok: boolean; toggled: boolean; mute: GrokMuteState; reason?: string }> {
    return enqueue(async () => {
      const snap = await readSnapshot();
      const plan = muteTogglePlan(readMute(snap), wanted);
      if (!plan.needsToggle) return { ok: true, toggled: false, mute: snap.mute };

      const hit = await port.clickMuteToggle();
      if (!hit.ok) return { ok: false, toggled: false, mute: snap.mute, reason: hit.reason ?? "mute-click-failed" };

      let last = snap;
      const verified = await poll(null, MUTE_VERIFY_MS, (next) => {
        last = next;
        return readMute(next) === wanted;
      });
      if (verified) return { ok: true, toggled: true, mute: verified.mute };
      return { ok: false, toggled: true, mute: last.mute, reason: "mute-not-verified" };
    });
  }

  function getJob(): TransferJobView | null {
    return current ? { ...current } : null;
  }

  function cancel(): void {
    bump("cancelled");
    current = null;
  }

  return { startCall, hangup, setMute, getJob, cancel };
}
