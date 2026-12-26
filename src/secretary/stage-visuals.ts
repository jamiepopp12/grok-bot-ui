/**
 * fix30 part 3: pure stage-visual helpers (no React / DOM imports, unit-testable in vitest).
 *
 * Shared by RoomProps.tsx, LivingActor.tsx and SecretaryOverlay.tsx so the soft shadow,
 * cat layering, clip hand-off sequences and ball-play timing are defined in exactly one place.
 */

/* ---------- Item 3: one soft contact shadow for actor, cat and ball ---------- */

export const SOFT_SHADOW_BG =
  "radial-gradient(ellipse at 50% 50%, rgba(4, 8, 16, 0.34) 0%, rgba(4, 8, 16, 0.16) 46%, rgba(4, 8, 16, 0) 74%)";
/** Value for the --shadow-opacity custom property on .living-shadow. */
export const SOFT_SHADOW_OPACITY = 0.42;
/** blur() radius (px) applied to the shadow element. */
export const SOFT_SHADOW_BLUR_PX = 3;

/* ---------- Item 4: cat is always behind Popp Bot ---------- */

/** Cat zIndex: strictly below the actor, whatever zIndex was requested. */
export function catZIndex(actorZ: number, requestedZ: number = Number.POSITIVE_INFINITY): number {
  const ceiling = actorZ - 2;
  return Number.isFinite(requestedZ) ? Math.min(ceiling, requestedZ) : ceiling;
}

/**
 * Cat baseline y, clamped so it never passes the actor's baseline (never crosses in front).
 * ASSUMPTION: y grows downward on screen, so a larger y is closer to the camera (in front).
 * Verify against RoomProps.tsx; if the stage uses a different convention, flip the Math.min.
 */
export function catBaselineY(actorBaselineY: number, requestedY: number): number {
  return Math.min(requestedY, actorBaselineY);
}

/* ---------- Items 5 + 6: clip hand-off sequences ---------- */

export type StageTransition = "mute" | "unmute" | "wake";

const TRANSITION_SEQUENCES: Readonly<Record<StageTransition, readonly string[]>> = {
  /** Going to sleep / muting. */
  mute: ["salute", "lie-down", "sleep"],
  /** Unmuting from sleep. */
  unmute: ["get-up", "thumbsup"],
  /** Waking from sleep. */
  wake: ["get-up", "wave"],
};

/** Returns a fresh copy of the clip sequence for a transition. */
export function transitionSequence(kind: StageTransition): string[] {
  return [...TRANSITION_SEQUENCES[kind]];
}

/** Drops clips that are not in the manifest, keeping order, so a missing clip never blocks the rest. */
export function playableSequence(clips: readonly string[], manifestClipIds: ReadonlySet<string>): string[] {
  return clips.filter((id) => manifestClipIds.has(id));
}

/* ---------- fix30 rework: seamless state transitions ---------- */

export type TransitionEvent = "doze-sleep" | "doze-wake" | "mute" | "unmute";

export interface TransitionInput {
  event: TransitionEvent;
  /** True when the avatar is already lying asleep (doze) before the event. */
  asleep: boolean;
  /** Mute state at the event (for "mute"/"unmute" this is the state after the event). */
  muted: boolean;
}

export type StagePose = "stand" | "lie";

/** First/last frame pose of every transition clip. sleep loops lying; idle-standing clips start and end standing. */
export const CLIP_POSES: Readonly<Record<string, { start: StagePose; end: StagePose }>> = {
  idle: { start: "stand", end: "stand" },
  salute: { start: "stand", end: "stand" },
  thumbsup: { start: "stand", end: "stand" },
  wave: { start: "stand", end: "stand" },
  "lie-down": { start: "stand", end: "lie" },
  "get-up": { start: "lie", end: "stand" },
  sleep: { start: "lie", end: "lie" },
};

/**
 * Clip list to play for a state change, so one clip's end pose always matches the next clip's start pose.
 * Already lying (asleep, or muted which holds the sleep clip) means no lie-down and no stand-up pop.
 */
export function nextTransition({ event, asleep, muted }: TransitionInput): string[] {
  switch (event) {
    case "doze-sleep":
      return asleep || muted ? [] : ["lie-down"];
    case "doze-wake":
      return asleep && !muted ? transitionSequence("wake") : [];
    case "mute":
      return asleep ? [] : transitionSequence("mute");
    case "unmute":
      return transitionSequence("unmute");
  }
}

/** Total playing time of a clip list. Clips without a known duration count as fallbackMs. */
export function sequenceDurationMs(
  clips: readonly string[],
  durationsMs: Readonly<Record<string, number>>,
  fallbackMs = 4000,
): number {
  return clips.reduce((sum, id) => {
    const ms = durationsMs[id];
    return sum + (typeof ms === "number" && ms > 0 ? ms : fallbackMs);
  }, 0);
}

/* ---------- Item 7: crossfade ---------- */

/** ~4.5 frames at 60 fps. */
export const CLIP_FADE_MS = 75;

/* ---------- Item 8: ball play ---------- */

export type BallPlayClipId = "pickup-and-throw" | "kick";

export interface BallPlayClip {
  /** Contact/release point as a fraction of the clip (0..1). */
  releaseAt: number;
  /** Contact/release point in ms from clip start. */
  releaseAtMs: number;
  /** Clip length in ms. */
  durationMs: number;
  /**
   * Launch speed multiplier applied to RoomProps' base ball launch speed.
   * TUNABLE, not measured: 1 = base throw, kick is a little faster.
   */
  speedScale: number;
}

export const BALL_PLAY_CLIPS: Readonly<Record<BallPlayClipId, BallPlayClip>> = {
  "pickup-and-throw": { releaseAt: 0.67, releaseAtMs: 2670, durationMs: 4000, speedScale: 1.0 },
  kick: { releaseAt: 0.5, releaseAtMs: 2000, durationMs: 4000, speedScale: 1.35 },
};

export function isBallPlayClip(id: string): id is BallPlayClipId {
  return Object.prototype.hasOwnProperty.call(BALL_PLAY_CLIPS, id);
}

/** ms until the ball must launch, given ms already elapsed since the clip started. Null if not a ball-play clip. */
export function ballReleaseDelayMs(id: string, elapsedMs = 0): number | null {
  if (!isBallPlayClip(id)) return null;
  return Math.max(0, BALL_PLAY_CLIPS[id].releaseAtMs - elapsedMs);
}

/** Chance that the cat bats the ball back toward Popp Bot instead of only chasing it. */
export const CAT_BAT_BACK_CHANCE = 0.4;
/** Bat-back keeps this fraction of the ball's incoming speed. */
export const CAT_BAT_SPEED_KEEP = 0.85;

export interface CatBatInput {
  ballX: number;
  ballVx: number;
  actorX: number;
}

export interface CatBatResult {
  batted: boolean;
  /** New ball x velocity. Unchanged when batted is false. */
  vx: number;
}

/**
 * Called when the cat reaches the ball. With probability CAT_BAT_BACK_CHANCE the ball's x velocity
 * is reversed to point toward Popp Bot's x. `minSpeed` is in the same unit as ballVx (so a rolling-to-a-stop ball still moves).
 */
export function catBatBack(
  input: CatBatInput,
  rng: () => number = Math.random,
  chance: number = CAT_BAT_BACK_CHANCE,
  minSpeed = 40,
): CatBatResult {
  const roll = rng();
  const dir = Math.sign(input.actorX - input.ballX);
  if (!Number.isFinite(roll) || roll >= chance || dir === 0) return { batted: false, vx: input.ballVx };
  const speed = Math.max(Math.abs(input.ballVx) * CAT_BAT_SPEED_KEEP, minSpeed);
  return { batted: true, vx: dir * speed };
}
