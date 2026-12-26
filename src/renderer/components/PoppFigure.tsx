import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Phase } from "../../core/types";
import { IDLE_WANDER_AFTER_MS, WANDER_MS } from "../avatar-pose";
import bodyUrl from "../../../assets/characters/popp-bot/parts/body.png";
import headUrl from "../../../assets/characters/popp-bot/parts/head.png";
import armLUrl from "../../../assets/characters/popp-bot/parts/arm-l.png";
import armRUrl from "../../../assets/characters/popp-bot/parts/arm-r.png";
import { initialMotion, stepMotion, type MotionOptions, type MotionState } from "../avatar-motion";
import {
  FIGURE_ORIGIN_X,
  FIGURE_ORIGIN_Y,
  FIGURE_SCALE,
  FIGURE_SOURCE_H,
  FIGURE_SOURCE_W,
  FIGURE_SQUASH_PIVOT,
  FIGURE_VIEW_H,
  FIGURE_VIEW_W,
  boredLift,
  dampJoints,
  figureSpriteSize,
  figureWalks,
  groundedLift,
  hoverLift,
  poseTargets,
  resolveFigurePose,
  secondaryMotion,
  type FigurePose,
  type Joints,
  type Quip,
} from "../figure-motion";

const SOURCE_W = FIGURE_SOURCE_W;
const SOURCE_H = FIGURE_SOURCE_H;
const SCALE = FIGURE_SCALE;
const OX = FIGURE_ORIGIN_X;
const OY = FIGURE_ORIGIN_Y;

const LEFT_SHOULDER = { x: 152, y: 252 };
const RIGHT_SHOULDER = { x: 296, y: 252 };
const NECK = { x: 223, y: 218 };
const FOOT_PIVOT = FIGURE_SQUASH_PIVOT;

const WIDESCREEN: MotionOptions = { widescreen: true };

type FaceName = "happy" | "laugh" | "wink" | "think" | "sleep" | "talk";

function faceFor(pose: FigurePose): FaceName {
  if (pose === "laugh") return "laugh";
  if (pose === "thumbsup") return "wink";
  if (pose === "think") return "think";
  if (pose === "sleep") return "sleep";
  if (pose === "speak") return "talk";
  return "happy";
}

function around(x: number, y: number, angle: number): string {
  return `translate(${x} ${y}) rotate(${angle.toFixed(2)}) translate(${-x} ${-y})`;
}

function windowSize(): { w: number; h: number } {
  if (typeof window === "undefined") return { w: 1280, h: 720 };
  return { w: window.innerWidth, h: window.innerHeight };
}

/**
 * Popp Bot, frameless on pure black, free to move across the whole stage.
 * The stage fills its parent (give the parent the full window). The sprite box is moved
 * with transform: translate3d(x, y, 0) scaleX(facing), GPU-composited.
 * Children render inside the moving sprite box (rings, waves, hang-up countdown).
 */
export function PoppFigure({
  phase,
  onCall = false,
  lineSpeaking = false,
  asleep = false,
  wake = false,
  quip = "none",
  levelRef,
  reduced = false,
  children,
}: {
  phase: Phase;
  onCall?: boolean;
  lineSpeaking?: boolean;
  asleep?: boolean;
  wake?: boolean;
  quip?: Quip;
  levelRef: { current: number };
  reduced?: boolean;
  children?: ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const sprite = useRef<HTMLDivElement>(null);
  const figure = useRef<SVGGElement>(null);
  const head = useRef<SVGGElement>(null);
  const torso = useRef<SVGGElement>(null);
  const lua = useRef<SVGGElement>(null);
  const rua = useRef<SVGGElement>(null);
  const flames = useRef<SVGGElement>(null);
  const reactor = useRef<SVGEllipseElement>(null);
  const visorGlow = useRef<SVGEllipseElement>(null);
  const mouth = useRef<SVGPathElement>(null);
  const faces = useRef<Record<FaceName, SVGGElement | null>>({
    happy: null,
    laugh: null,
    wink: null,
    think: null,
    sleep: null,
    talk: null,
  });
  const zzz = useRef<SVGTextElement>(null);
  const joints = useRef<Joints>(poseTargets("idle"));
  const bored = useRef(false);
  const boredStarted = useRef(0);
  const motion = useRef<MotionState | null>(null);
  const view = useRef(windowSize());
  const sized = useRef({ w: 0, h: 0 });
  const [firstSize] = useState(() => {
    const start = windowSize();
    return figureSpriteSize(start.w, start.h);
  });

  // Track the stage size so bounds always cover the full widescreen window.
  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    const read = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) view.current = { w: rect.width, h: rect.height };
    };
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let idleFor = 0;
    const forceFly = new URLSearchParams(window.location.search).get("shot") === "fly";
    const draw = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      const pose = resolveFigurePose({
        onCall,
        phase,
        lineSpeaking,
        asleep,
        wake,
        quip,
        bored: bored.current,
      });
      if (forceFly) {
        bored.current = true;
        boredStarted.current = now - WANDER_MS * 0.5;
      } else if (pose === "idle" && !reduced) idleFor += dt;
      else if (pose !== "bored") idleFor = 0;
      if (!bored.current && idleFor > IDLE_WANDER_AFTER_MS) {
        bored.current = true;
        boredStarted.current = now;
      }
      if (!forceFly && bored.current && now - boredStarted.current > WANDER_MS) {
        bored.current = false;
        idleFor = 0;
      }
      const live: FigurePose = bored.current ? "bored" : pose;
      const target = poseTargets(live);
      const progress = bored.current ? (now - boredStarted.current) / WANDER_MS : 0;
      if (live === "bored") {
        // Hero move stays in place horizontally (x is frozen) and only lifts upward.
        target.tx = 0;
        target.ty = reduced ? 0 : boredLift(progress);
      }
      joints.current = dampJoints(joints.current, target, reduced ? 0 : dt, reduced);
      const motionNow = secondaryMotion(now, live, levelRef.current, reduced);
      const j = joints.current;
      const squash = j.squash + (live === "laugh" ? Math.sin(now / 120) * 0.06 : 0);
      const lift = groundedLift(j.ty, hoverLift(now, reduced, live === "bored"));
      figure.current?.setAttribute("transform", `translate(${j.tx.toFixed(2)} ${lift.toFixed(2)})`);
      // Squash and breath pivot at the feet so every clip keeps the same footY.
      torso.current?.setAttribute(
        "transform",
        `translate(${FOOT_PIVOT.x} ${FOOT_PIVOT.y}) scale(1 ${(squash + motionNow.breath).toFixed(3)}) translate(${-FOOT_PIVOT.x} ${-FOOT_PIVOT.y})`,
      );
      head.current?.setAttribute("transform", `rotate(${(j.head + motionNow.look).toFixed(2)} ${NECK.x} ${NECK.y})`);
      lua.current?.setAttribute("transform", around(LEFT_SHOULDER.x, LEFT_SHOULDER.y, j.lua + j.lla * 0.25 - motionNow.gesture));
      rua.current?.setAttribute(
        "transform",
        around(RIGHT_SHOULDER.x, RIGHT_SHOULDER.y, j.rua + j.rla * 0.25 + motionNow.gesture + motionNow.wave),
      );
      const shown = faceFor(live);
      (Object.keys(faces.current) as FaceName[]).forEach((name) => {
        faces.current[name]?.setAttribute("opacity", name === shown ? "1" : "0");
      });
      const open = 0.35 + Math.abs(Math.sin(now / 140)) * Math.max(0.35, levelRef.current);
      const mouthY = 158 + open * 16;
      mouth.current?.setAttribute("d", `M196 160 Q224 ${mouthY.toFixed(1)} 252 160`);
      zzz.current?.setAttribute("opacity", live === "sleep" ? "1" : "0");
      const flying = live === "bored" && !reduced;
      flames.current?.setAttribute("opacity", flying ? (0.72 + Math.abs(Math.sin(now / 70)) * 0.28).toFixed(2) : "0");
      const pulse = 0.28 + Math.sin(now / 520) * 0.1 + (live === "speak" ? 0.38 + levelRef.current * 0.22 : 0);
      reactor.current?.setAttribute("opacity", reduced ? "0.4" : Math.min(0.95, pulse).toFixed(2));
      visorGlow.current?.setAttribute(
        "opacity",
        reduced ? "0.4" : (0.35 + Math.sin(now / 800) * 0.12 + (live === "speak" ? 0.28 : 0)).toFixed(2),
      );

      // Full-widescreen position. x and facing persist across clip swaps (the ref outlives effects).
      const box = sprite.current;
      if (box) {
        const { w: viewW, h: viewH } = view.current;
        const size = figureSpriteSize(viewW, viewH);
        if (sized.current.w !== size.w || sized.current.h !== size.h) {
          sized.current = size;
          box.style.width = `${size.w}px`;
          box.style.height = `${size.h}px`;
        }
        if (!motion.current) motion.current = initialMotion(viewW, viewH, size.w, size.h, WIDESCREEN);
        const walking = figureWalks({ pose: live, phase, onCall, reduced });
        motion.current = stepMotion(
          { ...motion.current, mode: walking ? "walk" : "settle" },
          now,
          viewW,
          viewH,
          size.w,
          size.h,
          WIDESCREEN,
        );
        const m = motion.current;
        box.style.transform = `translate3d(${m.x.toFixed(2)}px, ${m.y.toFixed(2)}px, 0) scaleX(${m.face})`;
        box.style.visibility = "visible";
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [asleep, levelRef, lineSpeaking, onCall, phase, quip, reduced, wake]);

  const setFace = (name: FaceName) => (node: SVGGElement | null) => {
    faces.current[name] = node;
  };

  return (
    <div
      ref={stage}
      className="popp-stage"
      data-testid="popp-stage"
      style={{
        position: "absolute",
        inset: 0,
        background: "#000",
        overflow: "visible",
        pointerEvents: "none",
      }}
    >
      <div
        ref={sprite}
        className="popp-sprite"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: firstSize.w,
          height: firstSize.h,
          transformOrigin: "50% 50%",
          willChange: "transform",
          visibility: "hidden",
        }}
      >
        <svg
          className="popp-figure"
          viewBox={`0 0 ${FIGURE_VIEW_W} ${FIGURE_VIEW_H}`}
          data-testid="popp-figure"
          aria-hidden
          style={{ display: "block", width: "100%", height: "100%", overflow: "visible" }}
        >
          <defs>
            <radialGradient id="popp-core" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#e9fbff" stopOpacity="0.95" />
              <stop offset="0.45" stopColor="#3ee0ff" stopOpacity="0.55" />
              <stop offset="1" stopColor="#3ee0ff" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="popp-flame" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="#ff9a3c" stopOpacity="0" />
              <stop offset="0.45" stopColor="#ffd27a" />
              <stop offset="1" stopColor="#7ee7ff" />
            </linearGradient>
          </defs>
          <g ref={figure}>
            <g transform={`translate(${OX} ${OY}) scale(${SCALE})`}>
              <g ref={flames} opacity="0">
                <ellipse cx="112" cy="955" rx="28" ry="46" fill="url(#popp-flame)" />
                <ellipse cx="318" cy="962" rx="28" ry="46" fill="url(#popp-flame)" />
                <ellipse cx="112" cy="930" rx="14" ry="22" fill="#fff6d8" />
                <ellipse cx="318" cy="936" rx="14" ry="22" fill="#e7fbff" />
              </g>
              <g ref={torso}>
                <image href={bodyUrl} x="0" y="0" width={SOURCE_W} height={SOURCE_H} />
                <ellipse ref={reactor} cx="214" cy="338" rx="52" ry="46" fill="url(#popp-core)" opacity="0.45" />
                <g ref={lua}>
                  <image href={armLUrl} x="0" y="0" width={SOURCE_W} height={SOURCE_H} />
                </g>
                <g ref={rua}>
                  <image href={armRUrl} x="0" y="0" width={SOURCE_W} height={SOURCE_H} />
                </g>
                <g ref={head}>
                  <image href={headUrl} x="0" y="0" width={SOURCE_W} height={SOURCE_H} />
                  <ellipse ref={visorGlow} cx="224" cy="142" rx="60" ry="52" fill="none" stroke="#7ee7ff" strokeWidth="3" opacity="0.4" />
                  <g ref={setFace("happy")} stroke="#5ef0ff" strokeWidth="8" fill="none" strokeLinecap="round">
                    <path d="M190 128 Q206 108 222 128" />
                    <path d="M230 128 Q246 108 262 128" />
                    <path d="M198 162 Q224 182 250 162" />
                  </g>
                  <g ref={setFace("laugh")} opacity="0" stroke="#5ef0ff" strokeWidth="8" fill="none" strokeLinecap="round">
                    <path d="M188 124 Q206 112 222 130" />
                    <path d="M230 130 Q246 112 264 124" />
                    <path d="M192 158 Q224 196 256 158" strokeWidth="7" />
                    <path d="M200 164 Q224 184 248 164" stroke="#0a1424" strokeWidth="5" />
                  </g>
                  <g ref={setFace("wink")} opacity="0" stroke="#5ef0ff" strokeWidth="8" fill="none" strokeLinecap="round">
                    <path d="M192 126 Q206 120 220 128" />
                    <path d="M230 128 Q246 108 262 128" />
                    <path d="M198 162 Q224 180 250 162" />
                  </g>
                  <g ref={setFace("think")} opacity="0" stroke="#5ef0ff" strokeWidth="7" fill="none" strokeLinecap="round">
                    <path d="M194 118 Q208 108 220 120" />
                    <path d="M232 118 Q246 108 260 120" />
                    <path d="M214 166 H234" />
                  </g>
                  <g ref={setFace("sleep")} opacity="0" stroke="#5ef0ff" strokeWidth="7" fill="none" strokeLinecap="round">
                    <path d="M192 128 H220" />
                    <path d="M232 128 H260" />
                    <path d="M208 166 Q224 174 240 166" />
                  </g>
                  <g ref={setFace("talk")} opacity="0" stroke="#5ef0ff" strokeWidth="8" fill="none" strokeLinecap="round">
                    <path d="M190 128 Q206 108 222 128" />
                    <path d="M230 128 Q246 108 262 128" />
                    <path ref={mouth} d="M196 160 Q224 176 252 160" />
                  </g>
                  <text ref={zzz} x="300" y="78" fill="#e2b34a" fontSize="64" fontWeight="700" opacity="0" fontFamily="Outfit, sans-serif">
                    z z
                  </text>
                </g>
              </g>
            </g>
          </g>
        </svg>
        {children}
      </div>
    </div>
  );
}
