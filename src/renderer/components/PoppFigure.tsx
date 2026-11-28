import { useEffect, useRef } from "react";
import type { Phase } from "../../core/types";
import {
  IDLE_WANDER_AFTER_MS,
  WANDER_MS,
} from "../avatar-pose";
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
  const mouth = useRef<SVGEllipseElement>(null);
  const eyeL = useRef<SVGEllipseElement>(null);
  const eyeR = useRef<SVGEllipseElement>(null);
  const lids = useRef<SVGGElement>(null);
  const zzz = useRef<SVGTextElement>(null);
  const thumb = useRef<SVGRectElement>(null);
  const joints = useRef<Joints>(poseTargets("idle"));
  const bored = useRef(false);
  const boredStarted = useRef(0);
  const poseRef = useRef<FigurePose>("idle");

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
      const live = bored.current ? "bored" : pose;
      poseRef.current = live;
      const target = poseTargets(live);
      if (live === "bored") {
        const progress = (now - boredStarted.current) / WANDER_MS;
        target.tx = reduced ? 0 : boredOffset(progress);
        target.lua = -20;
        target.rua = 20;
      }
      joints.current = dampJoints(joints.current, target, reduced ? 0 : dt, reduced);
      const motion = secondaryMotion(now, live, levelRef.current, reduced);
      const j = joints.current;
      const squash = j.squash + (live === "laugh" ? Math.sin(now / 120) * 0.04 : 0);
      figure.current?.setAttribute("transform", `translate(${j.tx} ${j.ty})`);
      torso.current?.setAttribute(
        "transform",
        `translate(120 150) scale(${1 + (1 - squash) * 0.6} ${squash + motion.breath}) translate(-120 -150)`,
      );
      head.current?.setAttribute("transform", `rotate(${(j.head + motion.look).toFixed(2)} 120 96)`);
      lua.current?.setAttribute("transform", `translate(96 118) rotate(${(j.lua - motion.gesture).toFixed(2)})`);
      lla.current?.setAttribute("transform", `translate(0 26) rotate(${j.lla.toFixed(2)})`);
      rua.current?.setAttribute("transform", `translate(144 118) rotate(${(j.rua + motion.gesture + motion.wave).toFixed(2)})`);
      rla.current?.setAttribute("transform", `translate(0 26) rotate(${(j.rla - motion.wave * 0.35).toFixed(2)})`);
      const mouthH = 3 + j.mouth * 10 + (live === "speak" ? Math.abs(Math.sin(now / 140)) * 4 * Math.max(0.35, levelRef.current) : 0);
      mouth.current?.setAttribute("ry", mouthH.toFixed(2));
      const lookX = motion.look * 0.15;
      eyeL.current?.setAttribute("cx", String(110 + lookX));
      eyeR.current?.setAttribute("cx", String(130 + lookX));
      lids.current?.setAttribute("opacity", j.eyes > 0.4 ? "1" : "0");
      zzz.current?.setAttribute("opacity", live === "sleep" ? "1" : "0");
      thumb.current?.setAttribute("opacity", live === "thumbsup" ? "1" : "0");
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [asleep, levelRef, lineSpeaking, onCall, phase, quip, reduced, wake]);

  return (
    <svg className="popp-figure" viewBox="0 0 240 240" data-testid="popp-figure" aria-hidden>
      <g className="popp-ring">
        <circle cx="120" cy="120" r="108" fill="none" stroke="#12315c" strokeWidth="10" />
        <circle cx="120" cy="120" r="100" fill="#f6f1e4" />
        <path d="M28 168h184v28H28z" fill="#12315c" />
        <text x="120" y="188" textAnchor="middle" fill="#f4f7fb" fontFamily="Outfit, sans-serif" fontSize="16" fontWeight="700" letterSpacing="1.5">
          POPP BOT
        </text>
      </g>
      <g ref={figure}>
        <g ref={lua}>
          <rect x="-8" y="0" width="16" height="28" rx="8" fill="#1c4e86" />
          <g ref={lla}>
            <rect x="-7" y="0" width="14" height="24" rx="7" fill="#f3d7a4" />
          </g>
        </g>
        <g ref={rua}>
          <rect x="-8" y="0" width="16" height="28" rx="8" fill="#1c4e86" />
          <g ref={rla}>
            <rect x="-7" y="0" width="14" height="24" rx="7" fill="#f3d7a4" />
            <rect ref={thumb} x="2" y="-6" width="6" height="14" rx="3" fill="#f8e6c2" opacity="0" />
          </g>
        </g>
        <g ref={torso}>
          <rect x="96" y="118" width="48" height="52" rx="16" fill="#163e78" />
          <path d="M112 132h16l-8 16z" fill="#f4c95d" />
          <text x="120" y="146" textAnchor="middle" fill="#12315c" fontSize="9" fontWeight="700">P</text>
        </g>
        <g ref={head}>
          <rect x="96" y="62" width="48" height="46" rx="18" fill="#1a4c8c" />
          <rect x="102" y="72" width="36" height="24" rx="10" fill="#10243f" />
          <ellipse ref={eyeL} cx="110" cy="82" rx="3.2" ry="3.6" fill="#f4f7fb" />
          <ellipse ref={eyeR} cx="130" cy="82" rx="3.2" ry="3.6" fill="#f4f7fb" />
          <g ref={lids}>
            <rect x="104" y="76" width="14" height="10" rx="3" fill="#10243f" />
            <rect x="122" y="76" width="14" height="10" rx="3" fill="#10243f" />
          </g>
          <ellipse ref={mouth} cx="120" cy="90" rx="6" ry="3" fill="#f4c95d" />
          <rect x="117" y="48" width="6" height="16" rx="3" fill="#f4c95d" />
          <circle cx="120" cy="46" r="4" fill="#fff1c4" />
        </g>
      </g>
      <text ref={zzz} x="168" y="70" fill="#f4c95d" fontSize="18" fontWeight="700" opacity="0">
        z z z
      </text>
    </svg>
  );
}
