import { execFile } from "node:child_process";

export const CALL_VOLUME_EXEC_TIMEOUT_MS = 4000;
export const CALL_VOLUME_PID_CACHE_MS = 15000;
export const GROK_PID_COMMAND =
  "Get-Process -Name 'GrokBot','Grok Bot' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id";

export interface ExecOptions {
  timeout: number;
  windowsHide: boolean;
  encoding: "utf8";
}
export type ExecFn = (file: string, args: string[], options: ExecOptions) => Promise<string>;
export interface CallVolumeResult {
  ok: boolean;
  detail: string;
}
export interface CallVolumeRunnerOptions {
  scriptPath: string;
  exec?: ExecFn;
  now?: () => number;
}
export type CallVolumeRunner = ReturnType<typeof createCallVolumeRunner>;

/** Async execFile wrapper. Rejects on error or timeout. */
export const nodeExec: ExecFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });

export function parsePids(out: string): number[] {
  const pids = out
    .split(/\s+/)
    .map((part) => Number(part))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
  return [...new Set(pids)];
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createCallVolumeRunner(opts: CallVolumeRunnerOptions) {
  const exec = opts.exec ?? nodeExec;
  const now = opts.now ?? Date.now;
  const execOpts: ExecOptions = { timeout: CALL_VOLUME_EXEC_TIMEOUT_MS, windowsHide: true, encoding: "utf8" };

  let cache: { pids: number[]; at: number } | null = null;
  let lastApplied: number | null = null;
  let inflight: { level: number; promise: Promise<CallVolumeResult> } | null = null;

  async function getPids(): Promise<number[]> {
    if (cache && now() - cache.at < CALL_VOLUME_PID_CACHE_MS) return cache.pids;
    try {
      const out = await exec("powershell", ["-NoProfile", "-Command", GROK_PID_COMMAND], execOpts);
      const pids = parsePids(out);
      cache = pids.length ? { pids, at: now() } : null; // found=0 -> never cache
      return pids;
    } catch {
      cache = null;
      return [];
    }
  }

  async function run(clamped: number): Promise<CallVolumeResult> {
    const pids = await getPids();
    if (!pids.length) {
      return {
        ok: false,
        detail: `before=none after=${clamped.toFixed(2)} note=No Grok Bot audio session yet. ISimpleAudioVolume cannot exceed 1.0.`,
      };
    }
    let failed = false;
    const details = await Promise.all(
      pids.map(async (pid) => {
        try {
          const out = await exec(
            "powershell",
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", opts.scriptPath, "-ProcessId", String(pid), "-Level", String(clamped)],
            execOpts,
          );
          return out.trim();
        } catch (error) {
          failed = true;
          return errorText(error);
        }
      }),
    );
    const ok = details.some((line) => line.includes("found=1"));
    if (failed || !ok) cache = null; // stale PIDs: refetch next time
    if (ok) lastApplied = clamped;
    return { ok, detail: details[0] || `before=none after=${clamped.toFixed(2)}` };
  }

  function apply(clamped: number): Promise<CallVolumeResult> {
    if (lastApplied !== null && clamped === lastApplied) {
      return Promise.resolve({ ok: true, detail: "skipped already-at-target" });
    }
    if (inflight && inflight.level === clamped) return inflight.promise;
    const promise: Promise<CallVolumeResult> = run(clamped).finally(() => {
      if (inflight && inflight.promise === promise) inflight = null;
    });
    inflight = { level: clamped, promise };
    return promise;
  }

  return {
    apply,
    /** Forget PIDs and last applied level (call when a new Grok call session starts). */
    reset(): void {
      cache = null;
      lastApplied = null;
    },
  };
}
