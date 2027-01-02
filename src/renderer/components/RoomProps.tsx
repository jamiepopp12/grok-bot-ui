import { SOFT_SHADOW_BG, catZIndex, catBaselineY, catBatBack, BALL_PLAY_CLIPS } from "../../secretary/stage-visuals";
import { ballPlayPose, ballLandingSpot, isBallPlayClip } from "../../secretary/ball-play";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CAT_YAWN_MS, catIdleVariant, catYawnTimerMs, newCatYawnState, stepCatYawnDwell, type CatYawnState } from "../../secretary/cat-idle";

export interface BallState { x: number; y: number; vx: number; vy: number; spin: number; }
export type CatMode = "sit" | "groom" | "wander" | "follow" | "trot" | "chase" | "pounce";
export type CatFlavor = "sit" | "groom" | "stretch" | "tail-flick" | "look" | "play" | "nap";
export type CatClipId = "walk" | "trot" | "sit" | "groom" | "pounce" | "chase" | "sleep" | "cat-yawn";
export interface CatState {
  x: number; y: number; facing: 1 | -1; mode: CatMode;
  targetX: number; targetY: number; modeUntil: number;
  flavor?: CatFlavor;
}
export type BallPhase = "materialize" | "throw" | "bounce" | "dematerialize";
export interface BallFrame {
  visible: boolean; phase: BallPhase | null; x: number; floorY: number;
  height: number; scale: number; opacity: number;
}
export type DemoScene =
  | "idle" | "sleep" | "cat-walk-1" | "cat-walk-2" | "cat-chase" | "cat-pounce" | "ball" | "hop";
export interface RoomPropsLayerProps {
  visible: boolean;
  actorX: number;
  actorY: number;
  sleeping: boolean;
  inCall?: boolean;
  paused?: boolean;
  reducedMotion?: boolean;
  ballPlayKey?: number;
  /** fix30: id of the clip currently shown to the actor (e.g. "pickup-and-throw", "kick"). */
  actorClip?: string | null;
  /** fix30: changes whenever the shown clip (re)starts. */
  actorClipKey?: number | string;
  demoBallElapsedSec?: number;
  demoScene?: DemoScene;
  onCatClick?: () => void;
  onCatPounce?: () => void;
  onBallKick?: () => void;
  /** deskLog hook: cat mode transitions (live sim only) and cat video errors. Never per-frame. */
  onCatLog?: (line: string) => void;
}

/** Target frame interval for the props simulation (~30 fps) for fluid cat and ball motion. */
export const PROPS_FRAME_MS = 33;

/** True when the props sim and cat video should be fully stopped. */
export function shouldPauseProps(input: { inCall?: boolean; paused?: boolean; waking?: boolean; transferring?: boolean }): boolean {
  return Boolean(input.inCall || input.paused || input.waking || input.transferring);
}

/* ---------- constants (all positions are fractions of the room stage) ---------- */
const TAU = Math.PI * 2;
const BALL_MIN_X = 0.12, BALL_MAX_X = 0.88, FLOOR_MIN_Y = 0.64, FLOOR_MAX_Y = 0.88;
const CAT_MIN_X = 0.06, CAT_MAX_X = 0.94;
const CAT_ACTOR_MARGIN = 0.055;
const BALL_KICK_RADIUS = 0.085;
const BALL_SEQUENCE_SEC = 6;
const POUNCE_MS = 1100;
const BALL_FIRST_DELAY_MS = 4000; // before the ball first appears
const BALL_ACTIVE_MS = 10000;     // ball stays and is played with
const BALL_FADE_MS = 1000;        // visual fade-out
const BALL_GONE_MS = 9000;        // hidden before next appearance (fade + gone ~ 10s)
const BALL_APPEAR_MS = 400;
const GRAVITY = 2.4;

/** Max time (ms) to wait for the incoming cat video slot before revealing it anyway. */
const CAT_VIDEO_REVEAL_FALLBACK_MS = 250;
/** Vertical distance (room units) at which the cat counts as "passing in front of" Popp Bot. */
const CAT_CROSS_CLEARANCE_Y = 0.06;
/** How far in front of (below) Popp Bot the cat walks when crossing to the other side. */
const CAT_BACK_LANE_OFFSET_Y = 0.08;
/** Random roam targets are picked at least this far (room units) from the cat's current x. */
const CAT_MIN_WALK_DX = 0.18;

const CAT_CLIP_GLOB = import.meta.glob("../../../assets/popbot/cat/*.webm", {
  eager: true,
  import: "default",
}) as Record<string, string>;

function catClipUrl(id: CatClipId): string | undefined {
  const key = Object.keys(CAT_CLIP_GLOB).find((k) => k.endsWith(`/${id}.webm`));
  return key ? CAT_CLIP_GLOB[key] : undefined;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/* ---------- pure functions ---------- */

export function actorFootprintHalfWidth(sleeping: boolean): number {
  return sleeping ? 0.23 : 0.13;
}

export function catClipForMode(mode: CatMode, sleeping: boolean, inCall: boolean, flavor?: CatFlavor): CatClipId {
  if (sleeping) return "sleep";
  if (inCall) return "sit";
  if (flavor === "nap" && mode === "sit") return "sleep";
  switch (mode) {
    case "wander": return "walk";
    case "follow":
    case "trot": return "trot";
    case "chase": return "chase";
    case "pounce": return "pounce";
    case "groom": return "groom";
    default: return "sit";
  }
}

export function stepBallPhysics(ball: BallState, actorX: number, actorY: number, dt: number): BallState {
  if (!Number.isFinite(dt) || dt <= 0) return { ...ball };
  const step = Math.min(dt, 0.05);
  let { x, y, vx, vy, spin } = ball;

  const dx = x - actorX;
  const dy = y - actorY;
  if (Math.hypot(dx, dy * 2.2) < BALL_KICK_RADIUS) {
    const len = Math.hypot(dx, dy);
    const nx = len > 1e-6 ? dx / len : 1;
    const ny = len > 1e-6 ? dy / len : 0;
    vx = nx * 0.55;
    vy = ny * 0.55;
  }

  const friction = Math.exp(-1.7 * step);
  vx *= friction;
  vy *= friction;
  if (Math.hypot(vx, vy) < 0.01) { vx = 0; vy = 0; }

  x += vx * step;
  y += vy * step;
  const e = 0.78;
  if (x < BALL_MIN_X) { x = BALL_MIN_X; vx = Math.abs(vx) * e; }
  else if (x > BALL_MAX_X) { x = BALL_MAX_X; vx = -Math.abs(vx) * e; }
  if (y < FLOOR_MIN_Y) { y = FLOOR_MIN_Y; vy = Math.abs(vy) * e; }
  else if (y > FLOOR_MAX_Y) { y = FLOOR_MAX_Y; vy = -Math.abs(vy) * e; }

  spin += (vx + vy) * step * 20;
  spin = ((spin % TAU) + TAU) % TAU;
  return { x, y, vx, vy, spin };
}

const BOUNCE_DURS = [1.2, 1.0, 0.8];
const BOUNCE_PEAKS = [0.11, 0.055, 0.02];

export function ballPlayFrame(tSec: number, actorX: number, actorY: number, dir: 1 | -1): BallFrame {
  const floorY = clamp(actorY, FLOOR_MIN_Y, FLOOR_MAX_Y);
  if (!Number.isFinite(tSec) || tSec < 0 || tSec > BALL_SEQUENCE_SEC) {
    return { visible: false, phase: null, x: clamp(actorX, BALL_MIN_X, BALL_MAX_X), floorY, height: 0, scale: 0, opacity: 0 };
  }
  const startX = clamp(actorX + dir * 0.1, BALL_MIN_X, BALL_MAX_X);
  const throwX = clamp(actorX + dir * 0.34, BALL_MIN_X, BALL_MAX_X);
  const restX = clamp(throwX + dir * 0.1, BALL_MIN_X, BALL_MAX_X);
  const hand = 0.14;

  if (tSec < 0.5) {
    const u = tSec / 0.5;
    return { visible: true, phase: "materialize", x: startX, floorY, height: hand, scale: 0.3 + 0.7 * u, opacity: u };
  }
  if (tSec < 1.5) {
    const u = tSec - 0.5;
    const height = hand * (1 - u) + 0.2 * 4 * u * (1 - u);
    return { visible: true, phase: "throw", x: lerp(startX, throwX, u), floorY, height, scale: 1, opacity: 1 };
  }
  if (tSec < 4.5) {
    const local = tSec - 1.5;
    let idx = 0;
    let acc = 0;
    while (idx < BOUNCE_DURS.length - 1 && local >= acc + BOUNCE_DURS[idx]) { acc += BOUNCE_DURS[idx]; idx++; }
    const v = clamp((local - acc) / BOUNCE_DURS[idx], 0, 1);
    const p = local / 3;
    const roll = 1 - (1 - p) * (1 - p);
    return {
      visible: true, phase: "bounce", x: lerp(throwX, restX, roll), floorY,
      height: BOUNCE_PEAKS[idx] * 4 * v * (1 - v), scale: 1, opacity: 1,
    };
  }
  const u = (tSec - 4.5) / 1.5;
  return { visible: true, phase: "dematerialize", x: restX, floorY, height: 0, scale: 1 - 0.6 * u, opacity: 1 - u };
}

/** Keep x outside the actor footprint (and inside cat bounds). */
function resolveOutside(x: number, actorX: number, gap: number): number {
  const cx = clamp(x, CAT_MIN_X, CAT_MAX_X);
  if (Math.abs(cx - actorX) >= gap) return cx;
  const g = gap + 1e-6;
  const side = cx >= actorX ? 1 : -1;
  let nx = actorX + side * g;
  if (nx < CAT_MIN_X || nx > CAT_MAX_X) nx = actorX - side * g;
  return clamp(nx, CAT_MIN_X, CAT_MAX_X);
}

/** Move c toward target (mutates the local copy). Returns true when (nearly) arrived. */
function advance(c: CatState, tx: number, ty: number, speed: number, step: number): boolean {
  const dx = tx - c.x;
  const dy = ty - c.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-4) return true;
  const m = Math.min(d, speed * step);
  if (m > 0) {
    c.x += (dx / d) * m;
    c.y += (dy / d) * m;
    c.facing = dx >= 0 ? 1 : -1;
  }
  return d - m < 0.008;
}

function pickMode(c: CatState, actorX: number, actorY: number, gap: number, now: number): void {
  const r = Math.random();
  const rnd = (): number => Math.random();
  // Random roam target biased to a visible cross-room walk: at least CAT_MIN_WALK_DX away from
  // the cat's current x, inside the reachable x range (the cat itself is clamped to the ball range).
  const randomTarget = (): void => {
    const lo = BALL_MIN_X;
    const hi = BALL_MAX_X;
    const leftW = Math.max(0, c.x - CAT_MIN_WALK_DX - lo);
    const rightW = Math.max(0, hi - (c.x + CAT_MIN_WALK_DX));
    let tx = clamp(resolveOutside(c.x, actorX, gap), lo, hi);
    for (let i = 0; i < 6; i++) {
      let raw: number;
      if (leftW + rightW <= 0) {
        raw = lo + rnd() * (hi - lo);
      } else {
        const u = rnd() * (leftW + rightW);
        raw = u < leftW ? lo + u : c.x + CAT_MIN_WALK_DX + (u - leftW);
      }
      tx = clamp(resolveOutside(raw, actorX, gap), lo, hi);
      if (Math.abs(tx - c.x) >= CAT_MIN_WALK_DX) break;
    }
    c.targetX = tx;
    c.targetY = FLOOR_MIN_Y + rnd() * (FLOOR_MAX_Y - FLOOR_MIN_Y);
  };
  const prevFlavor = c.flavor;
  // Active travel (~68%: wander/trot/follow) + natural idle behaviors (sit, stretch, groom, tail-flick, look at Popp Bot, playful pounce, catnap).
  if (r < 0.32) {
    c.mode = "wander"; c.flavor = undefined; randomTarget(); c.modeUntil = now + 3200 + rnd() * 3200;
  } else if (r < 0.52) {
    c.mode = "trot"; c.flavor = undefined; randomTarget(); c.modeUntil = now + 2200 + rnd() * 2000;
  } else if (r < 0.68) {
    c.mode = "follow"; c.flavor = undefined;
    const side = c.x >= actorX ? 1 : -1;
    c.targetX = resolveOutside(actorX + side * (gap + 0.05 + rnd() * 0.08), actorX, gap);
    c.targetY = clamp(actorY, FLOOR_MIN_Y, FLOOR_MAX_Y);
    c.modeUntil = now + 3000 + rnd() * 2000;
  } else if (r < 0.74) {
    c.mode = "pounce"; c.flavor = "play";
    c.facing = actorX >= c.x ? 1 : -1;
    c.modeUntil = now + 1300 + rnd() * 600;
  } else if (r < 0.84) {
    c.mode = "groom";
    c.flavor = prevFlavor === "stretch" ? "groom" : (rnd() < 0.5 ? "stretch" : "groom");
    c.modeUntil = now + 2000 + rnd() * 1400;
  } else {
    c.mode = "sit";
    const sitFlavors: CatFlavor[] = ["sit", "tail-flick", "look", "nap"];
    const pool = sitFlavors.filter((f) => f !== prevFlavor);
    const chosen = pool[Math.floor(rnd() * pool.length)] ?? "sit";
    c.flavor = chosen;
    if (chosen === "look") {
      c.facing = actorX >= c.x ? 1 : -1;
      c.modeUntil = now + 2200 + rnd() * 1600;
    } else if (chosen === "tail-flick") {
      c.modeUntil = now + 1600 + rnd() * 1400;
    } else if (chosen === "nap") {
      c.modeUntil = now + 5500 + rnd() * 3500;
    } else {
      c.modeUntil = now + 1600 + rnd() * 1200;
    }
  }
}

/** Max cat speed (normalised room units / s); the per-frame move cap derives from it. */
const CAT_MAX_SPEED = 0.34;

/** Gait speeds (normalised room units / s); none may exceed CAT_MAX_SPEED. */
const CAT_SPEED_WANDER = 0.16;
const CAT_SPEED_TROT = 0.27;
const CAT_SPEED_FOLLOW = 0.23;
const CAT_SPEED_CHASE = 0.34;

/** Gently steer the cat out of Popp Bot's footprint (never snaps). */
function steerOutside(c: CatState, actorX: number, gap: number, step: number): void {
  if (Math.abs(c.x - actorX) >= gap) return;
  const tx = resolveOutside(c.x, actorX, gap);
  const m = Math.min(Math.abs(tx - c.x), CAT_MAX_SPEED * step);
  c.x += Math.sign(tx - c.x) * m;
}

/** Modes in which the cat actively travels to a target and may walk past Popp Bot. */
function isTravelMode(mode: CatMode): boolean {
  return mode === "wander" || mode === "trot" || mode === "chase";
}

/** True when the cat is travelling to a target on the opposite side of Popp Bot. */
function isCrossing(c: CatState, actorX: number, sleeping: boolean): boolean {
  return !sleeping && isTravelMode(c.mode) && (c.x - actorX) * (c.targetX - actorX) < 0;
}

/**
 * Lane (y) the cat walks along when passing in front of Popp Bot. Normally just in front
 * (actorY + 0.08). If clamping to the floor would leave less than the clearance needed to
 * skip the footprint push-out, the lane behind Popp Bot is used instead so the cat never
 * gets pinned against an invisible wall.
 */
function crossLaneY(actorY: number): number {
  // fix30: cat always passes behind Popp Bot, never in front.
  return catBaselineY(actorY, clamp(actorY - CAT_BACK_LANE_OFFSET_Y, FLOOR_MIN_Y, FLOOR_MAX_Y));
}

/**
 * Move toward (c.targetX, c.targetY). When the target is on the other side of Popp Bot the
 * cat first drifts to the crossing lane and heads for (c.targetX, crossY) instead.
 * Returns true only when it arrived at the real target.
 */
function travelToTarget(
  c: CatState, actorX: number, actorY: number, sleeping: boolean, speed: number, step: number,
): boolean {
  if (isCrossing(c, actorX, sleeping)) {
    const crossY = crossLaneY(actorY);
    const dy = crossY - c.y;
    c.y += Math.sign(dy) * Math.min(Math.abs(dy), 0.22 * step);
    advance(c, c.targetX, crossY, speed, step);
    return false;
  }
  return advance(c, c.targetX, c.targetY, speed, step);
}

export function stepCatBehavior(
  cat: CatState,
  actorX: number,
  actorY: number,
  now: number,
  dt: number,
  sleeping: boolean,
  ballTarget?: { x: number; y: number } | null,
): CatState {
  if (!Number.isFinite(dt)) return { ...cat };
  const step = Math.min(Math.max(dt, 0), 0.05);
  const gap = actorFootprintHalfWidth(sleeping) + CAT_ACTOR_MARGIN;
  const c: CatState = { ...cat };

  if (sleeping) {
    const tx = clamp(actorX - (0.23 + 0.0475 + 0.03), BALL_MIN_X, BALL_MAX_X);
    const ty = clamp(actorY + 0.02, FLOOR_MIN_Y, FLOOR_MAX_Y);
    if (Math.hypot(tx - c.x, ty - c.y) <= 0.02) {
      return { ...c, mode: "sit", targetX: c.x, targetY: c.y, modeUntil: now + 1000 };
    }
    c.targetX = tx;
    c.targetY = ty;
    c.mode = advance(c, tx, ty, 0.22, step) ? "sit" : "follow";
    c.modeUntil = now + 1000;
  } else if (ballTarget) {
    if (!(c.mode === "pounce" && now < c.modeUntil)) {
      const dist = Math.hypot(ballTarget.x - c.x, ballTarget.y - c.y);
      const faceBall: 1 | -1 = ballTarget.x - c.x >= 0 ? 1 : -1;
      if (dist > BALL_KICK_RADIUS) {
        c.mode = "chase";
        c.targetX = resolveOutside(ballTarget.x, actorX, gap);
        c.targetY = clamp(ballTarget.y, FLOOR_MIN_Y, FLOOR_MAX_Y);
        travelToTarget(c, actorX, actorY, sleeping, CAT_SPEED_CHASE, step);
        c.facing = faceBall;
      } else {
        c.mode = "pounce";
        c.modeUntil = now + POUNCE_MS;
        c.facing = faceBall;
      }
    }
  } else {
    if (Math.hypot(actorX - c.x, (actorY - c.y) * 2.2) > 0.34) {
      c.mode = "follow";
      c.modeUntil = now + 2000;
    }
    if (now >= c.modeUntil || c.mode === "chase") pickMode(c, actorX, actorY, gap, now);
    if (c.mode === "wander" || c.mode === "trot" || c.mode === "follow") {
      if (c.mode === "follow") {
        const side = c.x >= actorX ? 1 : -1;
        c.targetX = resolveOutside(actorX + side * (gap + 0.05), actorX, gap);
        c.targetY = clamp(actorY, FLOOR_MIN_Y, FLOOR_MAX_Y);
      }
      const speed =
        c.mode === "wander" ? CAT_SPEED_WANDER : c.mode === "follow" ? CAT_SPEED_FOLLOW : CAT_SPEED_TROT;
      if (travelToTarget(c, actorX, actorY, sleeping, speed, step)) {
        c.mode = "sit";
        c.modeUntil = now + 2400 + Math.random() * 600;
      }
    }
  }

  c.y = clamp(c.y, FLOOR_MIN_Y, FLOOR_MAX_Y);
  // steerOutside is a no-op when the cat is already outside the footprint, so a sitting cat
  // outside stays put; a sitting cat inside Popp Bot is steered out gently. It is skipped only
  // while the cat is actively travelling (wander/trot/chase) and is far enough in y from Popp
  // Bot to walk past it (crossing in front), which removes the invisible wall at actorX +/- gap.
  const passingInFront =
    !sleeping && isTravelMode(c.mode) && Math.abs(c.y - actorY) >= CAT_CROSS_CLEARANCE_Y;
  if (!passingInFront) steerOutside(c, actorX, gap, step);
  c.x = clamp(c.x, BALL_MIN_X, BALL_MAX_X);
  // Hard per-frame cap on total displacement (advance + steering + clamps): never jump.
  const maxMove = CAT_MAX_SPEED * step;
  const mvx = c.x - cat.x;
  const mvy = c.y - cat.y;
  const moved = Math.hypot(mvx, mvy);
  if (moved > maxMove) {
    const k = maxMove / moved;
    c.x = cat.x + mvx * k;
    c.y = cat.y + mvy * k;
  }
  return c;
}

/** Cat stays seated (in call / reduced motion) but is still kept off Popp Bot. */
function holdCat(cat: CatState, actorX: number, now: number): CatState {
  const x = resolveOutside(cat.x, actorX, actorFootprintHalfWidth(false) + CAT_ACTOR_MARGIN);
  return { ...cat, x, mode: "sit", targetX: x, targetY: cat.y, modeUntil: now + 1000 };
}

/* ---------- demo poses ---------- */

interface ViewPose { cat: CatState; ball: BallFrame | null; spin: number; lift: number; seek: number | null; }

const makeCat = (x: number, mode: CatMode, y = 0.81, facing: 1 | -1 = 1): CatState => ({
  x, y, facing, mode, targetX: x, targetY: y, modeUntil: 0,
});
const demoBall = (x: number, height: number): BallFrame => ({
  visible: true, phase: "bounce", x, floorY: 0.81, height, scale: 1, opacity: 1,
});

function demoPose(scene: DemoScene, actorX: number, actorY: number, ballT: number): ViewPose {
  switch (scene) {
    case "cat-walk-1": return { cat: makeCat(0.16, "wander"), ball: null, spin: 0, lift: 0, seek: 0.25 };
    case "cat-walk-2": return { cat: makeCat(0.25, "wander"), ball: null, spin: 0, lift: 0, seek: 1.15 };
    case "cat-chase":
      return { cat: makeCat(0.74, "chase"), ball: demoBall(0.86, 0.09), spin: 0.6, lift: 0, seek: 1.4 };
    case "cat-pounce":
      return { cat: makeCat(0.76, "pounce"), ball: demoBall(0.86, 0.02), spin: 0.6, lift: 0.6, seek: 1.35 };
    case "sleep": return { cat: makeCat(0.18, "sit", 0.82, 1), ball: null, spin: 0, lift: 0, seek: null };
    case "ball": {
      const dir: 1 | -1 = actorX < 0.5 ? 1 : -1;
      const f = ballPlayFrame(ballT, actorX, actorY, dir);
      if (!f.visible) return { cat: makeCat(0.24, "sit"), ball: null, spin: 0, lift: 0, seek: null };
      const gap = actorFootprintHalfWidth(false) + CAT_ACTOR_MARGIN;
      const cx = resolveOutside(f.x - dir * 0.14, actorX, gap);
      const cat = makeCat(cx, "chase", 0.81, f.x >= cx ? 1 : -1);
      return { cat, ball: f, spin: ballT * 6, lift: 0, seek: null };
    }
    default: return { cat: makeCat(0.24, "sit"), ball: null, spin: 0, lift: 0, seek: null };
  }
}

/* ---------- rendering pieces ---------- */

const softEllipse = (
  x: number, y: number, wPct: number, hPct: number, background: string, _blurPx: number, opacity: number,
): CSSProperties => ({
  position: "absolute",
  left: `${x * 100}%`,
  top: `${y * 100}%`,
  width: `${wPct}%`,
  height: `${hPct}%`,
  transform: "translate(-50%, -50%)",
  background,
  opacity,
  pointerEvents: "none",
  zIndex: 0,
});

const REFLECTION_BG = "radial-gradient(ellipse at center, rgba(120,225,255,0.30) 0%, rgba(80,190,255,0.12) 50%, rgba(0,0,0,0) 75%)";

/** Darker, tighter-core contact shadow used under the cat and the ball. */
const SHADOW_BG = SOFT_SHADOW_BG;

/** Sleeping-cat "Zzz": small pale-blue z letters (SVG user units, viewBox 0 0 40 60), higher = larger. */
const CAT_ZZZ_LETTERS: ReadonlyArray<{ x: number; y: number; size: number; delay: number }> = [
  { x: 8, y: 54, size: 12, delay: 0 },
  { x: 13, y: 38, size: 16, delay: 0.55 },
  { x: 18, y: 20, size: 21, delay: 1.1 },
];
const CAT_ZZZ_CSS = `
@keyframes room-cat-zzz-float {
  0% { opacity: 0; transform: translate(0px, 7px) scale(0.76); }
  22% { opacity: 0.96; transform: translate(1.5px, 2px) scale(0.96); }
  72% { opacity: 0.85; transform: translate(4px, -6px) scale(1.06); }
  100% { opacity: 0; transform: translate(6px, -12px) scale(1.12); }
}
.room-cat-zzz-letter {
  filter: drop-shadow(0 0 3px rgba(127, 231, 255, 0.55));
}
@media (prefers-reduced-motion: reduce) {
  .room-cat-zzz-letter { animation: none !important; opacity: 0.85 !important; }
}
`;

/**
 * Subtle lifelike micro-motion for the cat. It animates the independent `scale`, `translate`
 * and `rotate` CSS properties, so it composes with (and never fights) the inline `transform`
 * that positions and mirrors the cat. Attribute values are unquoted on purpose (SSR-safe text).
 */
const CAT_MOTION_CSS = `
@keyframes room-cat-breathe {
  0%, 100% { scale: 1 1; translate: 0 0; rotate: 0deg; }
  50% { scale: 1.008 1.022; translate: 0 0; rotate: 0deg; }
}
@keyframes room-cat-stretch {
  0%, 100% { scale: 1 1; translate: 0 0; rotate: 0deg; }
  40% { scale: 1.012 1.03; translate: 0 0; rotate: -0.6deg; }
  70% { scale: 0.996 1.012; translate: 0 0; rotate: 0.4deg; }
}
@keyframes room-cat-stride-bob {
  0%, 100% { translate: 0 0; rotate: -0.5deg; }
  25% { translate: 0 -1.4%; rotate: 0deg; }
  50% { translate: 0 0; rotate: 0.5deg; }
  75% { translate: 0 -1.4%; rotate: 0deg; }
}
.room-cat { transform-origin: 50% 100%; }
@keyframes room-cat-elongate {
  0%, 100% { scale: 1 1; translate: 0 0; rotate: 0deg; }
  35% { scale: 1.07 0.94; translate: 0 1%; rotate: -1.4deg; }
  68% { scale: 0.98 1.045; translate: 0 -1.2%; rotate: 0.8deg; }
}
@keyframes room-cat-look {
  0%, 100% { scale: 1 1; translate: 0 0; rotate: 0deg; }
  30% { scale: 1.01 1.02; translate: 0 -0.6%; rotate: 2.2deg; }
  70% { scale: 1.01 1.015; translate: 0 -0.4%; rotate: -1.6deg; }
}
@keyframes room-cat-tail-flick {
  0%, 100% { rotate: 0deg; translate: 0 0; }
  20% { rotate: -1.6deg; translate: -0.4% 0; }
  45% { rotate: 1.8deg; translate: 0.4% 0; }
  70% { rotate: -0.8deg; translate: -0.2% 0; }
}
@keyframes room-cat-play-hop {
  0%, 100% { translate: 0 0; scale: 1 1; rotate: 0deg; }
  25% { translate: 0 1.2%; scale: 1.04 0.95; rotate: -1deg; }
  55% { translate: 0 -4.5%; scale: 0.97 1.05; rotate: 1.5deg; }
  80% { translate: 0 0.5%; scale: 1.02 0.98; rotate: 0deg; }
}
.room-cat[data-cat-mode=sit] { animation: room-cat-breathe 3.6s ease-in-out infinite; }
.room-cat[data-cat-mode=groom] { animation: room-cat-stretch 2.8s ease-in-out infinite; }
.room-cat[data-cat-flavor=stretch] { animation: room-cat-elongate 2.4s cubic-bezier(0.22, 1, 0.36, 1) infinite; }
.room-cat[data-cat-flavor=look] { animation: room-cat-look 2.6s ease-in-out infinite; }
.room-cat[data-cat-flavor=tail-flick] { animation: room-cat-tail-flick 1.1s ease-in-out infinite; }
.room-cat[data-cat-flavor=play] { animation: room-cat-play-hop 0.95s cubic-bezier(0.22, 1, 0.36, 1) infinite; }
.room-cat[data-cat-mode=wander] { animation: room-cat-stride-bob 0.72s ease-in-out infinite; }
.room-cat[data-cat-mode=trot], .room-cat[data-cat-mode=follow] { animation: room-cat-stride-bob 0.5s ease-in-out infinite; }
.room-cat[data-cat-mode=chase] { animation: room-cat-stride-bob 0.4s ease-in-out infinite; }
.room-cat[data-cat-clip=sleep] { animation: room-cat-breathe 4.6s ease-in-out infinite; }
.room-cat.room-cat--still { animation-play-state: paused !important; }
.room-cat.room-cat--reduced { animation: none !important; }
@media (prefers-reduced-motion: reduce) {
  .room-cat { animation: none !important; }
}
`;

function EnergyBall({ spin }: { spin: number }) {
  const deg = (spin * 180) / Math.PI;
  return (
    <svg viewBox="0 0 64 64" width="100%" height="100%" style={{ overflow: "visible" }}>
      <defs>
        <radialGradient id="room-ball-body" cx="36%" cy="30%" r="75%">
          <stop offset="0" stopColor="#8df3ff" />
          <stop offset="0.35" stopColor="#2a62c8" />
          <stop offset="0.75" stopColor="#0f2461" />
          <stop offset="1" stopColor="#050c24" />
        </radialGradient>
        <radialGradient id="room-ball-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0.55" stopColor="#5fe3ff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#5fe3ff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="room-ball-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff1a8" />
          <stop offset="0.5" stopColor="#f5b82e" />
          <stop offset="1" stopColor="#a8700f" />
        </linearGradient>
        <clipPath id="room-ball-clip"><circle cx="32" cy="32" r="22" /></clipPath>
      </defs>
      <circle cx="32" cy="32" r="30" fill="url(#room-ball-glow)" />
      <circle cx="32" cy="32" r="22" fill="url(#room-ball-body)" />
      <g clipPath="url(#room-ball-clip)">
        <g transform={`rotate(${deg} 32 32)`}>
          <ellipse cx="32" cy="32" rx="22" ry="7" fill="none" stroke="url(#room-ball-gold)" strokeWidth="2.6" />
          <ellipse cx="32" cy="32" rx="7" ry="22" fill="none" stroke="#5fe3ff" strokeWidth="1.6" opacity="0.8" />
          <path d="M10 32 Q32 16 54 32" fill="none" stroke="url(#room-ball-gold)" strokeWidth="1.2" opacity="0.7" />
        </g>
      </g>
      <circle cx="32" cy="32" r="22" fill="none" stroke="url(#room-ball-gold)" strokeWidth="1.2" opacity="0.8" />
      <ellipse cx="24" cy="20" rx="8" ry="5" fill="#ffffff" opacity="0.55" transform="rotate(-30 24 20)" />
    </svg>
  );
}

/* ---------- cat video double buffer helpers ---------- */

type CatSlot = "A" | "B";

/** Last play() rejection reason logged per video (so a repeating failure logs once). */
const lastPlayRejection = new WeakMap<HTMLVideoElement, string>();

/** Slot/clip labels used in play-rejected diagnostics. */
interface PlayTag { slot: CatSlot; clip: CatClipId | undefined; }

/**
 * play() that never throws or leaves an unhandled rejection (autoplay policy, jsdom, no src).
 * When play() rejects and onLog is given, logs once per change of rejection reason.
 */
function tryPlay(v: HTMLVideoElement, onLog?: (line: string) => void, tag?: PlayTag): void {
  try {
    const p = v.play() as Promise<void> | undefined;
    if (p && typeof p.then === "function") {
      p.then(() => { lastPlayRejection.delete(v); }, (err: unknown) => {
        if (!onLog) return;
        try {
          const e = err as { name?: string; message?: string } | null;
          const reason = `${e?.name ?? "Error"}: ${e?.message ?? String(err)}`;
          if (lastPlayRejection.get(v) === reason) return;
          lastPlayRejection.set(v, reason);
          onLog(`cat play-rejected slot=${tag?.slot ?? "?"} clip=${tag?.clip ?? "?"} reason=${reason}`);
        } catch { /* logging must never throw */ }
      });
    }
  } catch { /* not playable yet */ }
}

/** Style for one of the two persistent cat video slots. */
function catSlotStyle(active: boolean): CSSProperties {
  return {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "contain",
    display: "block",
    pointerEvents: "none",
    opacity: active ? 1 : 0,
    zIndex: active ? 1 : 0,
  };
}

/* ---------- component ---------- */

interface BallCycle {
  stage: "idle" | "active" | "fade";
  until: number;
  started: number;
  ball: BallState;
  h: number;
  vh: number;
  lastKick: number;
}

const INITIAL_CAT: CatState = makeCat(0.24, "sit");

/* fix30 ball-play sync */
const BALL_CENTRE_DY_PER_ASPECT = 0.35 * 0.044; // times measured stage aspect (width / height) // drawn centre = top - 0.35 * ball height (see render transform)
const CAT_BAT_RADIUS = 0.06; // cat-to-ball distance (y weighted 2.2 like BALL_KICK_RADIUS) that triggers the bat

export function RoomPropsLayer(props: RoomPropsLayerProps) {
  const { visible, actorX, actorY, sleeping, inCall = false, paused = false, reducedMotion = false, demoScene, demoBallElapsedSec, onCatClick, onCatLog } = props;

  const propsRef = useRef(props);
  propsRef.current = props;
  const catRef = useRef<CatState>(INITIAL_CAT);
  const cycleRef = useRef<BallCycle>({
    stage: "idle", until: 0, started: 0, lastKick: 0, h: 0, vh: 0,
    ball: { x: 0.5, y: 0.8, vx: 0, vy: 0, spin: 0 },
  });
  const lastKeyRef = useRef<number | undefined>(props.ballPlayKey);
  const bpRef = useRef<{ id: string | null; key: number | string | undefined; start: number; dir: 1 | -1; batAt: number | null }>(
    { id: null, key: undefined, start: 0, dir: 1, batAt: null },
  );
  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [activeSlot, setActiveSlot] = useState<CatSlot>("A");
  const activeSlotRef = useRef<CatSlot>("A");
  const [sim, setSim] = useState<ViewPose>({ cat: INITIAL_CAT, ball: null, spin: 0, lift: 0, seek: null });

  const isDemo = demoScene !== undefined;
  const propsPaused = shouldPauseProps({ inCall, paused });

  useEffect(() => {
    if (isDemo || !visible || propsPaused) return undefined;
    let raf = 0;
    let last = performance.now();
    let lastDraw = 0;

    const startBall = (cy: BallCycle, now: number): void => {
      const p = propsRef.current;
      const dir: 1 | -1 = p.actorX < 0.5 ? 1 : -1;
      cy.ball = {
        x: clamp(p.actorX + dir * 0.1, BALL_MIN_X, BALL_MAX_X),
        y: clamp(p.actorY, FLOOR_MIN_Y, FLOOR_MAX_Y),
        vx: dir * 0.5, vy: (Math.random() - 0.5) * 0.12, spin: 0,
      };
      cy.h = 0.14;
      cy.vh = 0.35;
      cy.stage = "active";
      cy.started = now;
      cy.until = now + BALL_ACTIVE_MS;
      cy.lastKick = now;
      p.onBallKick?.();
    };

    const tick = (now: number): void => {
      if (now - lastDraw < PROPS_FRAME_MS) {
        raf = requestAnimationFrame(tick);
        return;
      }
      lastDraw = now;
      const p = propsRef.current;
      const layerEl = layerRef.current;
      const stageAspect =
        layerEl && layerEl.clientWidth > 0 && layerEl.clientHeight > 0
          ? layerEl.clientWidth / layerEl.clientHeight
          : 1;
      const ballCentreDy = BALL_CENTRE_DY_PER_ASPECT * stageAspect;
      const dt = (now - last) / 1000;
      last = now;
      const step = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.05) : 0;
      const cy = cycleRef.current;

      const keyChanged = p.ballPlayKey !== lastKeyRef.current;
      lastKeyRef.current = p.ballPlayKey;
      const ballAllowed = !p.sleeping && !p.inCall && !p.reducedMotion;

      /* fix30: ball-play clip sync */
      const bp = bpRef.current;
      const clipId = p.actorClip ?? null;
      if (clipId !== bp.id || p.actorClipKey !== bp.key) {
        bp.id = clipId;
        bp.key = p.actorClipKey;
        bp.start = now;
        bp.dir = p.actorX < 0.5 ? 1 : -1; // locked per clip, same convention as startBall
        bp.batAt = null;
      }
      const bpElapsed = (now - bp.start) / 1000;
      const bpPose = ballAllowed && isBallPlayClip(clipId)
        ? ballPlayPose(clipId, bpElapsed, { actorX: p.actorX, actorY: p.actorY, dir: bp.dir, catBatAtSec: bp.batAt, stageAspect })
        : null;

      /* ball cycle */
      let frame: BallFrame | null = null;
      if (bpPose) {
        // Suppress the random cycle while a ball-play clip is active (and delay its restart afterwards).
        cy.stage = "idle";
        cy.until = now + BALL_GONE_MS;
        if (bpPose.visible) {
          frame = {
            visible: true,
            phase: bpPose.phase === "flight" ? "throw"
              : bpPose.phase === "rest" || bpPose.phase === "held" ? null : "bounce",
            x: bpPose.x,
            floorY: bpPose.y + ballCentreDy,
            height: 0,
            scale: 1,
            opacity: 1,
          };
        }
      } else if (!ballAllowed) {
        cy.stage = "idle";
        cy.until = 0;
      } else {
        if (cy.stage === "idle") {
          if (cy.until === 0) cy.until = now + BALL_FIRST_DELAY_MS;
          if (keyChanged || now >= cy.until) startBall(cy, now);
        } else if (keyChanged) {
          startBall(cy, now);
        }
        if (cy.stage !== "idle") {
          const b = cy.ball;
          if (Math.hypot(b.x - p.actorX, (b.y - p.actorY) * 2.2) < BALL_KICK_RADIUS && now - cy.lastKick > 700) {
            cy.lastKick = now;
            cy.vh = 0.4;
            p.onBallKick?.();
          }
          cy.ball = stepBallPhysics(b, p.actorX, p.actorY, step);
          cy.vh -= GRAVITY * step;
          cy.h += cy.vh * step;
          if (cy.h <= 0) { cy.h = 0; cy.vh = cy.vh < -0.12 ? -cy.vh * 0.55 : 0; }

          if (cy.stage === "active" && now >= cy.until) { cy.stage = "fade"; cy.until = now + BALL_FADE_MS; }
          if (cy.stage === "fade" && now >= cy.until) { cy.stage = "idle"; cy.until = now + BALL_GONE_MS; }
        }
        if (cy.stage !== "idle") {
          const appear = clamp((now - cy.started) / BALL_APPEAR_MS, 0, 1);
          const fade = cy.stage === "fade" ? clamp(1 - (cy.until - now) / BALL_FADE_MS, 0, 1) : 0;
          frame = {
            visible: true,
            phase: cy.stage === "fade" ? "dematerialize" : appear < 1 ? "materialize" : "bounce",
            x: cy.ball.x, floorY: cy.ball.y, height: cy.h,
            scale: cy.stage === "fade" ? 1 - 0.5 * fade : 0.4 + 0.6 * appear,
            opacity: cy.stage === "fade" ? 1 - fade : appear,
          };
        }
      }

      /* cat */
      const prev = catRef.current;
      let cat: CatState;
      if (!p.sleeping && (p.inCall || p.reducedMotion)) {
        cat = holdCat(prev, p.actorX, now);
      } else {
        const bpSpot = bpPose && (bpPose.phase === "flight" || bpPose.phase === "landed")
          ? ballLandingSpot({ actorX: p.actorX, actorY: p.actorY, dir: bp.dir, stageAspect })
          : null;
        const target = bpSpot ?? (cy.stage === "active" && ballAllowed ? { x: cy.ball.x, y: cy.ball.y } : null);
        cat = stepCatBehavior(prev, p.actorX, p.actorY, now, step, p.sleeping, target);
      }
      if (cat.mode === "pounce" && (prev.mode !== "pounce" || cat.modeUntil !== prev.modeUntil)) {
        p.onCatPounce?.();
        if (cy.stage === "active") {
          const dir = cy.ball.x >= cat.x ? 1 : -1;
          cy.ball = { ...cy.ball, vx: dir * (0.45 + Math.random() * 0.2), vy: (Math.random() - 0.5) * 0.3 };
          cy.vh = 0.35;
        }
      }
      if (bpPose && bpPose.phase === "landed" && bp.batAt === null) {
        const L = ballLandingSpot({ actorX: p.actorX, actorY: p.actorY, dir: bp.dir, stageAspect });
        if (Math.hypot(cat.x - L.x, (cat.y - L.y) * 2.2) < CAT_BAT_RADIUS) bp.batAt = bpElapsed; // set once, used from next tick
      }
      // deskLog: transition-only (never per-frame).
      if (cat.mode !== prev.mode) {
        const nextClip = catClipForMode(cat.mode, p.sleeping, p.inCall ?? false);
        p.onCatLog?.(`cat mode=${cat.mode} clip=${nextClip} x=${cat.x.toFixed(2)} y=${cat.y.toFixed(2)}`);
      }
      catRef.current = cat;

      const prog = clamp(1 - (cat.modeUntil - now) / POUNCE_MS, 0, 1);
      const lift = cat.mode === "pounce" ? Math.sin(Math.PI * prog) : 0;
      setSim({ cat, ball: frame, spin: cy.ball.spin, lift, seek: null });
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isDemo, visible, propsPaused]);

  const view: ViewPose = isDemo
    ? demoPose(demoScene as DemoScene, actorX, actorY, demoBallElapsedSec ?? 2.6)
    : sim;
  const { cat, ball, spin, lift, seek } = view;
  const baseClipId = catClipForMode(cat.mode, sleeping, inCall, cat.flavor);
  // fix30: occasional cat-yawn while sitting (decision logic in src/secretary/cat-idle.ts).
  const yawnUsable = Boolean(catClipUrl("cat-yawn")) && !reducedMotion && !propsPaused && !isDemo;
  const [yawning, setYawning] = useState(false);
  const yawnStateRef = useRef<CatYawnState | null>(null);
  useEffect(() => {
    if (!yawnUsable || baseClipId !== "sit") return;
    if (!yawnStateRef.current) yawnStateRef.current = newCatYawnState();
    const stepped = stepCatYawnDwell(yawnStateRef.current);
    yawnStateRef.current = stepped.state;
    let timer = 0;
    const schedule = () => { timer = window.setTimeout(startYawn, catYawnTimerMs()); };
    const startYawn = () => {
      setYawning(true);
      timer = window.setTimeout(() => { setYawning(false); schedule(); }, CAT_YAWN_MS);
    };
    if (stepped.yawn) startYawn(); else schedule();
    return () => { window.clearTimeout(timer); setYawning(false); };
  }, [baseClipId, yawnUsable]);
  const clipId: CatClipId = catIdleVariant(baseClipId, { yawning, yawnAvailable: yawnUsable, reducedMotion, inCall });
  const url = catClipUrl(clipId);

  /* ---- cat video: two persistent slots (never re-keyed / unmounted by clip changes) ---- */
  // Initial url is rendered into slot A (SSR + first paint). After that every src change is
  // done imperatively on the hidden slot, so React never rewrites a src attribute (which would
  // restart loading and flash).
  const initialUrlRef = useRef<string | undefined>(url);
  const slotUrlRef = useRef<Record<CatSlot, string | undefined>>({ A: url, B: undefined });
  const slotClipRef = useRef<Record<CatSlot, CatClipId | undefined>>({ A: clipId, B: undefined });
  const slotErrorRef = useRef<Record<CatSlot, boolean>>({ A: false, B: false });
  const failedUrlRef = useRef<string | undefined>(undefined);
  const clipIdRef = useRef<CatClipId>(clipId);
  clipIdRef.current = clipId;
  const propsPausedRef = useRef(propsPaused);
  propsPausedRef.current = propsPaused;
  const seekRef = useRef<number | null>(seek);
  seekRef.current = seek;

  const getSlot = (s: CatSlot): HTMLVideoElement | null => (s === "A" ? videoARef.current : videoBRef.current);
  
  // play() with rejection logging (reads onCatLog via propsRef, so effects never see a stale callback).
  const playSlot = (s: CatSlot, v: HTMLVideoElement): void =>
    tryPlay(v, propsRef.current.onCatLog, { slot: s, clip: slotClipRef.current[s] ?? clipIdRef.current });

  // A cat <video> slot fired `error`: log it and keep the previous working slot visible.
  const handleVideoError = (slot: CatSlot): void => {
    const failedClip = slotClipRef.current[slot] ?? clipIdRef.current;
    onCatLog?.(`cat video-error clip=${failedClip}`);
    const other: CatSlot = slot === "A" ? "B" : "A";
    failedUrlRef.current = slotUrlRef.current[slot];
    slotErrorRef.current[slot] = true;
    slotUrlRef.current[slot] = undefined;
    slotClipRef.current[slot] = undefined;
    // The broken slot was already revealed (e.g. via the fallback timer): swap back to the
    // previous slot if it still holds a working clip, instead of showing a blank video.
    if (slot === activeSlotRef.current && slotUrlRef.current[other] && !slotErrorRef.current[other]) {
      activeSlotRef.current = other;
      setActiveSlot(other);
      const ov = getSlot(other);
      if (ov && !propsPausedRef.current && seekRef.current == null) playSlot(other, ov);
    }
  };

  // If the layer was hidden (returns null) the <video> elements are recreated; re-sync their src.
  useEffect(() => {
    if (!visible) return;
    (["A", "B"] as const).forEach((s) => {
      const el = getSlot(s);
      const want = slotUrlRef.current[s];
      if (el && want && el.getAttribute("src") !== want) el.src = want;
    });
  }, [visible]);

  // Clip change: load the new url into the hidden slot, reveal it once it has a frame.
  useEffect(() => {
    if (!visible || !url) return undefined;
    const cur = activeSlotRef.current;
    const nxt: CatSlot = cur === "A" ? "B" : "A";
    const nv = getSlot(nxt);
    const ov = getSlot(cur);
    if (slotUrlRef.current[cur] === url) {
      // Already showing this clip; drop any abandoned pending load on the hidden slot.
      nv?.pause();
      return undefined;
    }
    if (!nv) return undefined;
    const incoming: HTMLVideoElement = nv;

    let done = false;
    let timer: number | undefined;
    const detach = (): void => {
      incoming.removeEventListener("loadeddata", reveal);
      incoming.removeEventListener("canplay", reveal);
      incoming.removeEventListener("error", fail);
      if (timer !== undefined) { window.clearTimeout(timer); timer = undefined; }
    };
    // Incoming slot failed to load: never reveal it, the previous slot stays visible.
    function fail(): void {
      done = true;
      detach();
    }
    function reveal(): void {
      if (done) return;
      done = true;
      detach();
      if (slotErrorRef.current[nxt] || incoming.error) return;
      const sk = seekRef.current;
      if (sk != null) {
        try { incoming.pause(); incoming.currentTime = sk; } catch { /* seek not ready yet */ }
      } else if (!propsPausedRef.current) {
        playSlot(nxt, incoming);
      }
      activeSlotRef.current = nxt;
      setActiveSlot(nxt);
      // Previous slot stays visible until now; stop it once the incoming one is on screen.
      ov?.pause();
    }

    nv.addEventListener("loadeddata", reveal);
    nv.addEventListener("canplay", reveal);
    nv.addEventListener("error", fail);
    timer = window.setTimeout(reveal, CAT_VIDEO_REVEAL_FALLBACK_MS);

    let reused = false;
    if (slotUrlRef.current[nxt] === url) {
      // Hidden slot still holds this exact clip: rewind instead of reloading.
      reused = true;
      try { nv.currentTime = 0; } catch { /* not seekable yet */ }
    } else {
      slotErrorRef.current[nxt] = false;
      if (failedUrlRef.current === url) failedUrlRef.current = undefined;
      nv.src = url;
      slotUrlRef.current[nxt] = url;
      slotClipRef.current[nxt] = clipIdRef.current;
    }

    if (!propsPausedRef.current && seekRef.current == null) playSlot(nxt, nv);
    else nv.pause();

    if (reused && nv.readyState >= 2) reveal();

    return () => {
      done = true;
      detach();
    };
  }, [url, visible]);

  // Play / pause the active slot. Covers propsPaused true -> false (wake / unpause): play now and
  // retry on loadeddata/canplay if the element is not decoded yet (readyState < 2).
  useEffect(() => {
    if (!visible) return undefined;
    const v = getSlot(activeSlot);
    if (!v) return undefined;
    if (propsPaused) {
      v.pause();
      return undefined;
    }
    if (seek != null) return undefined;
    if (!url) return undefined;
    // swap in flight plays the incoming slot (unless the incoming clip failed to load and the
    // previous slot is still the one on screen)
    if (slotUrlRef.current[activeSlot] !== url && failedUrlRef.current !== url) return undefined;
    playSlot(activeSlot, v);
    if (v.readyState >= 2) return undefined;
    const retry = (): void => {
      if (!propsPausedRef.current && seekRef.current == null) playSlot(activeSlot, v);
    };
    v.addEventListener("loadeddata", retry);
    v.addEventListener("canplay", retry);
    return () => {
      v.removeEventListener("loadeddata", retry);
      v.removeEventListener("canplay", retry);
    };
  }, [visible, activeSlot, url, seek, propsPaused]);

  // Demo scenes: pause the active slot on the requested frame (shown immediately).
  useEffect(() => {
    if (!visible || seek == null) return undefined;
    const v = getSlot(activeSlot);
    if (!v) return undefined;
    if (!url || slotUrlRef.current[activeSlot] !== url) return undefined; // swap in flight seeks on reveal
    const apply = (): void => {
      try { v.pause(); v.currentTime = seek; } catch { /* seek not ready yet */ }
    };
    if (v.readyState >= 2) apply();
    v.addEventListener("loadeddata", apply);
    v.addEventListener("canplay", apply);
    return () => {
      v.removeEventListener("loadeddata", apply);
      v.removeEventListener("canplay", apply);
    };
  }, [visible, activeSlot, url, seek]);

  // deskLog: props pause transitions (never per-frame).
  const prevPropsPausedRef = useRef(propsPaused);
  useEffect(() => {
    if (prevPropsPausedRef.current === propsPaused) return;
    prevPropsPausedRef.current = propsPaused;
    if (isDemo) return;
    const reason = propsRef.current.inCall ? "inCall" : "paused";
    propsRef.current.onCatLog?.(`cat props paused=${propsPaused} reason=${reason}`);
  }, [propsPaused, isDemo]);

  // Playback watchdog (field diagnostics + recovery). Runs only while visible in the live sim.
  useEffect(() => {
    if (!visible || isDemo) return undefined;
    const startedAt = performance.now();
    let lastSlot: CatSlot | null = null;
    let lastTime = -1;
    let lastAdvanceAt = startedAt;
    let stallStage = 0;
    let lastReplayLog = -Infinity;
    let lastStallLog = -Infinity;
    let lastReloadLog = -Infinity;
    let lastHeartbeat = startedAt;
    let mismatchSince = 0;
    let swapTimer: number | undefined;

    const check = (): void => {
      const now = performance.now();
      const p = propsRef.current;
      const log = p.onCatLog;
      const slot = activeSlotRef.current;
      const v = getSlot(slot);
      if (!v) return;
      const clip = slotClipRef.current[slot] ?? clipIdRef.current;
      const running = !propsPausedRef.current;
      const still = seekRef.current != null;
      const hasSrc = Boolean(v.getAttribute("src") || v.currentSrc);

      // 1. visible video paused/ended while the sim runs: replay (log at most once per 5 s)
      if (running && !still && hasSrc && (v.paused || v.ended)) {
        if (now - lastReplayLog >= 5000) {
          lastReplayLog = now;
          log?.(`cat replay slot=${slot} clip=${clip} paused=${v.paused} ended=${v.ended}`);
        }
        tryPlay(v, log, { slot, clip });
      }

      // 2. stall: currentTime has not advanced for >= 2500 ms while the sim runs
      const t = v.currentTime;
      if (!running || still || !hasSrc || slot !== lastSlot || Math.abs(t - lastTime) > 0.001) {
        lastSlot = slot; lastTime = t; lastAdvanceAt = now; stallStage = 0;
      } else if (now - lastAdvanceAt >= 2500) {
        if (now - lastStallLog >= 10000) {
          lastStallLog = now;
          let opacity = "?";
          try { opacity = window.getComputedStyle(v).opacity; } catch { /* ignore */ }
          log?.(`cat stall slot=${slot} clip=${clip} t=${t.toFixed(2)} paused=${v.paused} readyState=${v.readyState} opacity=${opacity}`);
        }
        if (stallStage === 0) {
          stallStage = 1;
          tryPlay(v, log, { slot, clip });
        } else {
          stallStage = 0;
          lastAdvanceAt = now;
          if (now - lastReloadLog >= 10000) { lastReloadLog = now; log?.(`cat stall reload slot=${slot} clip=${clip}`); }
          try { v.load(); } catch { /* ignore */ }
          tryPlay(v, log, { slot, clip });
        }
      }

      // 3. slot mismatch: shown clip differs from the clip the sim wants for >= 1500 ms
      const want = clipIdRef.current;
      const wantUrl = catClipUrl(want);
      if (still || !wantUrl || slotClipRef.current[slot] === want || failedUrlRef.current === wantUrl) {
        mismatchSince = 0;
      } else if (mismatchSince === 0) {
        mismatchSince = now;
      } else if (now - mismatchSince >= 1500) {
        mismatchSince = now;
        log?.(`cat slot-mismatch want=${want} shown=${slotClipRef.current[slot] ?? "none"} active=${slot}`);
        const nxt: CatSlot = slot === "A" ? "B" : "A";
        const nv = getSlot(nxt);
        if (nv) {
          slotErrorRef.current[nxt] = false;
          nv.src = wantUrl;
          slotUrlRef.current[nxt] = wantUrl;
          slotClipRef.current[nxt] = want;
          if (!propsPausedRef.current) tryPlay(nv, log, { slot: nxt, clip: want }); else nv.pause();
          if (swapTimer !== undefined) window.clearTimeout(swapTimer);
          swapTimer = window.setTimeout(() => {
            swapTimer = undefined;
            if (activeSlotRef.current !== slot || nv.error || slotErrorRef.current[nxt]) return;
            activeSlotRef.current = nxt;
            setActiveSlot(nxt);
            getSlot(slot)?.pause();
          }, CAT_VIDEO_REVEAL_FALLBACK_MS);
        }
      }

      // 4. heartbeat every 30 s so field logs show whether playback advances
      if (now - lastHeartbeat >= 30000) {
        lastHeartbeat = now;
        const c = catRef.current;
        const el = v.parentElement;
        const x = el?.style.left || c.x.toFixed(2);
        const y = el?.style.top || c.y.toFixed(2);
        log?.(`cat heartbeat mode=${c.mode} clip=${clip} x=${x} y=${y} slot=${slot} t=${t.toFixed(2)} paused=${v.paused} propsPaused=${propsPausedRef.current} sleeping=${p.sleeping} inCall=${p.inCall ?? false}`);
      }
    };

    const id = window.setInterval(check, 1000);
    return () => {
      window.clearInterval(id);
      if (swapTimer !== undefined) window.clearTimeout(swapTimer);
    };
  }, [visible, isDemo]);

  if (!visible) return null;

  const showBall = !!ball && ball.visible && ball.opacity > 0;
  const hn = ball ? clamp(ball.height / 0.2, 0, 1) : 0;
  const catShadowScale = 1 - 0.3 * lift;
  const videoPreload = propsPaused ? "metadata" : "auto";

  // Micro-motion: paused while props are paused or reduced motion is on; off in demo scenes
  // (they show a fixed, seeked frame) and for reduced motion.
  const catMotion = propsPaused || reducedMotion || sleeping ? "still" : (cat.mode === "sit" || cat.mode === "groom" || cat.flavor === "play") ? "rest" : (cat.mode === "wander" || cat.mode === "trot" || cat.mode === "chase" || cat.mode === "follow") ? "stride" : "still";

  return (
    <div
      className="room-props-layer"
      data-testid="room-props-layer"
      ref={layerRef}
      data-props-paused={propsPaused ? "true" : "false"}
      style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden" }}
    >
      <style>{CAT_MOTION_CSS}</style>
      {/* cat contact shadow + reflection */}
      <div
        className="room-cat-reflection"
        data-testid="cat-reflection"
        style={softEllipse(cat.x, cat.y + 0.016, 9 * catShadowScale, 1.6, REFLECTION_BG, 2, 0.7 - 0.3 * lift)}
      />
      <div
        className="room-cat-shadow"
        data-testid="cat-shadow"
        style={softEllipse(
          cat.x, cat.y, 13 * catShadowScale, 3.2 * catShadowScale,
          SHADOW_BG,
          1.5, 1 - 0.35 * lift,
        )}
      />

      {/* ball contact shadow + reflection */}
      {showBall && ball && (
        <>
          <div
            className="room-ball-reflection"
            data-testid="ball-reflection"
            style={softEllipse(
              ball.x, ball.floorY + 0.012, 4.4 * ball.scale * (1 - 0.4 * hn), 1.2,
              REFLECTION_BG, 2, ball.opacity * (0.7 - 0.4 * hn),
            )}
          />
          <div
            className="room-ball-shadow"
            data-testid="ball-shadow"
            style={softEllipse(
              ball.x, ball.floorY, 6 * ball.scale * (1 - 0.5 * hn), 2.1 * ball.scale * (1 - 0.5 * hn),
              SHADOW_BG,
              1.5, ball.opacity * (1 - 0.6 * hn),
            )}
          />
        </>
      )}

      {/* cat */}
      <div
        className="room-cat"
        data-cat-motion={catMotion}
        data-testid="room-cat"
        data-cat-clip={clipId}
        data-cat-mode={cat.mode}
        data-cat-flavor={cat.flavor ?? cat.mode}
        onClick={(e) => { e.stopPropagation(); onCatClick?.(); }}
        style={{
          position: "absolute",
          left: `${cat.x * 100}%`,
          top: `${cat.y * 100}%`,
          width: "15.5%",
          aspectRatio: "1 / 1",
          transform: `translate(-50%, ${-92 - lift * 14}%) scaleX(${cat.facing === -1 ? -1 : 1})`,
          pointerEvents: "auto",
          cursor: "pointer",
          zIndex: sleeping ? 760 : catZIndex(12, 1 + Math.round(cat.y * 10)),
        }}
      >
        <video
          ref={videoARef}
          data-slot="A"
          src={initialUrlRef.current}
          preload={videoPreload}
          loop
          muted
          playsInline
          className="room-cat-video"
          style={catSlotStyle(activeSlot === "A")}
          onError={() => handleVideoError("A")}
        />
        <video
          ref={videoBRef}
          data-slot="B"
          preload={videoPreload}
          loop
          muted
          playsInline
          className="room-cat-video"
          style={catSlotStyle(activeSlot === "B")}
          onError={() => handleVideoError("B")}
        />
      </div>

      {/* cat Zzz (only while curled up asleep) */}
      {clipId === "sleep" && (
        <div
          className="room-cat-zzz"
          data-testid="cat-zzz"
          aria-hidden="true"
          style={{
            position: "absolute",
            left: `${cat.x * 100}%`,
            top: `${cat.y * 100}%`,
            width: "15.5%",
            aspectRatio: "1 / 1",
            transform: "translate(-68%, -102%)",
            pointerEvents: "none",
            zIndex: catZIndex(12, 2 + Math.round(cat.y * 10)),
          }}
        >
          <style>{CAT_ZZZ_CSS}</style>
          <svg
            viewBox="0 0 40 60"
            style={{ position: "absolute", left: "-4%", top: "-26%", width: "42%", height: "63%", overflow: "visible" }}
          >
            {CAT_ZZZ_LETTERS.map((z, i) => (
              <text
                key={i}
                className="room-cat-zzz-letter"
                x={z.x}
                y={z.y}
                fontSize={z.size}
                fontWeight={700}
                fontFamily="system-ui, sans-serif"
                fill="#a9d6ff"
                style={{
                  animation: reducedMotion ? "none" : `room-cat-zzz-float 2.6s ease-in-out ${z.delay}s infinite both`,
                  opacity: reducedMotion ? 0.85 : undefined,
                }}
              >
                z
              </text>
            ))}
          </svg>
        </div>
      )}

      {/* ball */}
      {showBall && ball && (
        <div
          className="room-ball"
          data-testid="room-ball"
          data-ball-phase={ball.phase ?? undefined}
          style={{
            position: "absolute",
            left: `${ball.x * 100}%`,
            top: `${(ball.floorY - ball.height) * 100}%`,
            width: "4.4%",
            aspectRatio: "1 / 1",
            transform: `translate(-50%, -85%) scale(${ball.scale})`,
            opacity: ball.opacity,
            pointerEvents: "none",
            zIndex: 2 + Math.round(ball.floorY * 1000),
          }}
        >
          <EnergyBall spin={spin} />
        </div>
      )}
    </div>
  );
}

export { RoomPropsLayer as RoomProps };

export default RoomPropsLayer;

export { BALL_PLAY_CLIPS, catBatBack };
