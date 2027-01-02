/**
 * fix30: cat yawn idle rotation. cat-yawn (4050 ms) starts and ends on the sit pose, which is frame 0 of sit and sleep.
 * Pure TypeScript (no React / DOM) so it can be unit-tested in vitest.
 */

export const CAT_YAWN_ID = "cat-yawn";
export const CAT_YAWN_MS = 4050;
/** Sit and sleep loops are 61 frames at 20 fps. */
export const CAT_LOOP_MS = 3050;
export const CAT_YAWN_MIN_DWELLS = 3;
export const CAT_YAWN_MAX_DWELLS = 5;
export const CAT_YAWN_TIMER_MIN_MS = 20_000;
export const CAT_YAWN_TIMER_MAX_MS = 40_000;

function unit(random: () => number): number {
  const v = random();
  return Number.isFinite(v) && v >= 0 ? Math.min(v, 0.999999999) : 0;
}

export interface CatYawnState {
  /** Sit/sleep dwells entered since the last yawn. */
  dwells: number;
  /** Yawn on this dwell (3..5). */
  target: number;
}

export function newCatYawnState(random: () => number = Math.random): CatYawnState {
  const span = CAT_YAWN_MAX_DWELLS - CAT_YAWN_MIN_DWELLS + 1;
  return { dwells: 0, target: CAT_YAWN_MIN_DWELLS + Math.floor(unit(random) * span) };
}

/** Call when the cat enters a sit/sleep dwell. yawn=true means start the yawn now (it replaces the start of the dwell). */
export function stepCatYawnDwell(
  state: CatYawnState,
  random: () => number = Math.random,
): { state: CatYawnState; yawn: boolean } {
  const dwells = state.dwells + 1;
  if (dwells >= state.target) return { state: newCatYawnState(random), yawn: true };
  return { state: { ...state, dwells }, yawn: false };
}

/** Delay (20-40 s) before a yawn inside a long dwell, a whole number of sit loops so it lands on the loop seam. */
export function catYawnTimerMs(random: () => number = Math.random): number {
  const lo = Math.ceil(CAT_YAWN_TIMER_MIN_MS / CAT_LOOP_MS);
  const hi = Math.floor(CAT_YAWN_TIMER_MAX_MS / CAT_LOOP_MS);
  return (lo + Math.floor(unit(random) * (hi - lo + 1))) * CAT_LOOP_MS;
}

/**
 * Clip to request. Only a sit base clip can become cat-yawn; walk/trot/groom/pounce/chase/sleep are never replaced
 * (cat-yawn starts and ends on the sit pose, so playing it over sleep would pop), and no yawn in a call, with reduced motion, or when cat-yawn is missing.
 */
export function catIdleVariant<T extends string>(
  baseClip: T,
  opts: { yawning: boolean; yawnAvailable: boolean; reducedMotion: boolean; inCall: boolean },
): T | typeof CAT_YAWN_ID {
  if (!opts.yawning || !opts.yawnAvailable || opts.reducedMotion || opts.inCall) return baseClip;
  return baseClip === "sit" ? CAT_YAWN_ID : baseClip;
}
