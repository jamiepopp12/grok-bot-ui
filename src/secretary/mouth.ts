/**
 * Mouth openness follows the Grok Bot audio peak.
 * Attack is quicker than the close so short syllables still read, and every
 * value between 0 and 1 is a frame, not a four-step cycle.
 */
export function mouthOpenness(level: number, previous: number): number {
  const target = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
  const from = Number.isFinite(previous) ? Math.min(1, Math.max(0, previous)) : 0;
  const rate = target > from ? 0.55 : 0.32;
  return from + (target - from) * rate;
}

/** How long to wait so the next clip starts on the shared rest frame. */
export function loopSwapDelay(elapsedMs: number, durationMs: number, windowMs = 50): number {
  if (!Number.isFinite(durationMs) || durationMs <= windowMs) return 0;
  const elapsed = Number.isFinite(elapsedMs) ? elapsedMs : 0;
  const into = ((elapsed % durationMs) + durationMs) % durationMs;
  if (into <= windowMs || durationMs - into <= windowMs) return 0;
  return Math.max(0, durationMs - into);
}
