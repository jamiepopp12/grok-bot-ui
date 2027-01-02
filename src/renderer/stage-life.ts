// Pure stage-life module: no React, no DOM.
// x: normalized stage x (0 left .. 1 right). depth d: 0 = front (Popp Bot's normal spot), 1 = far back near horizon.

export const FRONT_Y = 0.75;
export const BACK_Y = 0.575;
export const FRONT_SCALE = 1.0;
export const BACK_SCALE = 0.24;

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Quintic smootherstep: zero velocity AND zero acceleration at both ends. */
const smooth = (t: number): number => {
  const c = clamp01(t);
  return c * c * c * (c * (c * 6 - 15) + 10);
};
const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
/** Smooth run-up curve: accelerates from tiny in the far background, decelerates cleanly at front center. */
const easeRunIn = (t: number): number => {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};
const seg = (t: number, start: number, dur: number): number => clamp01((t - start) / dur);

export function depthToFloorY(d: number): number {
  // Subtle perspective foreshortening along the floor plane.
  const c = clamp01(d);
  const persp = c / (1 + 0.35 * (1 - c));
  return lerp(FRONT_Y, BACK_Y, clamp01(persp));
}

export function depthToScale(d: number): number {
  // True 1/z perspective scaling: exact endpoints FRONT_SCALE (d=0) and BACK_SCALE (d=1),
  // strictly monotonically decreasing, realistic foreshortening as Popp Bot approaches from far back.
  const c = clamp01(d);
  const invFront = 1 / FRONT_SCALE;
  const invBack = 1 / BACK_SCALE;
  return 1 / lerp(invFront, invBack, c);
}

/**
 * zIndex for the actor from its floor Y. Larger floorY = closer to the camera = drawn on top.
 * The component must use this consistently with the cat (1 + round(y*1000)) and
 * ball (2 + round(y*1000)) zIndex values inside the room props layer.
 */
export function depthZIndex(floorY: number): number {
  return Math.round((Number.isFinite(floorY) ? floorY : FRONT_Y) * 1000);
}

export type LifeRoutineId = "stroll-back" | "drink-trip" | "run-up";
export type LifeClip =
  | "normal"
  | "walk-left"
  | "walk-left-drink"
  | "walk-right"
  | "walk-away"
  | "walk-toward"
  | "run-left"
  | "run-right"
  | "idle-drink";

export interface LifePose {
  x: number;
  depth: number;
  clip: LifeClip;
  opacity: number;
  /** drink prop opacity 0..1 */
  drink: number;
  done: boolean;
}

const ROUTINES: LifeRoutineId[] = ["stroll-back", "drink-trip", "run-up"];
const DURATIONS: Record<LifeRoutineId, number> = {
  "stroll-back": 11000,
  "drink-trip": 15000,
  "run-up": 7000,
};

export function routineDurationMs(id: LifeRoutineId): number {
  return DURATIONS[id];
}

const pose = (
  x: number,
  depth: number,
  clip: LifeClip,
  opacity = 1,
  drink = 0,
  done = false,
): LifePose => ({ x, depth, clip, opacity, drink, done });

const END_POSE = (): LifePose => pose(0.5, 0, "normal", 1, 0, true);

export function routinePoseAt(id: LifeRoutineId, tMs: number): LifePose {
  const t = Number.isFinite(tMs) ? tMs : 0;
  if (t >= DURATIONS[id]) return END_POSE();

  if (id === "stroll-back") {
    // hold 1000, away 3500, pause 1500, toward 4000, hold 1000
    if (t <= 1000) return pose(0.5, 0, "normal");
    if (t <= 4500) {
      const p = smooth(seg(t, 1000, 3500));
      return pose(lerp(0.5, 0.56, p), 0.85 * p, "walk-away");
    }
    if (t <= 6000) return pose(0.56, 0.85, "normal");
    if (t <= 10000) {
      const p = smooth(seg(t, 6000, 4000));
      return pose(lerp(0.56, 0.5, p), lerp(0.85, 0, p), "walk-toward");
    }
    return pose(0.5, 0, "normal");
  }

  if (id === "drink-trip") {
    // out 3000, hidden 1200, in 3500, idle 4500, fade 1200, hold 1600
    if (t <= 3000) {
      const p = smooth(seg(t, 0, 3000));
      const x = lerp(0.5, -0.15, p);
      const edgeFade = x < 0.04 ? clamp01((x + 0.12) / 0.16) : 1;
      return pose(x, lerp(0, 0.1, p), "walk-left", edgeFade);
    }
    if (t <= 4200) return pose(-0.15, 0.1, "walk-left", 0);
    if (t <= 7700) {
      const p = smooth(seg(t, 4200, 3500));
      const x = lerp(1.15, 0.5, p);
      const edgeFade = x > 0.96 ? clamp01((1.12 - x) / 0.16) : 1;
      return pose(x, lerp(0.1, 0, p), "walk-left-drink", edgeFade, 1);
    }
    if (t <= 12200) return pose(0.5, 0, "idle-drink", 1, 1);
    if (t <= 13400) return pose(0.5, 0, "idle-drink", 1, 1 - smooth(seg(t, 12200, 1200)));
    return pose(0.5, 0, "normal", 1, 0);
  }

  // run-up: run 3500 from tiny far back with smooth perspective ease-in-out, then hold 3500
  if (t <= 3500) {
    const p = easeRunIn(seg(t, 0, 3500));
    const fadeIn = smooth(seg(t, 0, 450));
    return pose(0.5, lerp(1, 0, p), "walk-toward", 0.35 + 0.65 * fadeIn);
  }
  return pose(0.5, 0, "normal");
}

export interface LifeSchedulerState {
  nextAt: number;
  lastId: LifeRoutineId | null;
}

const range = (rng: () => number, min: number, max: number): number => lerp(min, max, clamp01(rng()));

export function initialLifeScheduler(now: number, rng: () => number = Math.random): LifeSchedulerState {
  return { nextAt: now + range(rng, 25000, 45000), lastId: null };
}

export interface LifeSchedulerInput {
  now: number;
  state: LifeSchedulerState;
  /** in call, listening, sleeping, transferring, demo, reduced motion */
  busy: boolean;
  routineActive: boolean;
  rng?: () => number;
}

export function stepLifeScheduler(input: LifeSchedulerInput): {
  start: LifeRoutineId | null;
  state: LifeSchedulerState;
} {
  const { now, state, busy, routineActive } = input;
  const rng = input.rng ?? Math.random;
  if (busy || routineActive) {
    return { start: null, state: { ...state, nextAt: Math.max(state.nextAt, now + 15000) } };
  }
  if (now < state.nextAt) return { start: null, state };
  const choices = ROUTINES.filter((r) => r !== state.lastId);
  const idx = Math.min(choices.length - 1, Math.floor(clamp01(rng()) * choices.length));
  const start = choices[idx];
  return { start, state: { nextAt: now + range(rng, 45000, 90000), lastId: start } };
}

export const INTERRUPT_RETURN_MS = 400;

export interface ReturnTween {
  fromX: number;
  fromDepth: number;
  startAt: number;
}

export function interruptReturnPose(tw: ReturnTween, now: number): { x: number; depth: number; done: boolean } {
  if (!Number.isFinite(tw.fromX) || tw.fromX < 0 || tw.fromX > 1) return { x: 0.5, depth: 0, done: true };
  const elapsed = now - tw.startAt;
  if (elapsed >= INTERRUPT_RETURN_MS) return { x: 0.5, depth: 0, done: true };
  const e = easeOut(elapsed / INTERRUPT_RETURN_MS);
  return { x: lerp(tw.fromX, 0.5, e), depth: lerp(clamp01(tw.fromDepth), 0, e), done: false };
}

export type LifeDemo = "far-back" | "mid-walk" | "drink-entry" | "run-up-close";

export function demoLifePose(demo: LifeDemo): LifePose {
  switch (demo) {
    case "far-back":
      return pose(0.56, 0.85, "walk-away");
    case "mid-walk":
      return pose(lerp(0.5, 0.56, 0.45 / 0.85), 0.45, "walk-away");
    case "drink-entry":
      return pose(0.8, 0.04, "walk-left-drink", 1, 1);
    case "run-up-close":
      return pose(0.5, 0.12, "walk-toward");
  }
}

export function isInterruptingDeskState(s: { inCall?: boolean; micListening?: boolean; sleeping?: boolean; transferring?: boolean; wakeTriggered?: boolean }): boolean {
  return Boolean(s.inCall || s.micListening || s.sleeping || s.transferring || s.wakeTriggered);
}


export interface StageBusyInput {
  /** desk.status !== "idle" or the call is live */
  inCall?: boolean;
  /** desk.state.phase, e.g. "idle" | "waking" | "calling" | "transferring" | "hanging-up" */
  phase?: string;
  /** wake clip / wake word reaction showing */
  waking?: boolean;
  /** a transfer job is running */
  transferring?: boolean;
}
/** True while a wake, transfer, hang-up or call is in progress: room props, stage-life routines and body animations pause. */
export function isStageBusy(s: StageBusyInput): boolean {
  const phase = typeof s.phase === "string" ? s.phase : "idle";
  return Boolean(s.inCall || s.waking || s.transferring || (phase !== "" && phase !== "idle"));
}
