import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  demoLifePose,
  depthToFloorY,
  depthToScale,
  depthZIndex,
  initialLifeScheduler,
  interruptReturnPose,
  routinePoseAt,
  stepLifeScheduler,
} from "../stage-life";
import type { LifeDemo, LifeRoutineId } from "../stage-life";
import { stepSpeechGlow, targetSpeechGlow } from "../speech-glow";

const STAGE_CLIP_GLOB = import.meta.glob("../../../assets/popbot/stage/*.webm", {
  eager: true,
  import: "default",
}) as Record<string, string>;

interface LifeView {
  x: number;
  depth: number;
  clip: string;
  opacity: number;
  drink: number;
  routine: LifeRoutineId | null;
}

interface ReturnTween {
  fromX: number;
  fromDepth: number;
  startAt: number;
}

export type TravelClip = "run-left" | "run-right";
type WanderWalkClip = "walk-left" | "walk-right" | TravelClip;

/** Stage-life routines are enabled (stage clips normalized to the 88.3% foot baseline; shadow and feet stay pinned at every depth). */
const STAGE_LIFE_ENABLED = true;

function stageClipUrl(clip: string): string | undefined {
  const key = Object.keys(STAGE_CLIP_GLOB).find((k) => k.endsWith(`/${clip}.webm`));
  return key ? STAGE_CLIP_GLOB[key] : undefined;
}

export interface ActorPose {
  x: number; // normalized room X, [0.34, 0.66], center 0.5
  y: number; // normalized floor depth, [0.68, 0.80], center 0.75
  scale: number; // perspective scale derived from y, ~0.92..1.05
  tiltDeg: number; // slight turn/tilt toward movement direction
}

export interface LivingActorProps {
  active: boolean;
  sleeping: boolean;
  talking: boolean;
  listening: boolean;
  speechLevel: number;
  /** Optional live audio level ref (0..1) sampled smoothly in rAF without React re-renders. */
  levelRef?: { readonly current: number };
  clipKey: string;
  flipActive?: boolean;
  hopActive?: boolean;
  kickActive?: boolean;
  wanderPaused?: boolean;
  /** Visual-only: suppress stage-life routines while the desk is busy. */
  lifeBusy?: boolean;
  /** Fix27: true while a Grok call is live. "listening" (mic activity) only blocks stage life / wander when this is true. Default false. */
  callLive?: boolean;
  lifeDemo?: LifeDemo;
  lifeDemoRun?: LifeRoutineId;
  /** Normalized elevation in [0, 1], e.g. 0.85 for a mid-hop screenshot. */
  demoElevation?: number;
  /** True while Popp Bot is waking up / being attended to: return to center with an attentive posture. */
  waking?: boolean;
  /** Optional diagnostics sink (e.g. stage video decode errors). */
  onLog?: (line: string) => void;
  onPoseChange?: (pose: { x: number; y: number }) => void;
  /** Fix27: the 640x640 run clip to show in the MAIN emote slot while a wander run is in flight (null = none). */
  onTravelClip?: (clip: TravelClip | null) => void;
  children: ReactNode;
}

export interface ShadowMetrics {
  scaleX: number;
  scaleY: number;
  opacity: number;
  blurPx: number;
}

// ---- Tunables -------------------------------------------------------------
const CENTER_X = 0.5;
const CENTER_Y = 0.75;
const X_MIN = 0.34;
const X_MAX = 0.66;
const Y_MIN = 0.68;
const Y_MAX = 0.8;
const WANDER_RANGE_X = 0.14; // +/- of center
const WANDER_RANGE_Y = 0.035; // subtle depth shift
const MIN_STEP_X = 0.06; // avoid tiny, pointless drifts
const WALK_MIN_DX = 0.015; // smaller moves are not worth a walk clip
const RUN_MIN_DX = 0.09; // moves at least this far (fraction of room width) jog with run-left/run-right
const MAX_TILT_DEG = 4;
const SCALE_NEAR_FAR_MIN = 0.94; // scale at y = Y_MIN (farther)
const SCALE_NEAR_FAR_MAX = 1.04; // scale at y = Y_MAX (closer)
const WANDER_MIN_MS = 9000;
const WANDER_MAX_MS = 18000;
const MOVE_MS = 1600; // keep in sync with CSS --actor-move-ms
const CLIP_FADE_MS = 75;

// Shadow at floor level (elevation 0) and at peak height (elevation 1).
const SHADOW_FLOOR: ShadowMetrics = {
  scaleX: 1,
  scaleY: 1,
  opacity: 0.96,
  blurPx: 2.5,
};
const SHADOW_PEAK: ShadowMetrics = {
  scaleX: 0.56,
  scaleY: 0.5,
  opacity: 0.32,
  blurPx: 9,
};

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

const round4 = (v: number): number => Math.round(v * 10000) / 10000;

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Perspective scale for a floor depth y (farther/higher = smaller). */
function scaleForDepth(y: number): number {
  const t = (clamp(y, Y_MIN, Y_MAX) - Y_MIN) / (Y_MAX - Y_MIN);
  return round4(
    SCALE_NEAR_FAR_MIN + t * (SCALE_NEAR_FAR_MAX - SCALE_NEAR_FAR_MIN),
  );
}

const CENTER_POSE: ActorPose = {
  x: CENTER_X,
  y: CENTER_Y,
  scale: scaleForDepth(CENTER_Y),
  tiltDeg: 0,
};

/**
 * Pure helper: choose a new floor spot near the room center, with perspective
 * scaling and a slight tilt toward the movement direction.
 */
export function pickWanderTarget(
  current: ActorPose,
  rng: () => number = Math.random,
): ActorPose {
  const lo = Math.max(X_MIN, CENTER_X - WANDER_RANGE_X);
  const hi = Math.min(X_MAX, CENTER_X + WANDER_RANGE_X);

  let x = CENTER_X + (rng() * 2 - 1) * WANDER_RANGE_X;
  if (Math.abs(x - current.x) < MIN_STEP_X) {
    // Push to the far side of the current position so it is a visible move.
    const push = MIN_STEP_X + rng() * 0.06;
    x = current.x >= CENTER_X ? current.x - push : current.x + push;
  }
  x = round4(clamp(x, lo, hi));

  const y = round4(
    clamp(CENTER_Y + (rng() * 2 - 1) * WANDER_RANGE_Y, Y_MIN, Y_MAX),
  );

  const dx = x - current.x;
  const tiltDeg = round4(clamp(dx * 28, -MAX_TILT_DEG, MAX_TILT_DEG));

  return { x, y, scale: scaleForDepth(y), tiltDeg };
}

/**
 * Pure helper: contact-shadow metrics for a normalized elevation.
 * 0 = standing on the floor, 1 = peak height. Linear in between.
 */
export function shadowStyleForHeight(elevation: number): ShadowMetrics {
  const e = Number.isFinite(elevation) ? clamp(elevation, 0, 1) : 0;
  const lerp = (a: number, b: number): number => round4(a + (b - a) * e);
  return {
    scaleX: lerp(SHADOW_FLOOR.scaleX, SHADOW_PEAK.scaleX),
    scaleY: lerp(SHADOW_FLOOR.scaleY, SHADOW_PEAK.scaleY),
    opacity: lerp(SHADOW_FLOOR.opacity, SHADOW_PEAK.opacity),
    blurPx: lerp(SHADOW_FLOOR.blurPx, SHADOW_PEAK.blurPx),
  };
}

/** Pure helper: how high Popp Bot is off the floor, normalized to [0, 1]. */
export function actorElevationForClip(
  clipKey: string,
  flipActive: boolean,
  hopActive: boolean,
  demoElevation?: number,
): number {
  if (typeof demoElevation === "number" && Number.isFinite(demoElevation)) {
    return clamp(demoElevation, 0, 1);
  }
  if (flipActive) return 0.85;
  if (hopActive) return 0.78;
  if (clipKey === "hero-hover") return 0.65;
  return 0;
}

// ---- Reduced motion hook --------------------------------------------------
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent): void => setReduced(e.matches);
    setReduced(mql.matches);
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  return reduced;
}

// ---- Styles (injected once per instance; identical content is harmless) ---
const LIVING_ACTOR_CSS = `
.living-actor {
  --actor-x: 0.5;
  --actor-y: 0.75;
  --actor-scale: 1;
  --actor-tilt: 0deg;
  --actor-lift: 0;
  --shadow-sx: 1;
  --shadow-sy: 1;
  --shadow-opacity: 0.42;
  --shadow-blur: 4px;
  --speech-glow: 0;
  --actor-move-ms: ${MOVE_MS}ms;
  --life-opacity: 1;
  position: relative;
  z-index: var(--life-z, 1);
  width: 100%;
  height: 100%;
}

.living-actor-mover {
  position: absolute;
  inset: 0;
  transform:
    translate(
      calc((var(--actor-x) - 0.5) * 100%),
      calc((var(--actor-y) - 0.75) * 100%)
    )
    scale(var(--actor-scale))
    rotate(var(--actor-tilt));
  transform-origin: 50% 88.3%;
  transition: transform var(--actor-move-ms) cubic-bezier(0.4, 0, 0.2, 1);
  will-change: transform;
}

.living-actor-flip {
  position: absolute;
  inset: 0;
  transform: none;
  transform-origin: 50% 50%;
}
.living-actor[data-flip="true"]:not([data-demo-elevation="true"]) .living-actor-flip {
  animation: livingFlip360 900ms cubic-bezier(0.45, 0.05, 0.3, 1) both;
}

.living-actor-lift {
  position: absolute;
  inset: 0;
  transform: translateY(calc(var(--actor-lift) * -12%));
  transform-origin: 50% 95%;
  transition: transform 260ms cubic-bezier(0.22, 0.85, 0.36, 1);
}
.living-actor[data-kick="true"] .living-actor-lift {
  animation: livingKickNudge 420ms ease-out both;
}
.living-actor[data-demo-elevation="true"] .living-actor-lift {
  transition: none;
}

.living-actor-body {
  position: absolute;
  inset: 0;
  z-index: 1;
  transform-origin: 50% 95%;
  animation: livingBreathe 4.2s ease-in-out infinite;
  filter: url(#popp-matte-close);
}
/* Lifelike idle micro-motion: slow weight shift layered on top of breathing.
   Uses the individual translate/rotate properties so it composes with the
   transform-based breathing keyframes instead of replacing them. */
.living-actor[data-living-state="idle"][data-idle-motion="on"] .living-actor-body {
  animation:
    livingBreathe 4.2s ease-in-out infinite,
    livingWeightShift 11s ease-in-out infinite;
}
.living-actor[data-living-state="listen"] .living-actor-body {
  animation: livingBreatheListen 3.8s ease-in-out infinite;
}
.living-actor[data-living-state="talk"] .living-actor-body {
  animation: livingBreatheTalk 2.6s ease-in-out infinite;
  filter:
    url(#popp-matte-close)
    drop-shadow(0 0 calc(1.5px + var(--speech-glow) * 7px)
      rgba(96, 230, 255, calc(var(--speech-glow) * 0.78)))
    drop-shadow(0 0 calc(var(--speech-glow) * 13px)
      rgba(56, 189, 248, calc(var(--speech-glow) * 0.32)));
}
.living-actor[data-living-state="sleep"] .living-actor-body {
  animation: livingSettle 6.5s ease-in-out infinite;
}
.living-actor[data-stage-paused="true"] .living-actor-body {
  animation-play-state: paused;
}
/* Wake: crisp attentive posture lift with a soft glow. Declared after the
   paused rule so the perk always plays. */
.living-actor[data-living-state="wake"] .living-actor-body {
  animation: livingWakePerk 520ms cubic-bezier(0.2, 0.8, 0.3, 1) both;
  animation-play-state: running;
  filter: url(#popp-matte-close) drop-shadow(0 0 8px rgba(90, 225, 255, 0.48));
}
/* Walking fallback: if the walk clip is not decoded yet, step-bob the main
   actor so it never just glides stiffly. */
.living-actor[data-walking="true"][data-stage-ready="false"] .living-actor-body {
  animation: livingWalkBob 640ms ease-in-out infinite;
}

.living-clip {
  position: absolute;
  inset: 0;
}
/* The inner EmotePlayer already double-buffers clips with its own crossfade,
   so this wrapper must never dip below opacity 1 (that caused a blank flash
   on every clip change). The A/B animation names are kept so the animation
   still restarts on each change; they just hold opacity at 1. */
.living-clip.living-clip-fade[data-fade-phase="a"] {
  animation: livingClipFadeA ${CLIP_FADE_MS}ms ease-out both;
}
.living-clip.living-clip-fade[data-fade-phase="b"] {
  animation: livingClipFadeB ${CLIP_FADE_MS}ms ease-out both;
}

.living-shadow,
.living-reflection {
  position: absolute;
  left: calc(var(--actor-x) * 100%);
  pointer-events: none;
  border-radius: 50%;
  transition:
    left var(--actor-move-ms) cubic-bezier(0.4, 0, 0.2, 1),
    top var(--actor-move-ms) cubic-bezier(0.4, 0, 0.2, 1),
    transform 260ms cubic-bezier(0.22, 0.85, 0.36, 1),
    opacity 260ms ease,
    filter 260ms ease;
}
.living-shadow {
  top: calc((var(--actor-y) + 0.133) * 100%);
  width: 38%;
  height: 9.5%;
  transform:
    translate(-50%, -50%)
    scale(
      calc(var(--actor-scale) * var(--shadow-sx)),
      calc(var(--actor-scale) * var(--shadow-sy))
    );
  background: radial-gradient(
    ellipse at 50% 50%,
    rgba(4, 8, 16, 0.34) 0%,
    rgba(4, 8, 16, 0.16) 46%,
    rgba(4, 8, 16, 0) 74%
  );
  filter: blur(3px);
  opacity: var(--shadow-opacity);
}
.living-actor[data-living-state="sleep"] .living-shadow {
  width: 48%;
  height: 6.8%;
  top: 86%;
}
.living-reflection {
  top: calc((var(--actor-y) + 0.155) * 100%);
  width: 24%;
  height: 7.5%;
  transform:
    translate(-50%, -20%)
    scale(calc(var(--actor-scale) * var(--shadow-sx)));
  background: radial-gradient(
    ellipse at center,
    rgba(120, 220, 255, 0.10) 0%,
    rgba(120, 220, 255, 0) 70%
  );
  opacity: calc(0.35 + var(--shadow-opacity) * 0.5);
}
.living-actor[data-living-state="sleep"] .living-reflection {
  opacity: calc((0.35 + var(--shadow-opacity) * 0.5) * 0.5);
}
.living-actor[data-demo-elevation="true"] .living-shadow,
.living-actor[data-demo-elevation="true"] .living-reflection {
  transition: none;
}

.living-actor[data-life="on"] .living-actor-mover,
.living-actor[data-life="on"] .living-shadow,
.living-actor[data-life="on"] .living-reflection {
  transition: none;
}
.living-actor[data-life="on"] .living-actor-mover {
  opacity: var(--life-opacity);
}
.living-actor[data-life="on"] .living-shadow {
  opacity: calc(var(--shadow-opacity) * var(--life-opacity));
}
.living-actor[data-life="on"] .living-reflection {
  opacity: calc((0.35 + var(--shadow-opacity) * 0.5) * var(--life-opacity));
}
.living-stage-clip {
  position: absolute;
  top: 0;
  left: 50%;
  bottom: 0;
  height: 100%;
  width: auto;
  z-index: 3;
  transform: translateX(-50%);
  object-fit: contain;
  pointer-events: none;
  filter: url(#popp-matte-close);
  will-change: opacity;
}

@keyframes livingBreathe {
  0%, 100% { transform: translateY(0) scale(1, 1) rotate(-0.25deg); }
  50% { transform: translateY(-1.2%) scale(1.004, 1.012) rotate(0.25deg); }
}
@keyframes livingWeightShift {
  0%, 100% { translate: 0 0; rotate: 0deg; }
  22% { translate: 0.35% 0; rotate: 0.35deg; }
  50% { translate: 0 0.15%; rotate: 0deg; }
  74% { translate: -0.35% 0; rotate: -0.35deg; }
}
@keyframes livingBreatheListen {
  0%, 100% { transform: translateY(0) scale(1, 1) rotate(0.4deg); }
  50% { transform: translateY(-1%) scale(1.003, 1.01) rotate(0deg); }
}
@keyframes livingBreatheTalk {
  0%, 100% { transform: translateY(0) scale(1, 1); }
  50% { transform: translateY(-0.8%) scale(1.003, 1.008); }
}
@keyframes livingSettle {
  0%, 100% { transform: translateY(0.6%) scale(1, 0.992); }
  50% { transform: translateY(0.3%) scale(1.002, 0.996); }
}
@keyframes livingWakePerk {
  0% { transform: translateY(0.6%) scale(1, 0.99); }
  60% { transform: translateY(-1.8%) scale(1.006, 1.018); }
  100% { transform: translateY(-1.2%) scale(1.004, 1.012); }
}
@keyframes livingWalkBob {
  0% { transform: translateY(0) rotate(-1.2deg); }
  25% { transform: translateY(-2%) rotate(0deg); }
  50% { transform: translateY(0) rotate(1.2deg); }
  75% { transform: translateY(-2%) rotate(0deg); }
  100% { transform: translateY(0) rotate(-1.2deg); }
}
@keyframes livingClipFadeA {
  from { opacity: 1; }
  to { opacity: 1; }
}
@keyframes livingClipFadeB {
  from { opacity: 1; }
  to { opacity: 1; }
}
@keyframes livingFlip360 {
  from { transform: perspective(900px) rotateX(0deg); }
  to { transform: perspective(900px) rotateX(360deg); }
}
@keyframes livingKickNudge {
  0% {
    transform: translateY(calc(var(--actor-lift) * -15%)) translateX(0) rotate(0deg);
  }
  40% {
    transform: translateY(calc(var(--actor-lift) * -15%)) translateX(2.2%) rotate(2.5deg);
  }
  100% {
    transform: translateY(calc(var(--actor-lift) * -15%)) translateX(0) rotate(0deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .living-actor-mover,
  .living-actor-lift,
  .living-shadow,
  .living-reflection {
    transition: none !important;
  }
  .living-actor-flip,
  .living-actor-lift {
    animation: none !important;
  }
  .living-actor-body {
    animation: none !important;
  }
  .living-clip.living-clip-fade {
    animation-duration: 1ms !important;
  }
}
.living-actor[data-reduced-motion="true"] .living-actor-mover,
.living-actor[data-reduced-motion="true"] .living-actor-lift,
.living-actor[data-reduced-motion="true"] .living-shadow,
.living-actor[data-reduced-motion="true"] .living-reflection {
  transition: none !important;
}
.living-actor[data-reduced-motion="true"] .living-actor-flip,
.living-actor[data-reduced-motion="true"] .living-actor-lift {
  animation: none !important;
}
.living-actor[data-reduced-motion="true"] .living-actor-body {
  animation: none !important;
}
`;

// ---- Component ------------------------------------------------------------
export function LivingActor(props: LivingActorProps) {
  const {
    active,
    sleeping,
    talking,
    listening,
    speechLevel,
    levelRef,
    clipKey,
    flipActive,
    hopActive,
    kickActive,
    demoElevation,
    wanderPaused,
    lifeBusy,
    callLive,
    lifeDemo,
    lifeDemoRun,
    waking,
    onLog,
    onPoseChange,
    onTravelClip,
    children,
  } = props;

  const reducedMotion = usePrefersReducedMotion();

  const [pose, setPose] = useState<ActorPose>(CENTER_POSE);
  const poseRef = useRef<ActorPose>(CENTER_POSE);

  const onPoseChangeRef = useRef<LivingActorProps["onPoseChange"]>(onPoseChange);
  useEffect(() => {
    onPoseChangeRef.current = onPoseChange;
  }, [onPoseChange]);

  // Latest-value refs so callbacks stay stable (the scheduler effect must not restart on re-render).
  const onTravelClipRef = useRef<LivingActorProps["onTravelClip"]>(onTravelClip);
  onTravelClipRef.current = onTravelClip;
  const onLogRef = useRef<LivingActorProps["onLog"]>(onLog);
  onLogRef.current = onLog;
  const log = useCallback((line: string): void => {
    const cb = onLogRef.current;
    if (cb) cb(line);
  }, []);

  const commit = useCallback((next: ActorPose): void => {
    poseRef.current = next;
    setPose(next);
    const cb = onPoseChangeRef.current;
    if (cb) cb({ x: next.x, y: next.y });
  }, []);

  // Announce the initial position once so followers (robot cat) know it.
  useEffect(() => {
    const cb = onPoseChangeRef.current;
    if (cb) cb({ x: CENTER_POSE.x, y: CENTER_POSE.y });
  }, []);

  // ---- Stage life: autonomous routines (visual only; never blocks anything) ----
  const [lifeView, setLifeView] = useState<LifeView | null>(null);
  const viewRef = useRef<LifeView | null>(null);
  const routineRef = useRef<{ id: LifeRoutineId; startedAt: number } | null>(null);
  const returnRef = useRef<ReturnTween | null>(null);
  const schedRef = useRef<ReturnType<typeof initialLifeScheduler> | null>(null);
  const loopRef = useRef<boolean>(false);
  const rafRef = useRef<number | null>(null);
  // Fix27: mic activity ("listening") only blocks stage life / wander during a live call.
  const callIsLive = Boolean(callLive);
  const visualInterrupted = Boolean(lifeBusy || sleeping || talking || listening); // visuals only (animation pause, idle micro-motion)
  const interrupted = Boolean(lifeBusy || sleeping || talking || (listening && callIsLive)); // blocks routines, interrupt, wander
  const isWaking = Boolean(waking);
  // Anything that should cancel stage routines and wandering right now.
  const stageBusy = interrupted || isWaking;
  // Why the stage is busy (used for logs only).
  const busyReason: string | null = listening && callIsLive ? "listening" : talking ? "talking" : sleeping ? "sleeping" : isWaking ? "waking" : lifeBusy ? "busy" : null;
  const busyReasonRef = useRef<string | null>(busyReason);
  busyReasonRef.current = busyReason;

  const showView = useCallback((v: LifeView | null): void => {
    viewRef.current = v;
    setLifeView(v);
    const cb = onPoseChangeRef.current;
    if (!cb) return;
    const p = poseRef.current;
    cb(v ? { x: v.x, y: depthToFloorY(v.depth) } : { x: p.x, y: p.y });
  }, []);

  const frame = useCallback((): void => {
    rafRef.current = null;
    const now = performance.now();
    const r = routineRef.current;
    const ret = returnRef.current;
    if (r) {
      let p = routinePoseAt(r.id, now - r.startedAt);
      if (p.done && loopRef.current) {
        r.startedAt = now;
        p = routinePoseAt(r.id, 0);
      }
      if (p.done) {
        routineRef.current = null;
        showView(null);
        return;
      }
      showView({ x: p.x, depth: p.depth, clip: p.clip, opacity: p.opacity, drink: p.drink, routine: r.id });
    } else if (ret) {
      const p = interruptReturnPose(ret, now);
      if (p.done) {
        returnRef.current = null;
        showView(null);
        return;
      }
      showView({ x: p.x, depth: p.depth, clip: "normal", opacity: 1, drink: 0, routine: null });
    } else {
      return;
    }
    rafRef.current = requestAnimationFrame(frame);
  }, [showView]);

  const startRoutine = useCallback((id: LifeRoutineId): void => {
    log(`stage life routine start ${id}`);
    routineRef.current = { id, startedAt: performance.now() };
    returnRef.current = null;
    if (rafRef.current === null) rafRef.current = requestAnimationFrame(frame);
  }, [frame, log]);

  // Scheduler: cheap 1 s tick; routines only start when the stage is calm.
  const canLife =
    STAGE_LIFE_ENABLED &&
    active &&
    !reducedMotion &&
    !stageBusy &&
    !wanderPaused &&
    !lifeDemo &&
    !lifeDemoRun;
  // Log why routines cannot run, once per change.
  const lifeBlockReason: string | null = !STAGE_LIFE_ENABLED
    ? "disabled"
    : !active
      ? "inactive"
      : reducedMotion
        ? "reducedMotion"
        : busyReason ?? (wanderPaused ? "wanderPaused" : lifeDemo || lifeDemoRun ? "demo" : null);
  const blockLogRef = useRef<string | null>(null);
  useEffect(() => {
    if (blockLogRef.current === lifeBlockReason) return;
    blockLogRef.current = lifeBlockReason;
    if (lifeBlockReason) log(`stage life blocked ${lifeBlockReason}`);
  }, [lifeBlockReason, log]);
  useEffect(() => {
    if (!canLife) return undefined;
    schedRef.current = initialLifeScheduler(performance.now());
    const timer = setInterval(() => {
      if (!schedRef.current) return;
      const res = stepLifeScheduler({
        now: performance.now(),
        state: schedRef.current,
        busy: false,
        routineActive: routineRef.current !== null || returnRef.current !== null,
      });
      schedRef.current = res.state;
      if (res.start) startRoutine(res.start);
    }, 1000);
    return () => clearInterval(timer);
  }, [canLife, startRoutine]);

  // Interrupt: cancel instantly, glide home (<= 400 ms), drink vanishes at once.
  useEffect(() => {
    if (!stageBusy || !routineRef.current) return;
    const v = viewRef.current;
    log(`stage life interrupted reason=${busyReasonRef.current ?? "busy"}`);
    routineRef.current = null;
    loopRef.current = false;
    returnRef.current = { fromX: v ? v.x : poseRef.current.x, fromDepth: v ? v.depth : 0, startAt: performance.now() };
    if (rafRef.current === null) rafRef.current = requestAnimationFrame(frame);
  }, [stageBusy, frame, log]);

  // Demo hooks for screenshots: static pose, or a looping routine.
  useEffect(() => {
    if (!STAGE_LIFE_ENABLED || !lifeDemo) return undefined;
    const d = demoLifePose(lifeDemo);
    showView({ x: d.x, depth: d.depth, clip: d.clip, opacity: d.opacity, drink: d.drink, routine: null });
    return () => showView(null);
  }, [lifeDemo, showView]);
  useEffect(() => {
    if (!STAGE_LIFE_ENABLED || !lifeDemoRun) return undefined;
    loopRef.current = true;
    startRoutine(lifeDemoRun);
    return () => {
      loopRef.current = false;
      routineRef.current = null;
      showView(null);
    };
  }, [lifeDemoRun, startRoutine, showView]);
  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    },
    [],
  );

  // Return smoothly to center when talking, sleeping, waking, or reduced motion.
  useEffect(() => {
    if (!(talking || sleeping || reducedMotion || wanderPaused || isWaking)) return;
    const p = poseRef.current;
    if (
      p.x !== CENTER_POSE.x ||
      p.y !== CENTER_POSE.y ||
      p.tiltDeg !== 0
    ) {
      commit(CENTER_POSE);
    }
  }, [talking, sleeping, reducedMotion, wanderPaused, isWaking, commit]);

  // Walking clip used while a wander move is in flight. Raw state is set by the
  // wander timer; the effective value (below) is also derived-suppressed so a
  // stale walk clip can never render in the same frame a blocker turns on.
  const [wanderWalkClipState, setWanderWalkClipState] = useState<WanderWalkClip | null>(null);
  const walkBlocked = Boolean(
    talking || sleeping || reducedMotion || wanderPaused || interrupted || isWaking,
  );
  const wanderWalkClip: WanderWalkClip | null = walkBlocked ? null : wanderWalkClipState;
  useEffect(() => {
    if (walkBlocked) setWanderWalkClipState(null);
  }, [walkBlocked]);

  // Occasional tasteful wandering (paused while the stage is busy or waking).
  const canWander =
    active && !sleeping && !talking && !reducedMotion && !wanderPaused && !stageBusy;
  useEffect(() => {
    if (!canWander) return undefined;

    let wanderTimer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let walkTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const schedule = (): void => {
      const delay =
        WANDER_MIN_MS + Math.random() * (WANDER_MAX_MS - WANDER_MIN_MS);
      wanderTimer = setTimeout(() => {
        if (cancelled) return;
        const current = poseRef.current;
        const target = pickWanderTarget(current);
        const dx = Math.abs(target.x - current.x);
        if (dx > WALK_MIN_DX) {
          const left = target.x < current.x;
          // Meaningful moves jog (run clip in the main emote slot); short ones keep the stage walk clip.
          // A stage-life routine in flight never gets a run clip.
          const run = dx >= RUN_MIN_DX && viewRef.current === null;
          const clip: WanderWalkClip = run ? (left ? "run-left" : "run-right") : left ? "walk-left" : "walk-right";
          setWanderWalkClipState(clip);
          if (walkTimer !== undefined) clearTimeout(walkTimer);
          walkTimer = setTimeout(() => {
            if (cancelled) return;
            setWanderWalkClipState(null);
          }, MOVE_MS);
        }
        commit(target);
        // After arriving, relax the tilt back to upright (position unchanged).
        settleTimer = setTimeout(() => {
          if (cancelled) return;
          setWanderWalkClipState(null);
          const p = poseRef.current;
          if (p.tiltDeg !== 0) {
            commit({ ...p, tiltDeg: 0 });
          }
        }, MOVE_MS);
        schedule();
      }, delay);
    };

    schedule();

    return () => {
      cancelled = true;
      if (wanderTimer !== undefined) clearTimeout(wanderTimer);
      if (settleTimer !== undefined) clearTimeout(settleTimer);
      if (walkTimer !== undefined) clearTimeout(walkTimer);
      setWanderWalkClipState(null);
    };
  }, [canWander, commit]);

  // Crossfade whenever the clip changes (skip the very first render).
  const [fadeToken, setFadeToken] = useState<number>(0);
  const [fading, setFading] = useState<boolean>(false);
  const prevClipKeyRef = useRef<string>(clipKey);
  useEffect(() => {
    if (prevClipKeyRef.current === clipKey) return undefined;
    prevClipKeyRef.current = clipKey;
    setFadeToken((n) => n + 1);
    setFading(true);
    const t = setTimeout(() => setFading(false), CLIP_FADE_MS);
    return () => clearTimeout(t);
  }, [clipKey]);

  const state = isWaking
    ? "wake"
    : sleeping
      ? "sleep"
      : talking
        ? "talk"
        : listening
          ? "listen"
          : "idle";

  const level = Number.isFinite(speechLevel) ? clamp(speechLevel, 0, 1) : 0;
  const rootElRef = useRef<HTMLDivElement | null>(null);
  const glowValRef = useRef<number>(0);
  const speechPropRef = useRef<number>(level);
  speechPropRef.current = level;
  const levelSourceRef = useRef(levelRef);
  levelSourceRef.current = levelRef;

  const talkGlowActive = talking && !sleeping;
  useEffect(() => {
    const el = rootElRef.current;
    if (!el) return undefined;
    if (reducedMotion) {
      const staticGlow = talkGlowActive ? targetSpeechGlow(speechPropRef.current, true, 0) : 0;
      glowValRef.current = staticGlow;
      el.style.setProperty("--speech-glow", staticGlow.toFixed(3));
      return undefined;
    }
    if (!talkGlowActive && glowValRef.current <= 0.004) {
      glowValRef.current = 0;
      el.style.setProperty("--speech-glow", "0");
      return undefined;
    }
    let rafId = 0;
    let lastAt = performance.now();
    const startAt = lastAt;
    const step = (now: number): void => {
      const dt = now - lastAt;
      lastAt = now;
      const liveRaw = levelSourceRef.current ? levelSourceRef.current.current : speechPropRef.current;
      const next = stepSpeechGlow(glowValRef.current, liveRaw, talkGlowActive, dt, now - startAt);
      glowValRef.current = next;
      el.style.setProperty("--speech-glow", next.toFixed(3));
      if (talkGlowActive || next > 0.004) {
        rafId = requestAnimationFrame(step);
      } else {
        glowValRef.current = 0;
        el.style.setProperty("--speech-glow", "0");
      }
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [talkGlowActive, reducedMotion]);

  const glow = talkGlowActive ? glowValRef.current : 0;

  const hasDemo =
    typeof demoElevation === "number" && Number.isFinite(demoElevation);
  const elevation = actorElevationForClip(
    clipKey,
    Boolean(flipActive),
    Boolean(hopActive),
    demoElevation,
  );
  const shadow = shadowStyleForHeight(elevation);

  const lv = lifeView;
  const floorY = lv ? depthToFloorY(lv.depth) : pose.y;
  const scaleOut = round4(pose.scale * (lv ? depthToScale(lv.depth) : 1));
  // run-* clips are 640x640 emote-slot clips (not the 300x400 stage overlay), so only walk-* use the stage video.
  const wanderStageClip = wanderWalkClip === "walk-left" || wanderWalkClip === "walk-right" ? wanderWalkClip : null;
  const travelClip: TravelClip | null = !lv && (wanderWalkClip === "run-left" || wanderWalkClip === "run-right") ? wanderWalkClip : null;
  const activeStageClip: string | null =
    lv && lv.clip !== "normal" ? lv.clip : wanderStageClip;
  const stageUrl = activeStageClip ? stageClipUrl(activeStageClip) : undefined;

  // Tell the overlay which run clip to render in the main emote player (null when the move ends or is blocked).
  useEffect(() => {
    onTravelClipRef.current?.(travelClip);
  }, [travelClip]);
  useEffect(() => () => { onTravelClipRef.current?.(null); }, []);

  // Log stage-life clip changes once per change.
  const lifeClipName = lv && lv.clip !== "normal" ? lv.clip : null;
  const lifeClipLogRef = useRef<string | null>(null);
  useEffect(() => {
    if (lifeClipLogRef.current === lifeClipName) return;
    lifeClipLogRef.current = lifeClipName;
    if (lifeClipName) log(`stage life clip ${lifeClipName}`);
  }, [lifeClipName, log]);

  // Stage video readiness: remember which URL has decoded a frame. Deriving
  // the boolean from the URL means it is false in the very same render that
  // stageUrl changes (no stale-true frame that could blank the main actor),
  // i.e. it resets to false whenever stageUrl changes.
  const [readyStageUrl, setReadyStageUrl] = useState<string | null>(null);
  const stageVideoReady = stageUrl !== undefined && readyStageUrl === stageUrl;
  const markStageVideoReady = useCallback((): void => {
    setReadyStageUrl(stageUrl ?? null);
  }, [stageUrl]);
  // Clear when the stage clip goes away so a later reuse of the same URL
  // starts from "not ready" again.
  useEffect(() => {
    if (!stageUrl) setReadyStageUrl(null);
  }, [stageUrl]);

  // If a stage/walk clip fails to decode, drop it and keep the main actor visible.
  const handleStageVideoError = useCallback((): void => {
    setWanderWalkClipState(null);
    setReadyStageUrl(null);
    if (onLog) onLog(`stage video-error ${activeStageClip}`);
  }, [onLog, activeStageClip]);

  const isDrinkClip = lv !== null && lv.clip === "idle-drink";
  const drinkMix = isDrinkClip ? clamp(lv.drink, 0, 1) : 1;
  // The body stays fully opaque until the stage video is ready (and, for
  // non-drink clips, only vanishes after the video has faded in on top).
  const bodyOpacity = stageUrl && stageVideoReady ? 1 - drinkMix : 1;
  const hidingBodyBehindStage = Boolean(stageUrl) && stageVideoReady && !isDrinkClip;
  const bodyStyle: CSSProperties | undefined =
    lv || stageUrl
      ? {
          opacity: bodyOpacity,
          transition: hidingBodyBehindStage
            ? "opacity 0ms linear 180ms"
            : "opacity 180ms cubic-bezier(0.22, 1, 0.36, 1)",
        }
      : undefined;

  const lifeOpacity = lv
    ? Number.isFinite(lv.opacity)
      ? clamp(lv.opacity, 0, 1)
      : 1
    : 1;

  const idleMotion = !visualInterrupted && !reducedMotion;

  const style = {
    "--actor-x": lv ? lv.x : pose.x,
    "--actor-y": floorY,
    "--actor-scale": scaleOut,
    "--life-opacity": lifeOpacity,
    "--life-z": depthZIndex(floorY),
    "--actor-tilt": `${pose.tiltDeg}deg`,
    "--actor-lift": elevation,
    "--shadow-sx": shadow.scaleX,
    "--shadow-sy": shadow.scaleY,
    "--shadow-opacity": shadow.opacity,
    "--shadow-blur": `${shadow.blurPx}px`,
    "--speech-glow": glow,
  } as CSSProperties;

  return (
    <div
      ref={rootElRef}
      className="living-actor"
      data-living-state={state}
      data-flip={flipActive ? "true" : "false"}
      data-kick={kickActive ? "true" : "false"}
      data-demo-elevation={hasDemo ? "true" : "false"}
      data-elevation={round2(elevation)}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      data-life={lv ? "on" : "off"}
      data-life-routine={lv?.routine ?? "none"}
      data-life-depth={lv ? round2(lv.depth) : 0}
      data-life-clip={lv ? lv.clip : "normal"}
      data-stage-paused={visualInterrupted ? "true" : "false"}
      data-walking={wanderStageClip ? "true" : "false"}
      data-traveling={travelClip ?? "none"}
      data-stage-ready={stageVideoReady ? "true" : "false"}
      data-idle-motion={idleMotion ? "on" : "off"}
      style={style}
    >
      <style>{LIVING_ACTOR_CSS}</style>
      <svg
        aria-hidden="true"
        focusable="false"
        width="0"
        height="0"
        style={{ position: "absolute", width: 0, height: 0, pointerEvents: "none" }}
      >
        <defs>
          <filter id="popp-matte-close" colorInterpolationFilters="sRGB" x="-10%" y="-10%" width="120%" height="120%">
            <feMorphology in="SourceAlpha" operator="dilate" radius="5" result="dilated" />
            <feMorphology in="dilated" operator="erode" radius="5" result="closed" />
            <feFlood floodColor="#0b172a" floodOpacity="1" result="jointFill" />
            <feComposite in="jointFill" in2="closed" operator="in" result="underlay" />
            <feComposite in="SourceGraphic" in2="underlay" operator="over" />
          </filter>
        </defs>
      </svg>
      <div className="living-reflection" aria-hidden="true" />
      <div
        className="living-shadow"
        data-shadow-scale={shadow.scaleX}
        aria-hidden="true"
      />
      <div className="living-actor-mover">
        <div className="living-actor-flip">
          <div className="living-actor-lift">
            <div className="living-actor-body" style={bodyStyle}>
              <div
                className={fading ? "living-clip living-clip-fade" : "living-clip"}
                data-fade-phase={fadeToken % 2 === 0 ? "a" : "b"}
              >
                {children}
              </div>
            </div>
            {stageUrl ? (
              <video
                key={activeStageClip ?? undefined}
                className="living-stage-clip"
                src={stageUrl}
                style={{
                  opacity: stageVideoReady ? drinkMix : 0,
                  transition: `opacity ${isDrinkClip ? 200 : 180}ms cubic-bezier(0.22, 1, 0.36, 1)`,
                }}
                muted
                loop
                autoPlay
                playsInline
                preload="auto"
                onLoadedData={markStageVideoReady}
                onCanPlay={markStageVideoReady}
                onPlaying={markStageVideoReady}
                onError={handleStageVideoError}
                aria-hidden="true"
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export default LivingActor;
