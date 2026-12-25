/**
 * fix30: ball play synced to the actor clip (pickup-and-throw, kick).
 * Pure function of clip time. All x/y values are stage fractions (y down-positive)
 * of the BALL CENTRE. No randomness, no state, so every phase boundary is continuous.
 *
 * Assumptions (see edits_ball.md):
 *  - Anchors are fractions of the square 640x640 clip frame. The clip is drawn
 *    object-fit: contain, centred in the stage, so clip fractions are first mapped
 *    through the letterbox (clipToStage), then the actor offset (actorX-0.5, actorY-0.75)
 *    is added.
 *  - Anchors are NOT mirrored. The clip is not mirrored and the throw/kick release toward
 *    clip +x (screen right), so flight and bat-back always go right (dir = 1), whatever opts.dir is.
 *  - KICK_FOOT frames 39..41 in ball-anchors.ts are wrong; they are overridden here with
 *    the measured boot-sole pixels (on the 640 frame).
 */
import {
  ANCHOR_FPS,
  PICKUP_HAND,
  PICKUP_GRAB_FRAME,
  PICKUP_RELEASE_FRAME,
  KICK_FOOT,
  KICK_CONTACT_FRAME,
  BALL_REST,
} from "./ball-anchors";

export type BallPlayClip = "pickup-and-throw" | "kick";
export type BallPlayPhase = "rest" | "held" | "flight" | "landed" | "bat-back" | "done";

export interface BallPlayOpts {
  actorX: number;
  actorY: number;
  /** Ignored for flight and bat-back: the clip always releases toward screen right. */
  dir: 1 | -1;
  catBatAtSec?: number | null;
  /** Stage width / stage height (default 1). */
  stageAspect?: number;
}
export interface BallPlayPose {
  visible: boolean;
  x: number;
  y: number;
  phase: BallPlayPhase;
}

export function isBallPlayClip(c: string | null | undefined): c is BallPlayClip {
  return c === "pickup-and-throw" || c === "kick";
}

/* ---------- tunables (stage fractions / seconds) ---------- */
export const HOME_X = 0.5;
export const HOME_Y = 0.75;
export const LANDING_DX = 0.3; // clip-frame widths from home, toward screen right
export const LANDING_DY = 0.06; // below home (floor line)
const FLIGHT_DIR = 1; // clip is not mirrored and releases toward +x
const MAIN_MIN_SEC = 0.62; // main arc; + BOUNCE_SEC gives ~0.8 s total
const BOUNCE_SEC = 0.18;
const BOUNCE_APEX = 0.02;
const BOUNCE_DX = 0.03; // horizontal travel during the bounce
const MAX_SPEED = 0.5; // stage units/s cap on vertical speed in the main arc (keeps per-frame move < 0.03)
const MAX_LOB = 0.06; // max arc height above the straight release->landing line
const BAT_SEC = 1.0;
const BAT_STOP_DX = 0.08; // bat-back stops this far right of home
const BAT_STOP_DY = 0.04; // ...and this far below home
const BLEND_FRAMES_PICKUP = 3; // pre-grab: ball eases onto the hand
const KICK_APPROACH = 14; // frames before kick contact (frame 41) at which the ball starts easing to the boot (starts at frame 27)
const X_MIN = 0.04;
const X_MAX = 0.96;
const CLIP_PX = 640; // clip frame size in pixels

type Pt = readonly [number, number];

/** Measured boot-sole pixels on the 640 frame for kick frames 39..41. */
const KICK_FIX: ReadonlyArray<readonly [number, number, number]> = [
  [39, 443, 414],
  [40, 462, 378],
  [41, 473, 369],
];
const KICK_FOOT_FIXED: ReadonlyArray<Pt> = (() => {
  const t: Pt[] = KICK_FOOT.map((p) => [p[0], p[1]] as Pt);
  for (const [i, px, py] of KICK_FIX) t[i] = [px / CLIP_PX, py / CLIP_PX];
  return t;
})();

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

/**
 * Map a clip-frame fraction to a stage fraction for a clip drawn object-fit: contain,
 * centred. (Actor offset is NOT included.)
 */
export function clipToStage(cx: number, cy: number, stageAspect: number): { x: number; y: number } {
  const a = Number.isFinite(stageAspect) && stageAspect > 0 ? stageAspect : 1;
  if (a > 1) return { x: 0.5 + (cx - 0.5) / a, y: cy };
  if (a < 1) return { x: cx, y: 0.5 + (cy - 0.5) * a };
  return { x: cx, y: cy };
}

/** Clip fraction -> stage fraction, including the actor offset. */
function toStage(cx: number, cy: number, o: { actorX: number; actorY: number; stageAspect?: number }): Pt {
  const m = clipToStage(cx, cy, o.stageAspect ?? 1);
  return [m.x + (o.actorX - HOME_X), m.y + (o.actorY - HOME_Y)];
}

/** Linear interpolation of a per-frame anchor table at fractional frame f. */
function anchorAt(a: ReadonlyArray<Pt>, f: number): Pt {
  const last = a.length - 1;
  if (last < 0) return [0.5, 0.5];
  const c = clamp(f, 0, last);
  const i = Math.min(Math.floor(c), Math.max(last - 1, 0));
  const k = c - i;
  const p = a[i];
  const q = a[Math.min(i + 1, last)];
  return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
}

/** Where the ball ends up after flight (centre, stage fractions). Always to the right. */
export function ballLandingSpot(o: {
  actorX: number;
  actorY: number;
  dir?: 1 | -1;
  stageAspect?: number;
}): { x: number; y: number } {
  const p = toStage(HOME_X + FLIGHT_DIR * LANDING_DX, HOME_Y + LANDING_DY, o);
  return { x: clamp(p[0], X_MIN, X_MAX), y: p[1] };
}

interface Plan {
  startF: number; // rest ends / ball attaches (grab or contact)
  releaseF: number; // flight starts
  tRelease: number;
  tLand: number;
  x0: number;
  y0: number;
  xc: number; // first ground contact x
  xl: number;
  yl: number;
  ex: number; // bat-back end
  ey: number;
  mainSec: number;
  lob: number;
}

function plan(clip: BallPlayClip, o: BallPlayOpts): Plan {
  const kick = clip === "kick";
  const startF = kick ? KICK_CONTACT_FRAME : PICKUP_GRAB_FRAME;
  const releaseF = kick ? KICK_CONTACT_FRAME : PICKUP_RELEASE_FRAME;
  const a = anchorAt(kick ? KICK_FOOT_FIXED : PICKUP_HAND, releaseF);
  const [x0, y0] = toStage(a[0], a[1], o);
  const L = ballLandingSpot(o);
  const xc = clamp(toStage(HOME_X + FLIGHT_DIR * LANDING_DX - FLIGHT_DIR * BOUNCE_DX, HOME_Y + LANDING_DY, o)[0], X_MIN, X_MAX);
  const e = toStage(HOME_X + FLIGHT_DIR * BAT_STOP_DX, HOME_Y + BAT_STOP_DY, o);
  const d = L.y - y0;
  const mainSec = Math.max(MAIN_MIN_SEC, Math.abs(d) / MAX_SPEED);
  const lob = clamp((MAX_SPEED * mainSec - Math.abs(d)) / 4, 0, MAX_LOB);
  const tRelease = releaseF / ANCHOR_FPS;
  return {
    startF, releaseF, tRelease,
    tLand: tRelease + mainSec + BOUNCE_SEC,
    x0, y0, xc, xl: L.x, yl: L.y,
    ex: clamp(e[0], X_MIN, X_MAX), ey: e[1],
    mainSec, lob,
  };
}

/** Clip time (s) at which the ball is released/kicked. */
export function ballReleaseSec(clip: BallPlayClip, o: BallPlayOpts): number {
  return plan(clip, o).tRelease;
}
/** Clip time (s) at which the ball comes to rest at the landing spot. */
export function ballLandSec(clip: BallPlayClip, o: BallPlayOpts): number {
  return plan(clip, o).tLand;
}

function hop(u: number): number {
  if (u < 0.6) { const v = u / 0.6; return 4 * 0.045 * v * (1 - v); }
  if (u < 0.9) { const v = (u - 0.6) / 0.3; return 4 * 0.015 * v * (1 - v); }
  return 0;
}

export function ballPlayPose(clip: BallPlayClip, tSec: number, o: BallPlayOpts): BallPlayPose {
  const kick = clip === "kick";
  const rest0 = BALL_REST[clip];
  const [restX, restY] = toStage(rest0[0], rest0[1], o);
  if (!Number.isFinite(tSec)) return { visible: false, x: restX, y: restY, phase: "rest" };

  const pl = plan(clip, o);
  const anchors = kick ? KICK_FOOT_FIXED : PICKUP_HAND;
  const f = Math.round(tSec * ANCHOR_FPS * 1e6) / 1e6; // guards float error at exact frame times

  /* rest (eases onto the hand/foot over the last few frames so the grab/contact is continuous) */
  if (f < pl.startF) {
    const bf = kick ? KICK_APPROACH : BLEND_FRAMES_PICKUP;
    const w = clamp((f - (pl.startF - bf)) / bf, 0, 1);
    const s = w * w * (3 - 2 * w);
    const a = anchorAt(anchors, pl.startF);
    const [ax, ay] = toStage(a[0], a[1], o);
    return {
      visible: true,
      x: restX + (ax - restX) * s,
      y: restY + (ay - restY) * s,
      phase: "rest",
    };
  }

  /* held: follows the per-frame anchor */
  if (!kick && f < pl.releaseF) {
    const a = anchorAt(anchors, f);
    const [hx, hy] = toStage(a[0], a[1], o);
    return { visible: true, x: hx, y: hy, phase: "held" };
  }

  /* flight: parabola (main arc) then one small bounce, ends exactly on the landing spot */
  const tau = Math.max(0, tSec - pl.tRelease);
  const total = pl.mainSec + BOUNCE_SEC;
  if (tau < total) {
    if (tau < pl.mainSec) {
      const u = tau / pl.mainSec;
      return {
        visible: true,
        x: pl.x0 + (pl.xc - pl.x0) * u,
        y: pl.y0 + (pl.yl - pl.y0) * u - 4 * pl.lob * u * (1 - u),
        phase: "flight",
      };
    }
    const v = (tau - pl.mainSec) / BOUNCE_SEC;
    return {
      visible: true,
      x: pl.xc + (pl.xl - pl.xc) * v,
      y: pl.yl - 4 * BOUNCE_APEX * v * (1 - v),
      phase: "flight",
    };
  }

  /* landed / bat-back / done */
  const batAt = o.catBatAtSec;
  if (typeof batAt === "number" && Number.isFinite(batAt)) {
    const tb = Math.max(batAt, pl.tLand);
    if (tSec >= tb) {
      const u = clamp((tSec - tb) / BAT_SEC, 0, 1);
      const e = 1 - (1 - u) * (1 - u);
      return {
        visible: true,
        x: pl.xl + (pl.ex - pl.xl) * e,
        y: pl.yl + (pl.ey - pl.yl) * e - hop(u),
        phase: u >= 1 ? "done" : "bat-back",
      };
    }
  }
  return { visible: true, x: pl.xl, y: pl.yl, phase: "landed" };
}
