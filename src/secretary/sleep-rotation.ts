/**
 * fix30: sleep idle rotation. After every 2-4 completed sleep loops, play sleep-roll once, then go back to the sleep loop.
 * sleep-roll's first/last frame equal the sleep endpoints, so the swap at a loop seam is invisible.
 * Pure TypeScript (no React / DOM) so it can be unit-tested in vitest.
 */

export const SLEEP_CLIP_ID = "sleep";
export const SLEEP_ROLL_ID = "sleep-roll";
/** Duration of one sleep loop (ms). */
export const SLEEP_LOOP_MS = 6042;
/** Duration of sleep-roll (ms). */
export const SLEEP_ROLL_MS = 6042;
export const SLEEP_ROLL_MIN_LOOPS = 2;
export const SLEEP_ROLL_MAX_LOOPS = 4;

export type SleepVariant = "sleep" | "sleep-roll";

export interface SleepRotationState {
  variant: SleepVariant;
  /** Completed sleep loops since the last roll. */
  loops: number;
  /** Loops to complete before the next roll (2..4). */
  target: number;
}

export type SleepRotationEvent = "loop" | "roll-ended";

function unit(random: () => number): number {
  const v = random();
  return Number.isFinite(v) && v >= 0 ? Math.min(v, 0.999999999) : 0;
}

/** Random whole number of sleep loops before the next roll, in [MIN, MAX]. */
export function loopsBeforeRoll(random: () => number = Math.random): number {
  const span = SLEEP_ROLL_MAX_LOOPS - SLEEP_ROLL_MIN_LOOPS + 1;
  return SLEEP_ROLL_MIN_LOOPS + Math.floor(unit(random) * span);
}

export function newSleepRotation(random: () => number = Math.random): SleepRotationState {
  return { variant: "sleep", loops: 0, target: loopsBeforeRoll(random) };
}

/** Which variant plays after `loopCount` completed sleep loops, given the target. */
export function nextSleepVariant(loopCount: number, target: number): SleepVariant {
  return loopCount >= target ? "sleep-roll" : "sleep";
}

/** State machine step. "loop" = one sleep loop completed; "roll-ended" = sleep-roll finished. */
export function stepSleepRotation(
  state: SleepRotationState,
  event: SleepRotationEvent,
  random: () => number = Math.random,
): SleepRotationState {
  if (event === "loop") {
    if (state.variant !== "sleep") return state;
    const loops = state.loops + 1;
    return { ...state, loops, variant: nextSleepVariant(loops, state.target) };
  }
  if (state.variant !== "sleep-roll") return state;
  return newSleepRotation(random);
}

/** Rotation runs only while Popp Bot is sleeping, sleep-roll exists, and reduced motion is off. */
export function sleepRotationEnabled(input: { sleeping: boolean; rollAvailable: boolean; reducedMotion: boolean }): boolean {
  return input.sleeping && input.rollAvailable && !input.reducedMotion;
}

/** A wake/unmute transition must wait while sleep-roll is playing (it would otherwise cut into a standing pose). */
export function sleepRollBlocksTransition(state: SleepRotationState): boolean {
  return state.variant === "sleep-roll";
}
