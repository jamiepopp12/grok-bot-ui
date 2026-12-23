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

export interface RoomPropsLayerProps {
  visible: boolean;
  actorX: number;
  actorY: number;
  sleeping: boolean;
  reducedMotion?: boolean;
}

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const X_MIN = 0.12;
const X_MAX = 0.88;
const Y_MIN = 0.64;
const Y_MAX = 0.88;

/** Depth is visually compressed on the perspective floor; scale dy for distances. */
const Y_ASPECT = 2.2;

const BALL_FRICTION = 1.7; // 1/s exponential decay
const BALL_RESTITUTION = 0.78;
const BALL_STOP_SPEED = 0.01;
const BALL_KICK_RADIUS = 0.085;
const BALL_SPIN_K = 55; // radians per floor unit rolled
const MAX_DT = 0.05;

const CAT_COMPANION_OFFSET = 0.14;

const NAVY = "#16325b";
const NAVY_DARK = "#0b1d3a";
const NAVY_FAR = "#10264a";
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

/* ------------------------------------------------------------------ */
/* Ball physics (pure)                                                 */
/* ------------------------------------------------------------------ */

export function stepBallPhysics(
  ball: BallState,
  actorX: number,
  actorY: number,
  dtSec: number
): BallState {
  const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0, 0, MAX_DT);

  let { x, y, vx, vy, spin } = ball;

  // Kick away from Popp Bot when he gets close.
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

  // Integrate.
  x += vx * dt;
  y += vy * dt;

  // Smooth floor friction.
  const damp = Math.exp(-BALL_FRICTION * dt);
  vx *= damp;
  vy *= damp;
  if (Math.hypot(vx, vy) < BALL_STOP_SPEED) {
    vx = 0;
    vy = 0;
  }

  // Bounce off floor bounds.
  if (x < X_MIN) {
    x = X_MIN + (X_MIN - x);
    vx = Math.abs(vx) * BALL_RESTITUTION;
  } else if (x > X_MAX) {
    x = X_MAX - (x - X_MAX);
    vx = -Math.abs(vx) * BALL_RESTITUTION;
  }
  if (y < Y_MIN) {
    y = Y_MIN + (Y_MIN - y);
    vy = Math.abs(vy) * BALL_RESTITUTION;
  } else if (y > Y_MAX) {
    y = Y_MAX - (y - Y_MAX);
    vy = -Math.abs(vy) * BALL_RESTITUTION;
  }
  x = clamp(x, X_MIN, X_MAX);
  y = clamp(y, Y_MIN, Y_MAX);

  // Rolling spin.
  spin = wrapAngle(spin + (vx + vy * 0.35) * dt * BALL_SPIN_K);

  return { x, y, vx, vy, spin };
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
  sleeping: boolean
): CatState {
  const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0, 0, 0.1);

  // Companion spot ~0.14 beside Popp Bot, on the side the cat is already on.
  let side = cat.x < actorX ? -1 : 1;
  if (actorX + side * CAT_COMPANION_OFFSET < X_MIN || actorX + side * CAT_COMPANION_OFFSET > X_MAX) {
    side = -side;
  }
  const spotX = clamp(actorX + side * CAT_COMPANION_OFFSET, X_MIN, X_MAX);
  const spotY = clamp(actorY + 0.02, Y_MIN, Y_MAX);

  let mode = cat.mode;
  let targetX = cat.targetX;
  let targetY = cat.targetY;
  let modeUntil = cat.modeUntil;

  const r = hash01(now, cat.x, cat.y);
  const r2 = hash01(cat.y, now, cat.x + 1.7);
  const r3 = hash01(cat.x + 3.1, cat.y, now * 0.37);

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
  } else {
    const farFromActor = floorDist(cat.x, cat.y, actorX, actorY) > 0.4;
    const distSpot = floorDist(cat.x, cat.y, spotX, spotY);
    const distTarget = floorDist(cat.x, cat.y, targetX, targetY);

    if (mode === "follow") {
      targetX = spotX;
      targetY = spotY;
      if (distSpot < 0.025) {
        // Arrived: settle in, or go explore.
        if (r < 0.7) {
          mode = "sit";
          modeUntil = now + 2500 + r2 * 3500;
        } else {
          mode = "wander";
          targetX = X_MIN + 0.04 + r2 * (X_MAX - X_MIN - 0.08);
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
    } else {
      // sit
      if (now >= modeUntil || farFromActor) {
        if (farFromActor || r < 0.5) {
          mode = "follow";
          targetX = spotX;
          targetY = spotY;
          modeUntil = now + 4000 + r2 * 4000;
        } else {
          mode = "wander";
          targetX = X_MIN + 0.04 + r2 * (X_MAX - X_MIN - 0.08);
          targetY = Y_MIN + r3 * (Y_MAX - Y_MIN);
          modeUntil = now + 4000 + r3 * 3000;
        }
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
    const toActor = actorX - x;
    if (Math.abs(toActor) > 0.03) {
      facing = toActor > 0 ? 1 : -1;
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

function SharedDefs(): React.ReactElement {
  return (
    <defs>
      <radialGradient id="rp-shadow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#000000" stopOpacity={0.6} />
        <stop offset="65%" stopColor="#000000" stopOpacity={0.28} />
        <stop offset="100%" stopColor="#000000" stopOpacity={0} />
      </radialGradient>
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
    </defs>
  );
}

function BallSprite({ spin, t }: { spin: number; t: number }): React.ReactElement {
  const R = 12;
  const cy = -13;
  const pulse = 0.55 + 0.25 * Math.sin(t * 3);
  const offsets = [0, Math.PI / 3, (2 * Math.PI) / 3];
  return (
    <svg
      viewBox="-20 -30 40 36"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      style={{ display: "block", width: "100%", height: "auto", overflow: "visible" }}
    >
      <SharedDefs />
      <ellipse cx={0} cy={1} rx={R * 1.05} ry={3.5} fill="url(#rp-shadow)" />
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
        <ellipse
          cx={0}
          cy={0}
          rx={R}
          ry={R * 0.28}
          fill="none"
          stroke={GOLD}
          strokeWidth={0.9}
          strokeOpacity={0.9}
          transform="rotate(-18)"
        />
        <ellipse cx={-4} cy={-5} rx={3.2} ry={2} fill="#ffffff" opacity={0.35} />
      </g>
    </svg>
  );
}

function CatHead({
  sleeping,
  glow,
}: {
  sleeping: boolean;
  glow: number;
}): React.ReactElement {
  const earGlow = 0.55 + 0.35 * glow;
  return (
    <g>
      <polygon points="-10,-4 -9,-18 -1,-8" fill={NAVY} stroke={GOLD} strokeWidth={1} strokeLinejoin="round" />
      <polygon points="-8.2,-6 -8,-14 -3.5,-8" fill={CYAN} opacity={earGlow} />
      <polygon points="1,-8 9,-18 10,-4" fill={NAVY} stroke={GOLD} strokeWidth={1} strokeLinejoin="round" />
      <polygon points="3.5,-8 8,-14 8.2,-6" fill={CYAN} opacity={earGlow} />
      <ellipse cx={0} cy={0} rx={11.5} ry={9} fill={NAVY} stroke={GOLD} strokeWidth={1} />
      <rect
        x={-9}
        y={-4}
        width={18}
        height={7}
        rx={3.5}
        fill={NAVY_DARK}
        stroke={CYAN}
        strokeWidth={0.6}
        strokeOpacity={0.5}
      />
      {sleeping ? (
        <g fill="none" stroke={CYAN} strokeWidth={1} strokeLinecap="round" opacity={0.75}>
          <path d="M-6.5 -0.5 Q-4 1.8 -1.5 -0.5" />
          <path d="M1.5 -0.5 Q4 1.8 6.5 -0.5" />
        </g>
      ) : (
        <g>
          <circle cx={-4} cy={-0.5} r={4} fill={CYAN} opacity={0.22} />
          <circle cx={4} cy={-0.5} r={4} fill={CYAN} opacity={0.22} />
          <ellipse cx={-4} cy={-0.5} rx={2.3} ry={1.7} fill={CYAN} />
          <ellipse cx={4} cy={-0.5} rx={2.3} ry={1.7} fill={CYAN} />
        </g>
      )}
      <ellipse cx={0} cy={5.6} rx={2} ry={1.2} fill={GOLD} />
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
  const glow = 0.5 + 0.5 * Math.sin(t * 2.4);
  const sway = Math.sin(t * 2.6) * (moving ? 10 : 14);
  const phase = t * (mode === "follow" ? 10 : 7);

  let pose: React.ReactElement;

  if (curled) {
    const tipPulse = 0.6 + 0.4 * Math.sin(t * 1.4);
    pose = (
      <g>
        <ellipse cx={0} cy={-9} rx={24} ry={10} fill={NAVY} stroke={GOLD} strokeWidth={1} />
        <rect x={-12} y={-18} width={20} height={2} rx={1} fill={GOLD} opacity={0.8} />
        <circle cx={-4} cy={-10} r={2} fill={CYAN} opacity={0.5 + 0.3 * tipPulse} />
        <g transform="translate(15 -11) rotate(12) scale(0.85)">
          <CatHead sleeping glow={glow} />
        </g>
        <path
          d="M-22 -6 C-20 3, 12 4, 20 -2"
          fill="none"
          stroke={NAVY}
          strokeWidth={4.5}
          strokeLinecap="round"
        />
        <circle cx={20} cy={-2} r={2.6} fill={CYAN} opacity={tipPulse} />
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
        <rect x={-2.5} y={0} width={5} height={13} rx={2.5} fill={l.far ? NAVY_FAR : NAVY} />
        <ellipse cx={1} cy={13.2} rx={4} ry={2.2} fill={GOLD} opacity={l.far ? 0.8 : 1} />
      </g>
    );
    pose = (
      <g>
        <g transform={`rotate(${sway} -20 -24)`}>
          <path
            d="M-20 -24 C-30 -26, -34 -34, -30 -44"
            fill="none"
            stroke={NAVY}
            strokeWidth={4.5}
            strokeLinecap="round"
          />
          <circle cx={-30} cy={-44} r={3.6} fill={CYAN} opacity={0.3} />
          <circle cx={-30} cy={-44} r={2.4} fill={CYAN} />
        </g>
        {legs.filter((l) => l.far).map(renderLeg)}
        <g transform={`translate(0 ${bob})`}>
          <rect x={-22} y={-29} width={40} height={17} rx={8} fill={NAVY} stroke={GOLD} strokeWidth={1} />
          <rect x={-14} y={-28} width={22} height={2} rx={1} fill={GOLD} opacity={0.8} />
          <circle cx={10} cy={-20} r={2} fill={CYAN} opacity={0.6 + 0.3 * glow} />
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
        <g transform={`rotate(${sway} -16 -8)`}>
          <path
            d="M-16 -8 C-28 -6, -36 -14, -34 -26"
            fill="none"
            stroke={NAVY}
            strokeWidth={4.5}
            strokeLinecap="round"
          />
          <circle cx={-34} cy={-26} r={3.6} fill={CYAN} opacity={0.3} />
          <circle cx={-34} cy={-26} r={2.4} fill={CYAN} />
        </g>
        <ellipse cx={-8} cy={-11} rx={13} ry={11} fill={NAVY} stroke={GOLD} strokeWidth={1} />
        <ellipse cx={3} cy={-24} rx={9} ry={15} fill={NAVY} stroke={GOLD} strokeWidth={1} />
        <ellipse cx={6} cy={-24} rx={3} ry={6} fill={GOLD} opacity={0.9} />
        <circle cx={6} cy={-22} r={2} fill={CYAN} opacity={0.65 + 0.3 * glow} />
        <rect x={6} y={-14} width={5} height={14} rx={2.5} fill={NAVY} />
        <ellipse cx={-2} cy={-1} rx={6} ry={2.5} fill={GOLD} />
        <ellipse cx={10} cy={-1} rx={5} ry={2.5} fill={GOLD} />
        <g transform="translate(9 -42)">
          <CatHead sleeping={false} glow={glow} />
        </g>
      </g>
    );
  }

  const shadowRx = curled ? 28 : moving ? 28 : 21;

  return (
    <svg
      viewBox="-42 -64 84 72"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      style={{ display: "block", width: "100%", height: "auto", overflow: "visible" }}
    >
      <SharedDefs />
      <ellipse cx={0} cy={1} rx={shadowRx} ry={4.2} fill="url(#rp-shadow)" />
      <g transform={facing === -1 ? "scale(-1 1)" : undefined}>{pose}</g>
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Layer component                                                     */
/* ------------------------------------------------------------------ */

interface SimState {
  ball: BallState;
  cat: CatState;
  t: number; // seconds, drives cosmetic animation
}

function initialSim(): SimState {
  return {
    ball: { x: 0.62, y: 0.78, vx: 0, vy: 0, spin: 0.6 },
    cat: {
      x: 0.34,
      y: 0.76,
      facing: 1,
      mode: "sit",
      targetX: 0.34,
      targetY: 0.76,
      modeUntil: 0, // lazily set on first loop tick
    },
    t: 0,
  };
}

const BALL_WIDTH_PCT = 5.2;
const CAT_WIDTH_PCT = 9.5;
const BALL_GROUND_PCT = (30 / 36) * 100;
const CAT_GROUND_PCT = (64 / 72) * 100;

export function RoomProps(props: RoomPropsLayerProps): React.ReactElement | null {
  const { visible, actorX, actorY, sleeping, reducedMotion = false } = props;

  const [sim, setSim] = React.useState<SimState>(initialSim);
  const simRef = React.useRef<SimState>(sim);
  const actorRef = React.useRef({ x: actorX, y: actorY, sleeping });

  React.useEffect(() => {
    actorRef.current = { x: actorX, y: actorY, sleeping };
  }, [actorX, actorY, sleeping]);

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
        const catIn: CatState =
          prev.cat.modeUntil <= 0 ? { ...prev.cat, modeUntil: ts + 2500 } : prev.cat;
        const next: SimState = {
          ball: stepBallPhysics(prev.ball, a.x, a.y, dt),
          cat: stepCatBehavior(catIn, a.x, a.y, ts, dt, a.sleeping),
          t: prev.t + dt,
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

  const { ball, cat } = sim;
  const t = reducedMotion ? 0 : sim.t;

  const ballScale = perspectiveScale(ball.y);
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

  const ballStyle: React.CSSProperties = {
    position: "absolute",
    left: `${ball.x * 100}%`,
    top: `${ball.y * 100}%`,
    width: `${BALL_WIDTH_PCT * ballScale}%`,
    transform: `translate(-50%, -${BALL_GROUND_PCT}%)`,
    zIndex: Math.round(ball.y * 1000),
    pointerEvents: "none",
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

  return (
    <div className="room-props-layer" data-testid="room-props" aria-hidden="true" style={rootStyle}>
      <div data-testid="prop-ball" style={ballStyle}>
        <BallSprite spin={ball.spin} t={t} />
      </div>
      <div data-testid="prop-cat" data-mode={cat.mode} data-facing={cat.facing} style={catStyle}>
        <CatSprite mode={cat.mode} facing={cat.facing} sleeping={sleeping} t={t} />
      </div>
    </div>
  );
}

export default RoomProps;
