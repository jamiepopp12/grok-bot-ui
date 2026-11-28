import { useEffect, useRef } from "react";
import type { Phase } from "../../core/types";
import { IDLE_WANDER_AFTER_MS, WANDER_MS } from "../avatar-pose";
import {
  boredOffset,
  dampJoints,
  poseTargets,
  resolveFigurePose,
  secondaryMotion,
  type FigurePose,
  type Joints,
  type Quip,
} from "../figure-motion";

export function PoppFigure({
  phase,
  onCall = false,
  lineSpeaking = false,
  asleep = false,
  wake = false,
  quip = "none",
  levelRef,
  reduced = false,
}: {
  phase: Phase;
  onCall?: boolean;
  lineSpeaking?: boolean;
  asleep?: boolean;
  wake?: boolean;
  quip?: Quip;
  levelRef: { current: number };
  reduced?: boolean;
}) {
  const figure = useRef<SVGGElement>(null);
  const head = useRef<SVGGElement>(null);
  const torso = useRef<SVGGElement>(null);
  const lua = useRef<SVGGElement>(null);
  const lla = useRef<SVGGElement>(null);
  const rua = useRef<SVGGElement>(null);
  const rla = useRef<SVGGElement>(null);
  const mouth = useRef<SVGPathElement>(null);
  const eyeL = useRef<SVGEllipseElement>(null);
  const eyeR = useRef<SVGEllipseElement>(null);
  const wink = useRef<SVGPathElement>(null);
  const zzz = useRef<SVGTextElement>(null);
  const thumb = useRef<SVGGElement>(null);
  const flames = useRef<SVGGElement>(null);
  const reactor = useRef<SVGCircleElement>(null);
  const visorGlow = useRef<SVGPathElement>(null);
  const joints = useRef<Joints>(poseTargets("idle"));
  const bored = useRef(false);
  const boredStarted = useRef(0);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let idleFor = 0;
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
      if (pose === "idle" && !reduced) idleFor += dt;
      else if (pose !== "bored") idleFor = 0;
      if (!bored.current && idleFor > IDLE_WANDER_AFTER_MS) {
        bored.current = true;
        boredStarted.current = now;
      }
      if (bored.current && now - boredStarted.current > WANDER_MS) {
        bored.current = false;
        idleFor = 0;
      }
      const live: FigurePose = bored.current ? "bored" : pose;
      const target = poseTargets(live);
      const progress = bored.current ? (now - boredStarted.current) / WANDER_MS : 0;
      if (live === "bored") {
        target.tx = reduced ? 0 : boredOffset(progress);
        target.ty = reduced ? 0 : -Math.sin(progress * Math.PI) * 18;
        target.lua = -30;
        target.rua = 30;
      }
      joints.current = dampJoints(joints.current, target, reduced ? 0 : dt, reduced);
      const motion = secondaryMotion(now, live, levelRef.current, reduced);
      const j = joints.current;
      const squash = j.squash + (live === "laugh" ? Math.sin(now / 120) * 0.05 : 0);
      const hover = live === "bored" ? 0 : Math.sin(now / 900) * (reduced ? 0 : 1.2);
      figure.current?.setAttribute("transform", `translate(${j.tx.toFixed(2)} ${(j.ty + hover).toFixed(2)})`);
      torso.current?.setAttribute(
        "transform",
        `translate(120 128) scale(${(1 + (1 - squash) * 0.45).toFixed(3)} ${(squash + motion.breath).toFixed(3)}) translate(-120 -128)`,
      );
      head.current?.setAttribute("transform", `rotate(${(j.head + motion.look).toFixed(2)} 120 78)`);
      lua.current?.setAttribute("transform", `translate(98 112) rotate(${(j.lua - motion.gesture).toFixed(2)})`);
      lla.current?.setAttribute("transform", `translate(0 22) rotate(${j.lla.toFixed(2)})`);
      rua.current?.setAttribute("transform", `translate(142 112) rotate(${(j.rua + motion.gesture + motion.wave).toFixed(2)})`);
      rla.current?.setAttribute("transform", `translate(0 22) rotate(${(j.rla - motion.wave * 0.35).toFixed(2)})`);
      const smile = live === "laugh" || live === "wave" || live === "thumbsup" || live === "salute";
      const open = j.mouth + (live === "speak" ? Math.abs(Math.sin(now / 140)) * Math.max(0.4, levelRef.current) : 0);
      mouth.current?.setAttribute("d", smile || open > 0.35
        ? `M112 90 Q120 ${96 + open * 8} 128 90`
        : "M114 91 H126");
      const lookX = motion.look * 0.12;
      eyeL.current?.setAttribute("cx", (112 + lookX).toFixed(2));
      eyeR.current?.setAttribute("cx", (128 + lookX).toFixed(2));
      wink.current?.setAttribute("opacity", live === "thumbsup" ? "1" : "0");
      zzz.current?.setAttribute("opacity", live === "sleep" ? "1" : "0");
      thumb.current?.setAttribute("opacity", live === "thumbsup" ? "1" : "0");
      flames.current?.setAttribute("opacity", live === "bored" ? (0.65 + Math.abs(Math.sin(now / 70)) * 0.35).toFixed(2) : "0");
      const pulse = 0.35 + Math.sin(now / 520) * 0.12 + (live === "speak" ? 0.35 + levelRef.current * 0.25 : 0);
      reactor.current?.setAttribute("opacity", reduced ? "0.55" : Math.min(1, pulse).toFixed(2));
      visorGlow.current?.setAttribute("opacity", reduced ? "0.45" : (0.35 + Math.sin(now / 800) * 0.1 + (live === "speak" ? 0.25 : 0)).toFixed(2));
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [asleep, levelRef, lineSpeaking, onCall, phase, quip, reduced, wake]);

  return (
    <svg className="popp-figure" viewBox="0 0 240 240" data-testid="popp-figure" aria-hidden>
      <defs>
        <linearGradient id="chrome" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d7e7f6" />
          <stop offset="0.45" stopColor="#6f97c4" />
          <stop offset="1" stopColor="#1d3e68" />
        </linearGradient>
        <linearGradient id="plate" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8eb4dc" />
          <stop offset="0.5" stopColor="#3d6ea8" />
          <stop offset="1" stopColor="#1a3a66" />
        </linearGradient>
        <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe7a3" />
          <stop offset="0.5" stopColor="#e2b34a" />
          <stop offset="1" stopColor="#a87422" />
        </linearGradient>
      </defs>
      <g className="popp-ring">
        <circle cx="120" cy="120" r="108" fill="none" stroke="#16345c" strokeWidth="8" />
        <circle cx="120" cy="120" r="100" fill="#f4efe4" />
        <path d="M36 176h168v22H36z" fill="#16345c" />
        <text x="120" y="192" textAnchor="middle" fill="#f4f7fb" fontFamily="Outfit, sans-serif" fontSize="13" fontWeight="700" letterSpacing="1.4">
          POPP BOT
        </text>
      </g>
      <g ref={figure}>
        <g ref={flames} opacity="0">
          <ellipse cx="104" cy="188" rx="6" ry="10" fill="#ffb347" opacity="0.9" />
          <ellipse cx="136" cy="188" rx="6" ry="10" fill="#7ee7ff" opacity="0.8" />
        </g>
        <g>
          <path d="M104 150 l-8 18 6 8 10-16z" fill="url(#plate)" stroke="#10243f" strokeWidth="1.4" />
          <circle cx="102" cy="166" r="4" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          <path d="M136 150 l8 18 -6 8 -10-16z" fill="url(#plate)" stroke="#10243f" strokeWidth="1.4" />
          <circle cx="138" cy="166" r="4" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          <path d="M98 176 h12 v8 h-14z" fill="#f7fbff" stroke="#10243f" strokeWidth="1.2" />
          <path d="M130 176 h12 v8 h-14z" fill="#f7fbff" stroke="#10243f" strokeWidth="1.2" />
        </g>
        <g ref={lua}>
          <rect x="-7" y="0" width="14" height="20" rx="6" fill="url(#plate)" stroke="#10243f" strokeWidth="1.3" />
          <circle cx="0" cy="0" r="5" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          <g ref={lla}>
            <rect x="-6" y="0" width="12" height="16" rx="5" fill="#f4f8fc" stroke="#10243f" strokeWidth="1.2" />
            <circle cx="0" cy="0" r="4" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          </g>
        </g>
        <g ref={rua}>
          <rect x="-7" y="0" width="14" height="20" rx="6" fill="url(#plate)" stroke="#10243f" strokeWidth="1.3" />
          <circle cx="0" cy="0" r="5" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          <g ref={rla}>
            <rect x="-6" y="0" width="12" height="16" rx="5" fill="#f4f8fc" stroke="#10243f" strokeWidth="1.2" />
            <circle cx="0" cy="0" r="4" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
            <g ref={thumb}>
              <rect x="2" y="-2" width="5" height="12" rx="2.5" fill="#f7fbff" stroke="#10243f" strokeWidth="1" />
            </g>
          </g>
        </g>
        <g ref={torso}>
          <path d="M100 108 h40 v36 a10 10 0 0 1-10 10 h-20 a10 10 0 0 1-10-10z" fill="url(#chrome)" stroke="#10243f" strokeWidth="1.6" />
          <path d="M108 116 h24" stroke="#d7e7f6" strokeWidth="1.2" opacity="0.8" />
          <path d="M104 128 h32" stroke="#10243f" strokeWidth="1" opacity="0.35" />
          <circle ref={reactor} cx="120" cy="126" r="11" fill="#7ee7ff" opacity="0.5" />
          <path d="M114 118 h12 l-6 14z" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          <text x="120" y="128" textAnchor="middle" fill="#10243f" fontSize="8" fontWeight="700">P</text>
        </g>
        <g ref={head}>
          <rect x="100" y="58" width="40" height="40" rx="16" fill="#f7fbff" stroke="#10243f" strokeWidth="1.6" />
          <circle cx="102" cy="78" r="6" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          <circle cx="138" cy="78" r="6" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          <rect x="117" y="46" width="6" height="14" rx="3" fill="#d7e2ee" stroke="#10243f" strokeWidth="1" />
          <circle cx="120" cy="44" r="4.5" fill="url(#gold)" stroke="#10243f" strokeWidth="1" />
          <path d="M106 70 h28 a12 12 0 0 1 0 20 h-28 a12 12 0 0 1 0-20z" fill="#0e1c30" />
          <path ref={visorGlow} d="M108 72 h24" stroke="#7ee7ff" strokeWidth="1.6" opacity="0.5" />
          <ellipse ref={eyeL} cx="112" cy="80" rx="3.4" ry="4" fill="#3ee0ff" />
          <ellipse ref={eyeR} cx="128" cy="80" rx="3.4" ry="4" fill="#3ee0ff" />
          <path ref={wink} d="M108 80 q4 -5 9 0" fill="none" stroke="#3ee0ff" strokeWidth="1.6" opacity="0" />
          <path ref={mouth} d="M114 91 H126" fill="none" stroke="#7ee7ff" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      </g>
      <text ref={zzz} x="162" y="62" fill="#e2b34a" fontSize="14" fontWeight="700" opacity="0">
        z z
      </text>
    </svg>
  );
}
