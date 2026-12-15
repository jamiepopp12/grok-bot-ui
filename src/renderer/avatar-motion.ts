export type MotionMode = "walk" | "settle" | "fly" | "hop" | "yawn" | "slide";

export interface MotionPose {
  x: number;
  y: number;
  scale: number;
  face: 1 | -1;
  bob: number;
}

export interface MotionState extends MotionPose {
  dir: 1 | -1;
  mode: MotionMode;
  started: number;
}

export function motionMode(input: {
  roam: boolean;
  pinned: boolean;
  saver: boolean;
  phase: string;
  listening: boolean;
  talking: boolean;
  funny: boolean;
  waking: boolean;
  sleeping: boolean;
  reactionFly?: boolean;
}): MotionMode {
  if (input.phase === "transferring") return input.roam && !input.pinned && !input.saver ? "slide" : "settle";
  if (input.reactionFly && !input.pinned && !input.saver) return "fly";
  if (!input.roam || input.pinned || input.saver) return "settle";
  if (input.listening || input.talking || input.phase === "calling" || input.phase === "waking") {
    return "settle";
  }
  if (input.funny) return "fly";
  if (input.waking) return "hop";
  if (input.sleeping) return "yawn";
  return "walk";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function ease(current: number, target: number, amount: number): number {
  return current + (target - current) * amount;
}

/** Procedural motion on the existing art. No new frames. */
export function stepMotion(state: MotionState, now: number, width: number, height: number, avatar: number): MotionState {
  const floor = Math.max(0, height - avatar - 12);
  const maxX = Math.max(0, width - avatar);
  const next = { ...state };
  const age = now - state.started;
  if (state.mode === "walk") {
    next.x = state.x + state.dir * 0.08 * 16;
    next.bob = Math.sin(now / 180) * 6;
    next.scale = 1 + Math.sin(now / 180) * 0.02;
    if (next.x <= 0) {
      next.x = 0;
      next.dir = 1;
      next.face = 1;
    }
    if (next.x >= maxX) {
      next.x = maxX;
      next.dir = -1;
      next.face = -1;
    }
    next.y = floor - Math.abs(next.bob);
  } else if (state.mode === "fly") {
    const t = Math.min(1, age / 2400);
    next.x = ease(state.x, maxX * (0.2 + 0.6 * Math.sin(t * Math.PI * 2)), 0.08);
    next.y = ease(state.y, floor * (0.25 + 0.2 * Math.cos(t * Math.PI * 3)), 0.08);
    next.scale = 1;
    next.bob = 0;
    if (t >= 1) next.mode = "settle";
  } else if (state.mode === "hop") {
    const t = Math.min(1, age / 700);
    next.bob = Math.sin(t * Math.PI) * -28;
    next.scale = 1 + Math.sin(t * Math.PI) * 0.06;
    next.y = floor + next.bob;
    next.x = ease(state.x, maxX / 2, 0.12);
    if (t >= 1) next.mode = "walk";
  } else if (state.mode === "yawn") {
    next.scale = 1 + Math.sin(Math.min(1, age / 900) * Math.PI) * 0.08;
    next.y = ease(state.y, floor, 0.1);
    next.x = ease(state.x, state.x, 1);
    next.bob = 0;
  } else if (state.mode === "slide") {
    next.x = ease(state.x, maxX * 0.72, 0.1);
    next.y = ease(state.y, floor, 0.1);
    next.scale = ease(state.scale, 0.92, 0.1);
    next.bob = 0;
  } else {
    next.x = ease(state.x, maxX / 2, 0.08);
    next.y = ease(state.y, floor, 0.1);
    next.scale = ease(state.scale, 1, 0.12);
    next.bob = 0;
  }
  next.x = clamp(next.x, 0, maxX);
  next.y = clamp(next.y, 0, floor);
  next.scale = clamp(next.scale, 0.84, 1.12);
  return next;
}

export function initialMotion(width: number, height: number, avatar: number): MotionState {
  const floor = Math.max(0, height - avatar - 12);
  return { x: Math.min(24, Math.max(0, width - avatar)), y: floor, scale: 1, face: 1, bob: 0, dir: 1, mode: "walk", started: 0 };
}
