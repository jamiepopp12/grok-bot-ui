import * as React from "react";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface BallState {
  x: number; // normalized floor x in [0.12, 0.88]
  y: number; // normalized floor depth in [0.64, 0.88]
  vx: number; // floor units per second
  vy: number; // floor units per second
  spin: number; // radians, wrapped to [0, 2PI)
}

export interface CatState {
  x: number;
  y: number;
  facing: 1 | -1;
  mode: "sit" | "wander" | "follow";
  targetX: number;
  targetY: number;
  modeUntil: number; // same time base as `now` passed to stepCatBehavior (ms)
}

export type BallPhase = "materialize" | "throw" | "bounce" | "dematerialize";

export interface BallFrame {
  visible: boolean;
  phase: BallPhase | null;
  x: number; // normalized floor x
  floorY: number; // normalized floor depth (where the shadow sits)
  height: number; // lift above the floor, as a fraction of container height
  scale: number; // width multiplier incl. perspective
  opacity: number;
}

export interface RoomPropsLayerProps {
  visible: boolean;
  actorX: number;
  actorY: number;
  sleeping: boolean;
  reducedMotion?: boolean;
  /** Changing to a new nonzero value starts the ~6 s ball emote. */
  ballPlayKey?: number;
  /** When provided, drives the ball sequence directly (seconds). */
  demoBallElapsedSec?: number;
}

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const X_MIN = 0.06; // cat / props may sit outside a lying figure
const X_MAX = 0.94;
const Y_MIN = 0.64;
const Y_MAX = 0.88;
const BALL_X_MIN = 0.12;
const BALL_X_MAX = 0.88;

/** Depth is visually compressed on the perspective floor; scale dy for distances. */
const Y_ASPECT = 2.2;

const BALL_FRICTION = 1.7; // 1/s exponential decay
const BALL_RESTITUTION = 0.78;
const BALL_STOP_SPEED = 0.01;
const BALL_KICK_RADIUS = 0.085;
const BALL_SPIN_K = 55; // radians per floor unit rolled
const MAX_DT = 0.05;

const BALL_WIDTH_PCT = 5.2;
const CAT_WIDTH_PCT = 9.5;
const BALL_GROUND_PCT = (30 / 36) * 100;
const CAT_GROUND_PCT = (64 / 72) * 100;
const CAT_HALF = CAT_WIDTH_PCT / 200;

const BALL_PLAY_TOTAL = 6; // seconds
const HAND_HEIGHT = 0.2;
const BOUNCES = [
  { d: 1.1, h: 0.1 },
  { d: 1.0, h: 0.05 },
  { d: 0.9, h: 0.02 },
];

const NAVY = "#16325b";
const NAVY_DARK = "#0b1d3a";
const GOLD = "#f5b942";
const CYAN = "#22d3ee";

const TWO_PI = Math.PI * 2;
const FRAME_MS = 1000 / 30;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Deterministic pseudo-random in [0, 1) so the step functions stay pure. */
function hash01(a: number, b: number, c: number): number {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

function wrapAngle(a: number): number {
  const m = a % TWO_PI;
  return m < 0 ? m + TWO_PI : m;
}

function floorDist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, (by - ay) * Y_ASPECT);
}

function perspectiveScale(y: number): number {
  const t = clamp((y - Y_MIN) / (Y_MAX - Y_MIN), 0, 1);
  return 0.72 + t * 0.4;
}

/** Half width (normalized x) of the actor's on-screen footprint. */
export function actorFootprintHalfWidth(sleeping: boolean): number {
  return sleeping ? 0.23 : 0.13;
}

/** Min |cat.x - actorX| for the cat to rest clear of the actor. */
function restOffset(sleeping: boolean): number {
  return actorFootprintHalfWidth(sleeping) + CAT_HALF + (sleeping ? 0.03 : 0.02);
}

function insideFootprint(x: number, actorX: number, sleeping: boolean): boolean {
  return Math.abs(x - actorX) < restOffset(sleeping) - 0.015;
}

/** Push an x target outside the actor footprint (nearest side, else the other). */
function outsideX(x: number, actorX: number, sleeping: boolean): number {
  const off = restOffset(sleeping);
  if (Math.abs(x - actorX) >= off) return clamp(x, X_MIN, X_MAX);
  const side = x < actorX ? -1 : 1;
  const c = actorX + side * off;
  if (c >= X_MIN && c <= X_MAX) return c;
  return clamp(actorX - side * off, X_MIN, X_MAX);
}

/** Cat resting spot beside the actor. Sleeping: left of the figure unless off-floor. */
function catSpot(catX: number, actorX: number, actorY: number, sleeping: boolean): { x: number; y: number } {
  const off = restOffset(sleeping);
  const pref = sleeping ? -1 : catX < actorX ? -1 : 1;
  let sx = actorX + pref * off;
  if (sx < X_MIN || sx > X_MAX) {
    const alt = actorX - pref * off;
    sx = alt >= X_MIN && alt <= X_MAX ? alt : clamp(sx, X_MIN, X_MAX);
  }
  return { x: sx, y: clamp(actorY + 0.02, Y_MIN, Y_MAX) };
}

/* ------------------------------------------------------------------ */
/* Ball physics (pure, legacy export kept)                             */
/* ------------------------------------------------------------------ */

export function stepBallPhysics(
  ball: BallState,
  actorX: number,
  actorY: number,
  dtSec: number
): BallState {
  const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0, 0, MAX_DT);

  let { x, y, vx, vy, spin } = ball;

  const dx = x - actorX;
  const dy = (y - actorY) * Y_ASPECT;
  const d = Math.hypot(dx, dy);
  if (d < BALL_KICK_RADIUS) {
    let nx: number;
    let ny: number;
    if (d < 1e-4) {
      nx = x < 0.5 ? -1 : 1;
      ny = 0;
    } else {
      nx = dx / d;
      ny = dy / d;
    }
    const h = hash01(spin, x, y);
    const kick = 0.55 + 0.35 * h;
    const outward = vx * nx + vy * ny;
    if (outward < kick * 0.6) {
      vx = nx * kick;
      vy = ny * kick * 0.45 + (h - 0.5) * 0.12;
    }
  }

  x += vx * dt;
  y += vy * dt;

  const damp = Math.exp(-BALL_FRICTION * dt);
  vx *= damp;
  vy *= damp;
  if (Math.hypot(vx, vy) < BALL_STOP_SPEED) {
    vx = 0;
    vy = 0;
  }

  if (x < BALL_X_MIN) {
    x = BALL_X_MIN + (BALL_X_MIN - x);
    vx = Math.abs(vx) * BALL_RESTITUTION;
  } else if (x > BALL_X_MAX) {
    x = BALL_X_MAX - (x - BALL_X_MAX);
    vx = -Math.abs(vx) * BALL_RESTITUTION;
  }
  if (y < Y_MIN) {
    y = Y_MIN + (Y_MIN - y);
    vy = Math.abs(vy) * BALL_RESTITUTION;
  } else if (y > Y_MAX) {
    y = Y_MAX - (y - Y_MAX);
    vy = -Math.abs(vy) * BALL_RESTITUTION;
  }
  x = clamp(x, BALL_X_MIN, BALL_X_MAX);
  y = clamp(y, Y_MIN, Y_MAX);

  spin = wrapAngle(spin + (vx + vy * 0.35) * dt * BALL_SPIN_K);

  return { x, y, vx, vy, spin };
}

/* ------------------------------------------------------------------ */
/* Ball emote timeline (pure)                                          */
/* ------------------------------------------------------------------ */

/**
 * ~6 s sequence: materialize 0-0.8, throw 0.8-1.6, bounce 1.6-4.6,
 * dematerialize 4.6-6, then hidden. `dir` is the throw direction (1 = right).
 */
export function ballPlayFrame(tSec: number, actorX: number, actorY: number, dir: 1 | -1): BallFrame {
  const hx = clamp(actorX + 0.08 * dir, 0.02, 0.98);
  const ay = clamp(actorY, Y_MIN, Y_MAX);
  const landX = clamp(actorX + 0.3 * dir, BALL_X_MIN, BALL_X_MAX);
  const landY = clamp(ay + 0.05, Y_MIN, Y_MAX);
  const restX = clamp(landX + 0.1 * dir, BALL_X_MIN, BALL_X_MAX);

  if (!Number.isFinite(tSec) || tSec < 0 || tSec >= BALL_PLAY_TOTAL) {
    return { visible: false, phase: null, x: hx, floorY: ay, height: 0, scale: 0, opacity: 0 };
  }
  const t = tSec;

  if (t < 0.8) {
    const u = t / 0.8;
    return {
      visible: true,
      phase: "materialize",
      x: hx,
      floorY: ay,
      height: HAND_HEIGHT + 0.008 * Math.sin(t * 9),
      scale: perspectiveScale(ay) * (0.4 + 0.6 * u),
      opacity: u,
    };
  }
  if (t < 1.6) {
    const u = (t - 0.8) / 0.8;
    const fy = ay + (landY - ay) * u;
    return {
      visible: true,
      phase: "throw",
      x: hx + (landX - hx) * u,
      floorY: fy,
      height: HAND_HEIGHT * (1 - u) + 0.12 * Math.sin(Math.PI * u),
      scale: perspectiveScale(fy),
      opacity: 1,
    };
  }
  if (t < 4.6) {
    const tb = t - 1.6;
    let acc = 0;
    let height = 0;
    for (const b of BOUNCES) {
      if (tb < acc + b.d) {
        const u = (tb - acc) / b.d;
        height = b.h * 4 * u * (1 - u);
        break;
      }
      acc += b.d;
    }
    const p = tb / 3;
    return {
      visible: true,
      phase: "bounce",
      x: landX + (restX - landX) * (1 - (1 - p) * (1 - p)),
      floorY: landY,
      height,
      scale: perspectiveScale(landY),
      opacity: 1,
    };
  }
  const u = (t - 4.6) / 1.4;
  return {
    visible: true,
    phase: "dematerialize",
    x: restX,
    floorY: landY,
    height: 0.04 * u,
    scale: perspectiveScale(landY) * (1 - 0.4 * u),
    opacity: 1 - u,
  };
}

/* ------------------------------------------------------------------ */
/* Cat behavior (pure)                                                 */
/* ------------------------------------------------------------------ */

export function stepCatBehavior(
  cat: CatState,
  actorX: number,
  actorY: number,
  now: number,
  dtSec: number,
  sleeping: boolean,
  ball?: { x: number; y: number } | null
): CatState {
  const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0, 0, 0.1);

  const spot = catSpot(cat.x, actorX, actorY, sleeping);
  const spotX = spot.x;
  const spotY = spot.y;

  let mode = cat.mode;
  let targetX = cat.targetX;
  let targetY = cat.targetY;
  let modeUntil = cat.modeUntil;

  const r = hash01(now, cat.x, cat.y);
  const r2 = hash01(cat.y, now, cat.x + 1.7);
  const r3 = hash01(cat.x + 3.1, cat.y, now * 0.37);
  const wanderX = (): number => outsideX(X_MIN + 0.04 + r2 * (X_MAX - X_MIN - 0.08), actorX, false);

  if (sleeping) {
    targetX = spotX;
    targetY = spotY;
    if (floorDist(cat.x, cat.y, spotX, spotY) > 0.03) {
      mode = "follow";
      modeUntil = now + 1000;
    } else {
      mode = "sit"; // rendered as a calm curl while sleeping
      modeUntil = now + 4000;
    }
  } else if (ball) {
    // Ball emote: trot toward the ball, stay clear of the actor.
    const s = cat.x < ball.x ? -1 : 1;
    targetX = outsideX(ball.x + s * 0.09, actorX, false);
    targetY = clamp(ball.y + 0.02, Y_MIN, Y_MAX);
    mode = floorDist(cat.x, cat.y, targetX, targetY) > 0.03 ? "follow" : "sit";
    modeUntil = now + 1500;
  } else {
    if (mode === "sit" && insideFootprint(cat.x, actorX, false)) {
      mode = "follow";
      targetX = spotX;
      targetY = spotY;
      modeUntil = now + 4000;
    }
    const farFromActor = floorDist(cat.x, cat.y, actorX, actorY) > 0.4;
    const distSpot = floorDist(cat.x, cat.y, spotX, spotY);
    const distTarget = floorDist(cat.x, cat.y, targetX, targetY);

    if (mode === "follow") {
      targetX = spotX;
      targetY = spotY;
      if (distSpot < 0.025) {
        if (r < 0.7) {
          mode = "sit";
          modeUntil = now + 2500 + r2 * 3500;
        } else {
          mode = "wander";
          targetX = wanderX();
          targetY = Y_MIN + r3 * (Y_MAX - Y_MIN);
          modeUntil = now + 4000 + r3 * 3000;
        }
      }
    } else if (mode === "wander") {
      if (distTarget < 0.02 || now >= modeUntil) {
        if (r < 0.55) {
          mode = "follow";
          targetX = spotX;
          targetY = spotY;
          modeUntil = now + 4000 + r2 * 4000;
        } else {
          mode = "sit";
          modeUntil = now + 3000 + r2 * 4000;
        }
      }
    } else if (now >= modeUntil || farFromActor) {
      if (farFromActor || r < 0.5) {
        mode = "follow";
        targetX = spotX;
        targetY = spotY;
        modeUntil = now + 4000 + r2 * 4000;
      } else {
        mode = "wander";
        targetX = wanderX();
        targetY = Y_MIN + r3 * (Y_MAX - Y_MIN);
        modeUntil = now + 4000 + r3 * 3000;
      }
    }
  }

  let x = cat.x;
  let y = cat.y;
  let facing: 1 | -1 = cat.facing;

  if (mode !== "sit") {
    const dx = targetX - x;
    const dyScaled = (targetY - y) * Y_ASPECT;
    const d = Math.hypot(dx, dyScaled);
    if (d > 1e-4) {
      const speed = mode === "follow" ? (d > 0.3 ? 0.34 : 0.2) : 0.09;
      const step = Math.min(speed * dt, d);
      x += (dx / d) * step;
      y += ((dyScaled / d) * step) / Y_ASPECT;
    }
    if (Math.abs(dx) > 0.004) {
      facing = dx > 0 ? 1 : -1;
    }
  } else {
    const toFocus = (ball ? ball.x : actorX) - x;
    if (Math.abs(toFocus) > 0.03) {
      facing = toFocus > 0 ? 1 : -1;
    }
  }

  return {
    x: clamp(x, X_MIN, X_MAX),
    y: clamp(y, Y_MIN, Y_MAX),
    facing,
    mode,
    targetX,
    targetY,
    modeUntil,
  };
}

/* ------------------------------------------------------------------ */
/* SVG sprites                                                         */
/* ------------------------------------------------------------------ */

const svgStyle: React.CSSProperties = { display: "block", width: "100%", height: "auto", overflow: "visible" };

function CatDefs(): React.ReactElement {
  return (
    <defs>
      <radialGradient id="rp-shadow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#000000" stopOpacity={0.6} />
        <stop offset="65%" stopColor="#000000" stopOpacity={0.28} />
        <stop offset="100%" stopColor="#000000" stopOpacity={0} />
      </radialGradient>
      <linearGradient id="rp-navy" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#4a78c0" />
        <stop offset="45%" stopColor={NAVY} />
        <stop offset="100%" stopColor={NAVY_DARK} />
      </linearGradient>
      <linearGradient id="rp-navy-far" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#2a4a80" />
        <stop offset="100%" stopColor="#081428" />
      </linearGradient>
      <radialGradient id="rp-shade" cx="35%" cy="25%" r="80%">
        <stop offset="0%" stopColor="#5b8bd6" />
        <stop offset="45%" stopColor={NAVY} />
        <stop offset="100%" stopColor={NAVY_DARK} />
      </radialGradient>
      <linearGradient id="rp-gold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#fff0b0" />
        <stop offset="50%" stopColor={GOLD} />
        <stop offset="100%" stopColor="#a8730f" />
      </linearGradient>
      <linearGradient id="rp-visor" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#2b3550" />
        <stop offset="45%" stopColor="#06080f" />
        <stop offset="100%" stopColor="#000000" />
      </linearGradient>
      <radialGradient id="rp-glow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor={CYAN} stopOpacity={0.85} />
        <stop offset="100%" stopColor={CYAN} stopOpacity={0} />
      </radialGradient>
    </defs>
  );
}

function BallSprite({ spin, t, holo }: { spin: number; t: number; holo: number }): React.ReactElement {
  const R = 12;
  const cy = -13;
  const pulse = 0.55 + 0.25 * Math.sin(t * 3);
  const offsets = [0, Math.PI / 3, (2 * Math.PI) / 3];
  return (
    <svg viewBox="-20 -30 40 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style={svgStyle}>
      <defs>
        <radialGradient id="rp-ball-body" cx="38%" cy="34%" r="70%">
          <stop offset="0%" stopColor="#fff1b8" />
          <stop offset="30%" stopColor={GOLD} />
          <stop offset="62%" stopColor={CYAN} />
          <stop offset="100%" stopColor={NAVY_DARK} />
        </radialGradient>
        <radialGradient id="rp-ball-glow" cx="50%" cy="50%" r="50%">
          <stop offset="55%" stopColor={CYAN} stopOpacity={0.55} />
          <stop offset="100%" stopColor={CYAN} stopOpacity={0} />
        </radialGradient>
        <clipPath id="rp-ball-clip">
          <circle r={R} />
        </clipPath>
      </defs>
      <g transform={`translate(0 ${cy})`}>
        <circle r={R + 5} fill="url(#rp-ball-glow)" opacity={pulse} />
        <circle r={R} fill="url(#rp-ball-body)" stroke={CYAN} strokeWidth={0.8} />
        {offsets.map((off, i) => (
          <ellipse
            key={i}
            cx={0}
            cy={0}
            rx={Math.max(0.3, Math.abs(Math.cos(spin + off)) * R)}
            ry={R}
            fill="none"
            stroke={CYAN}
            strokeWidth={0.9}
            strokeOpacity={0.85}
          />
        ))}
        <ellipse cx={0} cy={0} rx={R} ry={R * 0.28} fill="none" stroke={GOLD} strokeWidth={0.9} strokeOpacity={0.9} transform="rotate(-18)" />
        <ellipse cx={-4} cy={-5} rx={3.2} ry={2} fill="#ffffff" opacity={0.35} />
        {holo > 0 && (
          <g clipPath="url(#rp-ball-clip)">
            <rect x={-R} y={-R} width={2 * R} height={2 * R} fill={CYAN} opacity={0.35 * holo} />
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <rect
                key={i}
                x={-R}
                y={((i * 3.2 + t * 22) % 25.6) - R}
                width={2 * R}
                height={1}
                fill="#c8faff"
                opacity={0.7 * holo}
              />
            ))}
            <circle r={R - 0.5} fill="none" stroke="#c8faff" strokeWidth={1} opacity={0.8 * holo} />
          </g>
        )}
      </g>
    </svg>
  );
}

function CatHead({ sleeping, glow }: { sleeping: boolean; glow: number }): React.ReactElement {
  const eg = 0.55 + 0.35 * glow;
  return (
    <g>
      <polygon points="-10,-4 -9,-18 -1,-8" fill="url(#rp-navy)" stroke={GOLD} strokeWidth={1} strokeLinejoin="round" />
      <polygon points="-8.2,-6 -8,-14 -3.5,-8" fill={CYAN} opacity={eg} />
      <polygon points="1,-8 9,-18 10,-4" fill="url(#rp-navy)" stroke={GOLD} strokeWidth={1} strokeLinejoin="round" />
      <polygon points="3.5,-8 8,-14 8.2,-6" fill={CYAN} opacity={eg} />
      <ellipse cx={0} cy={0} rx={11.5} ry={9} fill="url(#rp-shade)" stroke={GOLD} strokeWidth={1.1} />
      <path d="M-8 -6.2 Q0 -10 8 -6.2" fill="none" stroke={GOLD} strokeWidth={0.8} opacity={0.9} />
      <ellipse cx={-3} cy={-7} rx={5} ry={1.5} fill="#ffffff" opacity={0.2} />
      <rect x={-9} y={-5} width={18} height={9} rx={4.5} fill="url(#rp-visor)" stroke={CYAN} strokeWidth={0.6} strokeOpacity={0.6} />
      <path d="M-7.5 -3.4 Q-3 -4.8 1 -3.8" fill="none" stroke="#ffffff" strokeOpacity={0.35} strokeWidth={1} strokeLinecap="round" />
      {sleeping ? (
        <g fill="none" stroke={CYAN} strokeWidth={1} strokeLinecap="round" opacity={0.85}>
          <path d="M-6.5 -0.8 Q-4 1.5 -1.5 -0.8" />
          <path d="M1.5 -0.8 Q4 1.5 6.5 -0.8" />
        </g>
      ) : (
        <g>
          <circle cx={-4} cy={-1} r={4.4} fill="url(#rp-glow)" />
          <circle cx={4} cy={-1} r={4.4} fill="url(#rp-glow)" />
          <ellipse cx={-4} cy={-1} rx={2.3} ry={1.7} fill={CYAN} />
          <ellipse cx={4} cy={-1} rx={2.3} ry={1.7} fill={CYAN} />
          <circle cx={-4.8} cy={-1.7} r={0.6} fill="#ffffff" opacity={0.9} />
          <circle cx={3.2} cy={-1.7} r={0.6} fill="#ffffff" opacity={0.9} />
          <path d="M-2.4 2 Q0 3.6 2.4 2" fill="none" stroke={CYAN} strokeWidth={0.8} strokeLinecap="round" />
        </g>
      )}
      <ellipse cx={0} cy={6.2} rx={2} ry={1.1} fill="url(#rp-gold)" />
    </g>
  );
}

function Paw({ x, y, a = 1 }: { x: number; y: number; a?: number }): React.ReactElement {
  return (
    <g transform={`translate(${x} ${y})`}>
      <ellipse cx={0} cy={1} rx={7} ry={3.4} fill="url(#rp-glow)" opacity={0.9 * a} />
      <ellipse cx={0} cy={0} rx={4.4} ry={2.4} fill="url(#rp-navy)" stroke={GOLD} strokeWidth={0.7} opacity={a} />
      <rect x={-2.6} y={0.7} width={5.2} height={1} rx={0.5} fill={CYAN} opacity={a} />
    </g>
  );
}

function ChestP({ x, y, flip }: { x: number; y: number; flip: boolean }): React.ReactElement {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x={-4} y={-4.5} width={8} height={9} rx={1.8} fill="url(#rp-gold)" stroke="#8a5a0a" strokeWidth={0.4} />
      <g transform={flip ? "scale(-1 1)" : undefined}>
        <text
          x={0}
          y={2.6}
          textAnchor="middle"
          fontFamily="Arial, Helvetica, sans-serif"
          fontWeight={800}
          fontSize={7.4}
          fill={NAVY_DARK}
        >
          P
        </text>
      </g>
    </g>
  );
}

function Tail({ d, tx, ty, rot, pivot }: { d: string; tx: number; ty: number; rot: number; pivot: string }): React.ReactElement {
  return (
    <g transform={`rotate(${rot} ${pivot})`}>
      <path d={d} fill="none" stroke="url(#rp-gold)" strokeWidth={6} strokeLinecap="round" />
      <path d={d} fill="none" stroke={NAVY} strokeWidth={4} strokeLinecap="round" />
      <path d={d} fill="none" stroke="#4a78c0" strokeWidth={1} strokeLinecap="round" opacity={0.6} />
      <circle cx={tx} cy={ty} r={5} fill="url(#rp-glow)" />
      <circle cx={tx} cy={ty} r={2.4} fill={CYAN} />
    </g>
  );
}

interface CatSpriteProps {
  mode: CatState["mode"];
  facing: 1 | -1;
  sleeping: boolean;
  t: number;
}

function CatSprite({ mode, facing, sleeping, t }: CatSpriteProps): React.ReactElement {
  const moving = mode !== "sit";
  const curled = !moving && sleeping;
  const flip = facing === -1;
  const glow = 0.5 + 0.5 * Math.sin(t * 2.4);
  const sway = Math.sin(t * 2.6) * (moving ? 10 : 14);
  const phase = t * (mode === "follow" ? 10 : 7);

  let pose: React.ReactElement;

  if (curled) {
    const tipPulse = 0.6 + 0.4 * Math.sin(t * 1.4);
    pose = (
      <g>
        <ellipse cx={0} cy={-9} rx={24} ry={10} fill="url(#rp-shade)" stroke={GOLD} strokeWidth={1.1} />
        <path d="M-16 -15 Q-2 -21 10 -17" fill="none" stroke="url(#rp-gold)" strokeWidth={1.8} strokeLinecap="round" />
        <path d="M-8 -18 Q-9 -9 -6 -1 M3 -19 Q2 -10 5 -1" fill="none" stroke={NAVY_DARK} strokeWidth={0.8} opacity={0.55} />
        <ellipse cx={-10} cy={-14} rx={8} ry={1.6} fill="#ffffff" opacity={0.18} />
        <circle cx={-14} cy={-8} r={2} fill={CYAN} opacity={0.5 + 0.3 * tipPulse} />
        <ChestP x={-2} y={-8} flip={flip} />
        <g transform="translate(15 -11) rotate(12) scale(0.85)">
          <CatHead sleeping glow={glow} />
        </g>
        <Tail d="M-22 -6 C-20 3, 12 4, 20 -2" tx={20} ty={-2} rot={0} pivot="0 0" />
        <Paw x={8} y={-1} />
      </g>
    );
  } else if (moving) {
    const bob = -Math.abs(Math.sin(phase)) * 1.2;
    const legs = [
      { x: -16, off: 0, far: true },
      { x: -9, off: Math.PI, far: false },
      { x: 9, off: Math.PI, far: true },
      { x: 15, off: 0, far: false },
    ];
    const renderLeg = (l: { x: number; off: number; far: boolean }, i: number): React.ReactElement => (
      <g key={i} transform={`translate(${l.x} -14) rotate(${Math.sin(phase + l.off) * 24})`}>
        <rect x={-2.5} y={0} width={5} height={13} rx={2.5} fill={l.far ? "url(#rp-navy-far)" : "url(#rp-navy)"} />
        <rect x={-2.5} y={5} width={5} height={1.4} fill="url(#rp-gold)" opacity={l.far ? 0.7 : 1} />
        <Paw x={1} y={13} a={l.far ? 0.7 : 1} />
      </g>
    );
    pose = (
      <g>
        <Tail d="M-20 -24 C-30 -26, -34 -34, -30 -44" tx={-30} ty={-44} rot={sway} pivot="-20 -24" />
        {legs.filter((l) => l.far).map(renderLeg)}
        <g transform={`translate(0 ${bob})`}>
          <rect x={-22} y={-29} width={40} height={17} rx={8} fill="url(#rp-navy)" stroke={GOLD} strokeWidth={1.1} />
          <rect x={-14} y={-28} width={22} height={2} rx={1} fill="url(#rp-gold)" />
          <path d="M-8 -26 L-8 -14 M0 -26 L0 -14" stroke={NAVY_DARK} strokeWidth={0.8} opacity={0.5} />
          <ellipse cx={-6} cy={-26} rx={11} ry={1.5} fill="#ffffff" opacity={0.2} />
          <circle cx={-15} cy={-20} r={2} fill={CYAN} opacity={0.6 + 0.3 * glow} />
          <ChestP x={11} y={-20} flip={flip} />
          <g transform="translate(22 -30)">
            <CatHead sleeping={false} glow={glow} />
          </g>
        </g>
        {legs.filter((l) => !l.far).map(renderLeg)}
      </g>
    );
  } else {
    pose = (
      <g>
        <Tail d="M-16 -8 C-28 -6, -36 -14, -34 -26" tx={-34} ty={-26} rot={sway} pivot="-16 -8" />
        <ellipse cx={-8} cy={-11} rx={13} ry={11} fill="url(#rp-shade)" stroke={GOLD} strokeWidth={1.1} />
        <path d="M-17 -14 Q-8 -22 0 -12" fill="none" stroke="url(#rp-gold)" strokeWidth={1.2} strokeLinecap="round" />
        <ellipse cx={3} cy={-24} rx={9} ry={15} fill="url(#rp-shade)" stroke={GOLD} strokeWidth={1.1} />
        <ellipse cx={-1} cy={-33} rx={4} ry={6} fill="#ffffff" opacity={0.15} />
        <ChestP x={4} y={-22} flip={flip} />
        <circle cx={4} cy={-30} r={1.4} fill={CYAN} opacity={0.65 + 0.3 * glow} />
        <rect x={6} y={-14} width={5} height={14} rx={2.5} fill="url(#rp-navy)" />
        <rect x={6} y={-8} width={5} height={1.4} fill="url(#rp-gold)" />
        <Paw x={-2} y={-1.5} />
        <Paw x={10} y={-1.5} />
        <g transform="translate(9 -42)">
          <CatHead sleeping={false} glow={glow} />
        </g>
      </g>
    );
  }

  const shadowRx = moving || curled ? 28 : 21;

  return (
    <svg viewBox="-42 -64 84 72" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style={svgStyle}>
      <CatDefs />
      <ellipse cx={0} cy={1} rx={shadowRx} ry={4.2} fill="url(#rp-shadow)" />
      <ellipse cx={0} cy={0.8} rx={shadowRx * 0.55} ry={2} fill="#000000" opacity={0.35} />
      <g transform={flip ? "scale(-1 1)" : undefined}>{pose}</g>
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Layer component                                                     */
/* ------------------------------------------------------------------ */

interface SimState {
  cat: CatState;
  t: number; // seconds, drives cosmetic animation
  ballT: number; // seconds into the ball emote, -1 = inactive
  ballDir: 1 | -1;
  ballAx: number;
  ballAy: number;
}

interface ActorRef {
  x: number;
  y: number;
  sleeping: boolean;
  demo: number | undefined;
}

function dirFor(actorX: number): 1 | -1 {
  return actorX > 0.68 ? -1 : 1;
}

function initialSim(actorX: number, actorY: number, sleeping: boolean): SimState {
  const spot = catSpot(actorX - 1, actorX, actorY, sleeping);
  return {
    cat: {
      x: spot.x,
      y: spot.y,
      facing: spot.x < actorX ? 1 : -1,
      mode: "sit",
      targetX: spot.x,
      targetY: spot.y,
      modeUntil: 0, // lazily set on first loop tick
    },
    t: 0,
    ballT: -1,
    ballDir: dirFor(actorX),
    ballAx: actorX,
    ballAy: actorY,
  };
}

/** Current ball frame (or null when hidden / sleeping). `e` is elapsed emote seconds. */
function activeBall(s: SimState, a: ActorRef): { frame: BallFrame; e: number } | null {
  if (a.sleeping) return null;
  const d = a.demo;
  const useDemo = typeof d === "number" && Number.isFinite(d);
  const e = useDemo && d !== undefined ? d : s.ballT;
  if (e < 0) return null;
  const frame = useDemo
    ? ballPlayFrame(e, a.x, a.y, dirFor(a.x))
    : ballPlayFrame(e, s.ballAx, s.ballAy, s.ballDir);
  return frame.visible ? { frame, e } : null;
}

export function RoomProps(props: RoomPropsLayerProps): React.ReactElement | null {
  const { visible, actorX, actorY, sleeping, reducedMotion = false, ballPlayKey, demoBallElapsedSec } = props;

  const [sim, setSim] = React.useState<SimState>(() => initialSim(actorX, actorY, sleeping));
  const simRef = React.useRef<SimState>(sim);
  const actorRef = React.useRef<ActorRef>({ x: actorX, y: actorY, sleeping, demo: demoBallElapsedSec });
  const lastKeyRef = React.useRef<number>(ballPlayKey ?? 0);

  React.useEffect(() => {
    actorRef.current = { x: actorX, y: actorY, sleeping, demo: demoBallElapsedSec };
    if ((!visible || sleeping) && simRef.current.ballT >= 0) {
      simRef.current = { ...simRef.current, ballT: -1 };
    }
  }, [actorX, actorY, sleeping, visible, demoBallElapsedSec]);

  React.useEffect(() => {
    const k = ballPlayKey ?? 0;
    if (k !== 0 && k !== lastKeyRef.current) {
      const a = actorRef.current;
      if (visible && !a.sleeping) {
        simRef.current = { ...simRef.current, ballT: 0, ballDir: dirFor(a.x), ballAx: a.x, ballAy: a.y };
      }
    }
    lastKeyRef.current = k;
  }, [ballPlayKey, visible]);

  React.useEffect(() => {
    if (!visible || reducedMotion) return undefined;
    if (typeof window === "undefined" || typeof document === "undefined") return undefined;

    let running = true;
    let raf = 0;
    let last = 0;

    const frame = (ts: number): void => {
      if (!running) return;
      if (document.hidden) {
        raf = 0; // paused; resumed by visibilitychange
        return;
      }
      if (last === 0) last = ts;
      const elapsed = ts - last;
      if (elapsed >= FRAME_MS) {
        const dt = Math.min(elapsed / 1000, MAX_DT);
        last = ts;
        const a = actorRef.current;
        const prev = simRef.current;
        let bt = prev.ballT;
        if (a.sleeping) bt = -1;
        else if (bt >= 0) {
          bt += dt;
          if (bt >= BALL_PLAY_TOTAL) bt = -1;
        }
        const catIn: CatState =
          prev.cat.modeUntil <= 0 ? { ...prev.cat, modeUntil: ts + 2500 } : prev.cat;
        const ab = activeBall({ ...prev, ballT: bt }, a);
        const next: SimState = {
          ...prev,
          cat: stepCatBehavior(catIn, a.x, a.y, ts, dt, a.sleeping, ab ? { x: ab.frame.x, y: ab.frame.floorY } : null),
          t: prev.t + dt,
          ballT: bt,
        };
        simRef.current = next;
        setSim(next);
      }
      raf = window.requestAnimationFrame(frame);
    };

    const onVisibility = (): void => {
      if (!document.hidden && running && raf === 0) {
        last = 0;
        raf = window.requestAnimationFrame(frame);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) {
      raf = window.requestAnimationFrame(frame);
    }

    return () => {
      running = false;
      if (raf !== 0) window.cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [visible, reducedMotion]);

  if (!visible) return null;

  const { cat } = sim;
  const t = reducedMotion ? 0 : sim.t;
  const catScale = perspectiveScale(cat.y);

  const rootStyle: React.CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    pointerEvents: "none",
    overflow: "visible",
  };

  const catStyle: React.CSSProperties = {
    position: "absolute",
    left: `${cat.x * 100}%`,
    top: `${cat.y * 100}%`,
    width: `${CAT_WIDTH_PCT * catScale}%`,
    transform: `translate(-50%, -${CAT_GROUND_PCT}%)`,
    zIndex: Math.round(cat.y * 1000),
    pointerEvents: "none",
  };

  const ab = activeBall(sim, { x: actorX, y: actorY, sleeping, demo: demoBallElapsedSec });
  let ballEl: React.ReactElement | null = null;
  if (ab) {
    const { frame: f, e } = ab;
    const holo =
      f.phase === "materialize"
        ? clamp(1 - e / 0.8, 0, 1)
        : f.phase === "dematerialize"
          ? clamp((e - 4.6) / 1.4, 0, 1)
          : 0;
    const op = f.opacity * (holo > 0 ? 0.8 + 0.2 * Math.sin(e * 45) : 1);
    const lift = clamp(f.height / HAND_HEIGHT, 0, 1);
    const shadowW = BALL_WIDTH_PCT * f.scale * 1.15 * (1 - 0.5 * lift);
    const shadowOp = f.opacity * 0.8 * (1 - 0.8 * lift);
    const z = Math.round(f.floorY * 1000);
    const ballStyle: React.CSSProperties = {
      position: "absolute",
      left: `${f.x * 100}%`,
      top: `${(f.floorY - f.height) * 100}%`,
      width: `${BALL_WIDTH_PCT * f.scale}%`,
      transform: `translate(-50%, -${BALL_GROUND_PCT}%)`,
      opacity: clamp(op, 0, 1),
      zIndex: z + 1,
      pointerEvents: "none",
    };
    const shadowStyle: React.CSSProperties = {
      position: "absolute",
      left: `${f.x * 100}%`,
      top: `${f.floorY * 100}%`,
      width: `${shadowW}%`,
      aspectRatio: "4 / 1",
      transform: "translate(-50%, -50%)",
      borderRadius: "50%",
      background: "radial-gradient(ellipse at center, rgba(0,0,0,0.6) 0%, rgba(0,0,0,0.28) 65%, rgba(0,0,0,0) 100%)",
      opacity: clamp(shadowOp, 0, 1),
      zIndex: z,
      pointerEvents: "none",
    };
    ballEl = (
      <>
        <div data-testid="prop-ball-shadow" style={shadowStyle} />
        <div data-testid="prop-ball" data-ball-phase={f.phase ?? undefined} style={ballStyle}>
          <BallSprite spin={wrapAngle(e * 9)} t={e} holo={holo} />
        </div>
      </>
    );
  }

  return (
    <div className="room-props-layer" data-testid="room-props" aria-hidden="true" style={rootStyle}>
      {ballEl}
      <div data-testid="prop-cat" data-mode={cat.mode} data-facing={cat.facing} style={catStyle}>
        <CatSprite mode={cat.mode} facing={cat.facing} sleeping={sleeping} t={t} />
      </div>
    </div>
  );
}

export default RoomProps;
