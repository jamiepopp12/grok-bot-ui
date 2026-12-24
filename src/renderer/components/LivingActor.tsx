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
  clipKey: string;
  flipActive?: boolean;
  hopActive?: boolean;
  kickActive?: boolean;
  wanderPaused?: boolean;
  /** Visual-only: suppress stage-life routines while the desk is busy. */
  lifeBusy?: boolean;
  lifeDemo?: LifeDemo;
  lifeDemoRun?: LifeRoutineId;
  /** Normalized elevation in [0, 1], e.g. 0.85 for a mid-hop screenshot. */
  demoElevation?: number;
  onPoseChange?: (pose: { x: number; y: number }) => void;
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
const MAX_TILT_DEG = 4;
const SCALE_NEAR_FAR_MIN = 0.94; // scale at y = Y_MIN (farther)
const SCALE_NEAR_FAR_MAX = 1.04; // scale at y = Y_MAX (closer)
const WANDER_MIN_MS = 9000;
const WANDER_MAX_MS = 18000;
const MOVE_MS = 1600; // keep in sync with CSS --actor-move-ms
const CLIP_FADE_MS = 280;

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
  --shadow-opacity: 0.92;
  --shadow-blur: 4px;
  --speech-glow: 0;
  --actor-move-ms: ${MOVE_MS}ms;
  --life-opacity: 1;
  position: relative;
  z-index: var(--life-z, auto);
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
  transition: transform var(--actor-move-ms) cubic-bezier(0.45, 0.05, 0.25, 1);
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
  transform-origin: 50% 95%;
  animation: livingBreathe 4.2s ease-in-out infinite;
  transition: filter 120ms linear;
}
.living-actor[data-living-state="listen"] .living-actor-body {
  animation: livingBreatheListen 3.8s ease-in-out infinite;
}
.living-actor[data-living-state="talk"] .living-actor-body {
  animation: livingBreatheTalk 2.6s ease-in-out infinite;
  filter:
    drop-shadow(0 0 calc(var(--speech-glow) * 18px)
      rgba(90, 225, 255, calc(var(--speech-glow) * 0.85)));
}
.living-actor[data-living-state="sleep"] .living-actor-body {
  animation: livingSettle 6.5s ease-in-out infinite;
}
.living-actor[data-stage-paused="true"] .living-actor-body {
  animation-play-state: paused;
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
    left var(--actor-move-ms) cubic-bezier(0.45, 0.05, 0.25, 1),
    top var(--actor-move-ms) cubic-bezier(0.45, 0.05, 0.25, 1),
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
    ellipse at center,
    rgba(0, 0, 0, 1) 0%,
    rgba(0, 0, 0, 0.98) 42%,
    rgba(0, 0, 0, 0.85) 58%,
    rgba(40, 150, 200, 0.55) 70%,
    rgba(40, 150, 200, 0.22) 80%,
    rgba(40, 150, 200, 0) 92%
  );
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
    rgba(120, 220, 255, calc(0.10 + var(--speech-glow) * 0.18)) 0%,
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
  transform: translateX(-50%);
  object-fit: contain;
  pointer-events: none;
}

@keyframes livingBreathe {
  0%, 100% { transform: translateY(0) scale(1, 1) rotate(-0.25deg); }
  50% { transform: translateY(-1.2%) scale(1.004, 1.012) rotate(0.25deg); }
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
    clipKey,
    flipActive,
    hopActive,
    kickActive,
    demoElevation,
    wanderPaused,
    lifeBusy,
    lifeDemo,
    lifeDemoRun,
    onPoseChange,
    children,
  } = props;

  const reducedMotion = usePrefersReducedMotion();

  const [pose, setPose] = useState<ActorPose>(CENTER_POSE);
  const poseRef = useRef<ActorPose>(CENTER_POSE);

  const onPoseChangeRef = useRef<LivingActorProps["onPoseChange"]>(onPoseChange);
  useEffect(() => {
    onPoseChangeRef.current = onPoseChange;
  }, [onPoseChange]);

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
  const interrupted = Boolean(lifeBusy || sleeping || talking || listening);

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
    routineRef.current = { id, startedAt: performance.now() };
    returnRef.current = null;
    if (rafRef.current === null) rafRef.current = requestAnimationFrame(frame);
  }, [frame]);

  // Scheduler: cheap 1 s tick; routines only start when the stage is calm.
  const canLife = STAGE_LIFE_ENABLED && active && !reducedMotion && !interrupted && !wanderPaused && !lifeDemo && !lifeDemoRun;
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
    if (!interrupted || !routineRef.current) return;
    const v = viewRef.current;
    routineRef.current = null;
    loopRef.current = false;
    returnRef.current = { fromX: v ? v.x : poseRef.current.x, fromDepth: v ? v.depth : 0, startAt: performance.now() };
    if (rafRef.current === null) rafRef.current = requestAnimationFrame(frame);
  }, [interrupted, frame]);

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

  // Return smoothly to center when talking, sleeping, or reduced motion.
  useEffect(() => {
    if (!(talking || sleeping || reducedMotion || wanderPaused)) return;
    const p = poseRef.current;
    if (
      p.x !== CENTER_POSE.x ||
      p.y !== CENTER_POSE.y ||
      p.tiltDeg !== 0
    ) {
      commit(CENTER_POSE);
    }
  }, [talking, sleeping, reducedMotion, wanderPaused, commit]);

  // Occasional tasteful wandering.
  const canWander = active && !sleeping && !talking && !reducedMotion && !wanderPaused;
  useEffect(() => {
    if (!canWander) return undefined;

    let wanderTimer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const schedule = (): void => {
      const delay =
        WANDER_MIN_MS + Math.random() * (WANDER_MAX_MS - WANDER_MIN_MS);
      wanderTimer = setTimeout(() => {
        if (cancelled) return;
        const target = pickWanderTarget(poseRef.current);
        commit(target);
        // After arriving, relax the tilt back to upright (position unchanged).
        settleTimer = setTimeout(() => {
          if (cancelled) return;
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

  const state = sleeping ? "sleep" : talking ? "talk" : listening ? "listen" : "idle";

  const level = Number.isFinite(speechLevel) ? clamp(speechLevel, 0, 1) : 0;
  const glow = sleeping ? 0 : level;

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
  const stageUrl = lv && lv.clip !== "normal" ? stageClipUrl(lv.clip) : undefined;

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

  const drinkMix = lv && lv.clip === "idle-drink" ? clamp(lv.drink, 0, 1) : 1;
  const bodyOpacity = stageUrl && stageVideoReady ? 1 - drinkMix : 1;

  const style = {
    "--actor-x": lv ? lv.x : pose.x,
    "--actor-y": floorY,
    "--actor-scale": scaleOut,
    "--life-opacity": lv ? lv.opacity : 1,
    "--life-z": lv ? depthZIndex(floorY) : "auto",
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
      data-stage-paused={interrupted ? "true" : "false"}
      style={style}
    >
      <style>{LIVING_ACTOR_CSS}</style>
      <div className="living-reflection" aria-hidden="true" />
            <div
        className="living-shadow"
        data-shadow-scale={shadow.scaleX}
        aria-hidden="true"
      />
      <div className="living-actor-mover">
        <div className="living-actor-flip">
          <div className="living-actor-lift">
            <div
              className="living-actor-body"
              style={
                lv
                  ? { opacity: bodyOpacity, transition: "filter 120ms linear, opacity 150ms linear" }
                  : undefined
              }
            >
              <div
                className={fading ? "living-clip living-clip-fade" : "living-clip"}
                data-fade-phase={fadeToken % 2 === 0 ? "a" : "b"}
              >
                {children}
              </div>
            </div>
            {stageUrl ? (
              <video
                key={lv?.clip}
                className="living-stage-clip"
                src={stageUrl}
                style={{
                  opacity: stageVideoReady ? drinkMix : 0,
                  transition: "opacity 150ms linear",
                }}
                muted
                loop
                autoPlay
                playsInline
                preload="auto"
                onLoadedData={markStageVideoReady}
                onCanPlay={markStageVideoReady}
                onPlaying={markStageVideoReady}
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
