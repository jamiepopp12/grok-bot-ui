/** Extra quiet time after the setting, so a late reply is not cut off. */
export const SILENCE_GRACE_MS = 3000;
export const DEFAULT_SILENCE_SEC = 60;

export interface SilenceClock {
  quietSince: number | null;
  hangup: boolean;
  /** Seconds left once the deadline is inside five seconds, including grace. */
  hangupIn: number | null;
}

export function stepSilence(
  quietSince: number | null,
  now: number,
  active: boolean,
  timeoutSec: number,
  graceMs = SILENCE_GRACE_MS,
): SilenceClock {
  if (active) return { quietSince: null, hangup: false, hangupIn: null };
  const since = quietSince ?? now;
  const limit = Math.max(0, timeoutSec) * 1000 + graceMs;
  const elapsed = now - since;
  if (elapsed >= limit) return { quietSince: since, hangup: true, hangupIn: null };
  const remain = limit - elapsed;
  return {
    quietSince: since,
    hangup: false,
    hangupIn: remain <= 5000 ? Math.max(1, Math.ceil(remain / 1000)) : null,
  };
}

/**
 * First launch of 2.0. A saved 30 second hang-up (the 1.x default) moves to 60 once.
 * A later choice of 30 is kept, because the flag is already set.
 */
export function migrateSilenceDefault(raw: {
  silenceSeconds?: unknown;
  silenceDefault60?: unknown;
}): { silenceSeconds?: number; silenceDefault60: boolean; changed: boolean } {
  if (raw.silenceDefault60 === true) return { silenceDefault60: true, changed: false };
  if (raw.silenceSeconds === 30) return { silenceSeconds: DEFAULT_SILENCE_SEC, silenceDefault60: true, changed: true };
  return { silenceDefault60: true, changed: true };
}
