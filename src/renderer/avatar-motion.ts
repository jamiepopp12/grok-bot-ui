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

export interface MotionInput {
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
  /** Widescreen only: a reaction clip (laugh, salute, shrug, thumbs up) is playing. */
  reacting?: boolean;
}

/**
 * Legacy mode picker. Unchanged: with no walk-cycle art it never returns "walk"
 * for plain idle. Widescreen callers use widescreenMotionMode() instead.
 */
export function motionMode(input: MotionInput): MotionMode {
  if (input.phase === "transferring") return "settle";
  if (!input.roam || input.pinned || input.saver) return "settle";
  if (input.listening || input.talking || input.phase === "calling" || input.phase === "waking") return "settle";
  if (input.funny) return "fly";
  if (input.waking) return "hop";
  if (input.sleeping) return "yawn";
  // A walk cycle video does not exist yet. Do not slide the still picture across the window.
  return "settle";
}

/** True while x must stay frozen so a clip swap never makes the bot jump sideways. */
export function holdsStill(input: MotionInput): boolean {
  return (
    input.phase === "transferring" ||
    !input.roam ||
    input.pinned ||
    input.saver ||
    input.listening ||
    input.talking ||
    input.phase === "calling" ||
    input.phase === "waking" ||
    Boolean(input.reacting)
  );
}

/**
 * Widescreen mode picker. Idle/wandering walks (ping-pong). Reactions, transfers,
 * calls, listening and talking freeze x. Hero moves (fly/hop/yawn) keep the
 * mode motionMode() gives them, and the widescreen stepper keeps x frozen for them.
 */
export function widescreenMotionMode(input: MotionInput): MotionMode {
  const base = motionMode(input);
  if (base !== "settle") return base;
  return holdsStill(input) ? "settle" : "walk";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function ease(current: number, target: number, amount: number): number {
  return current + (target - current) * amount;
}

/** How many animation frames a full left-to-right crossing should take. */
export const WALK_FRAMES = 420;

/** Safe horizontal padding (px) so the sprite box never touches the left/right window edges. */
export const SAFE_PAD_X = 24;
/** Gap (px) kept between the sprite box bottom (the feet baseline) and the window bottom. */
export const SAFE_PAD_BOTTOM = 8;

export interface MotionOptions {
  /** Full-widescreen mode: padded x bounds, feet anchored at footY, face follows direction. */
  widescreen?: boolean;
  padX?: number;
  padBottom?: number;
}

export interface WidescreenBounds {
  /** Leftmost sprite x (px). */
  xMin: number;
  /** Rightmost sprite x (px). */
  xMax: number;
  /** Sprite y (px) when standing on the baseline. y never goes below this. */
  yTop: number;
  /** Baseline y (px) of the sprite box bottom. The same for every clip. */
  footY: number;
}

/**
 * Bounds across the entire viewport width. The sprite box stays at least padX from
 * both side edges and its bottom is always footY, which is at or above the window
 * bottom. If the window is narrower than sprite + padding, x collapses to the center.
 */
export function widescreenBounds(
  width: number,
  height: number,
  avatar: number,
  avatarHeight = avatar,
  padX = SAFE_PAD_X,
  padBottom = SAFE_PAD_BOTTOM,
): WidescreenBounds {
  const maxX = Math.max(0, width - avatar);
  const pad = Math.min(Math.max(0, padX), maxX / 2);
  const maxY = Math.max(0, height - avatarHeight);
  const yTop = clamp(height - avatarHeight - Math.max(0, padBottom), 0, maxY);
  return { xMin: pad, xMax: maxX - pad, yTop, footY: yTop + avatarHeight };
}

function stepWidescreen(
  state: MotionState,
  now: number,
  width: number,
  height: number,
  avatar: number,
  avatarHeight: number,
  options: MotionOptions,
): MotionState {
  const b = widescreenBounds(width, height, avatar, avatarHeight, options.padX, options.padBottom);
  const next: MotionState = { ...state, scale: 1 };
  const age = now - state.started;
  let x = clamp(state.x, b.xMin, b.xMax);
  let dir: 1 | -1 = state.dir;
  let face: 1 | -1 = state.face;
  let bob = 0; // always <= 0 (upward) so feet never dip below the baseline

  if (state.mode === "walk") {
    const span = b.xMax - b.xMin;
    const pace = span <= 0 ? 0 : Math.max(1.8, span / WALK_FRAMES);
    x += dir * pace;
    if (x >= b.xMax) {
      x = b.xMax;
      dir = -1;
    } else if (x <= b.xMin) {
      x = b.xMin;
      dir = 1;
    }
    face = dir;
    bob = -Math.abs(Math.sin(now / 160)) * 4;
  } else if (state.mode === "hop") {
    const t = Math.min(1, age / 700);
    bob = -Math.sin(t * Math.PI) * 18;
    if (t >= 1) next.mode = "walk";
  } else if (state.mode === "fly") {
    const t = Math.min(1, age / 2400);
    bob = -Math.sin(t * Math.PI) * Math.min(b.yTop, 60);
    if (t >= 1) next.mode = "settle";
  }
  // yawn, slide and settle: x and face are frozen, no vertical motion.

  next.x = x;
  next.dir = dir;
  next.face = face;
  next.bob = bob;
  next.y = clamp(ease(state.y, b.yTop + bob, 0.35), 0, b.yTop);
  return next;
}

/**
 * Procedural motion on the existing art.
 *
 * Default (no options): legacy behavior. The picture is never mirrored (`face` stays 1),
 * walking crosses 0..width-avatar, and the settled pose is the center of the stage.
 *
 * With `{ widescreen: true }`: x ping-pongs between padded xMin..xMax, `face` follows
 * the direction (-1 / 1), every non-walk mode freezes x, and y is anchored so the sprite
 * bottom sits on footY and never goes below it.
 */
export function stepMotion(
  state: MotionState,
  now: number,
  width: number,
  height: number,
  avatar: number,
  avatarHeight = avatar,
  options?: MotionOptions,
): MotionState {
  if (options?.widescreen) return stepWidescreen(state, now, width, height, avatar, avatarHeight, options);
  const maxX = Math.max(0, width - avatar);
  const maxY = Math.max(0, height - avatarHeight);
  const centerX = maxX / 2;
  const centerY = maxY / 2;
  const next = { ...state, face: 1 as const };
  const age = now - state.started;
  if (state.mode === "walk") {
    const pace = Math.max(1.8, maxX / WALK_FRAMES);
    next.x = state.x + state.dir * pace;
    next.bob = Math.sin(now / 160) * 8;
    next.scale = 1;
    if (next.x <= 0) {
      next.x = 0;
      next.dir = 1;
    }
    if (next.x >= maxX) {
      next.x = maxX;
      next.dir = -1;
    }
    next.y = centerY + next.bob;
  } else if (state.mode === "fly") {
    const t = Math.min(1, age / 2400);
    next.x = ease(state.x, maxX * (0.2 + 0.6 * Math.sin(t * Math.PI * 2)), 0.08);
    next.y = ease(state.y, centerY * (0.7 + 0.2 * Math.cos(t * Math.PI * 3)), 0.08);
    next.scale = 1;
    next.bob = 0;
    if (t >= 1) next.mode = "settle";
  } else if (state.mode === "hop") {
    const t = Math.min(1, age / 700);
    next.bob = Math.sin(t * Math.PI) * -18;
    next.scale = 1;
    next.y = centerY + next.bob;
    next.x = ease(state.x, centerX, 0.12);
    if (t >= 1) next.mode = "walk";
  } else if (state.mode === "yawn") {
    next.scale = 1;
    next.y = ease(state.y, centerY, 0.1);
    next.x = ease(state.x, state.x, 1);
    next.bob = 0;
  } else if (state.mode === "slide") {
    next.x = ease(state.x, centerX, 0.1);
    next.y = ease(state.y, centerY, 0.1);
    next.scale = 1;
    next.bob = 0;
  } else {
    next.x = ease(state.x, centerX, 0.08);
    next.y = ease(state.y, centerY, 0.1);
    next.scale = 1;
    next.bob = 0;
  }
  next.face = 1;
  next.x = clamp(next.x, 0, maxX);
  next.y = clamp(next.y, 0, maxY);
  next.scale = 1;
  return next;
}

export function initialMotion(
  width: number,
  height: number,
  avatar: number,
  avatarHeight = avatar,
  options?: MotionOptions,
): MotionState {
  if (options?.widescreen) {
    const b = widescreenBounds(width, height, avatar, avatarHeight, options.padX, options.padBottom);
    return { x: (b.xMin + b.xMax) / 2, y: b.yTop, scale: 1, face: 1, bob: 0, dir: 1, mode: "settle", started: 0 };
  }
  const maxX = Math.max(0, width - avatar);
  const maxY = Math.max(0, height - avatarHeight);
  return { x: maxX / 2, y: maxY / 2, scale: 1, face: 1, bob: 0, dir: 1, mode: "settle", started: 0 };
}
