import { useEffect, useRef, useState } from "react";
import type { Phase } from "../../core/types";
import { POPP_BOT_ID } from "../../bots/handoff";
import { IDLE_WANDER_AFTER_MS, WANDER_MS, avatarPose, flapIntervalMs, listenCue, mouthShape, projectionActive, showThumbsUp, wavesActive } from "../avatar-pose";
import idleFrame from "../../../assets/characters/popp-bot/idle.png";
import mouthMid from "../../../assets/characters/popp-bot/mouth-mid.png";
import mouthOpenFrame from "../../../assets/characters/popp-bot/mouth-open.png";

export function AvatarStage({
  name,
  src,
  botId,
  phase,
  onCall = false,
  lineSpeaking = false,
  laughing = false,
  wake = false,
  success = false,
  levelRef,
  accent,
  hangupIn = null,
  showName = true,
}: {
  name: string;
  src: string;
  botId: string;
  phase: Phase;
  onCall?: boolean;
  lineSpeaking?: boolean;
  laughing?: boolean;
  wake?: boolean;
  success?: boolean;
  levelRef: { current: number };
  accent: string;
  hangupIn?: number | null;
  showName?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const midMouth = useRef<HTMLImageElement>(null);
  const openMouth = useRef<HTMLImageElement>(null);
  const popp = botId === POPP_BOT_ID;
  const [wandering, setWandering] = useState(false);
  const pose = popp ? avatarPose({ onCall, phase, lineSpeaking, laughing, wandering }) : "idle";

  useEffect(() => {
    if (!popp) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || onCall) {
      setWandering(false);
      return;
    }
    let hop = 0;
    let back = 0;
    const arm = () => {
      window.clearTimeout(hop);
      hop = window.setTimeout(() => {
        const current = avatarPose({ onCall, phase, lineSpeaking, laughing, wandering: false });
        if (current !== "idle") {
          arm();
          return;
        }
        setWandering(true);
        back = window.setTimeout(() => {
          setWandering(false);
          arm();
        }, WANDER_MS);
      }, IDLE_WANDER_AFTER_MS);
    };
    arm();
    return () => {
      window.clearTimeout(hop);
      window.clearTimeout(back);
    };
  }, [popp, onCall, phase, lineSpeaking, laughing]);

  useEffect(() => {
    const node = frame.current;
    if (!node || !popp) return;
    let raf = 0;
    let step = 0;
    let elapsed = 0;
    let last = performance.now();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const onHide = () => document.documentElement.classList.toggle("is-hidden", document.hidden);
    onHide();
    document.addEventListener("visibilitychange", onHide);
    const draw = (now: number) => {
      const level = levelRef.current;
      const current = avatarPose({ onCall, phase, lineSpeaking, laughing, wandering });
      const hidden = document.hidden;
      const dt = now - last;
      last = now;
      if (!hidden && current === "speak" && !reduced) {
        elapsed += dt;
        if (elapsed >= flapIntervalMs(level)) {
          elapsed = 0;
          step = (step + 1) % 4;
        }
      } else if (current !== "speak") {
        step = 0;
        elapsed = 0;
      }
      const holdOpen = new URLSearchParams(window.location.search).get("shot") === "talking";
      const shape = holdOpen && current === "speak" ? "open" : mouthShape(step, current, reduced || hidden);
      node.dataset.pose = current;
      node.dataset.mouth = shape;
      node.style.setProperty("--amp", level.toFixed(3));
      if (midMouth.current) midMouth.current.style.opacity = shape === "mid" ? "1" : "0";
      if (openMouth.current) openMouth.current.style.opacity = shape === "open" ? "1" : "0";
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [levelRef, onCall, phase, lineSpeaking, laughing, wandering, popp]);

  if (!popp) {
    return (
      <div className="flex flex-col items-center" data-testid="avatar-stage" data-pose="idle">
        <div className={`avatar-frame avatar-${phase}`} style={{ ["--accent" as string]: accent }}>
          <img src={src} alt="" className="avatar-face" />
          {hangupIn ? (
            <div className="hangup-ring" data-testid="hangup-ring" aria-hidden>
              <span>{hangupIn}</span>
            </div>
          ) : null}
        </div>
        {showName ? <p className="mt-4 text-center text-sm tracking-[0.28em] text-white/70 uppercase">{name}</p> : null}
      </div>
    );
  }

  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cue = listenCue(pose, reduced);
  const waves = wavesActive(pose, reduced);
  const cheer = showThumbsUp({ onCall, lineSpeaking, phase, wake, success });
  const projected = projectionActive(pose);

  return (
    <div className="flex flex-col items-center" data-testid="avatar-stage" data-pose={pose}>
      <div
        ref={frame}
        className={`avatar-frame popp-avatar pose-${pose}${reduced ? " reduced-motion" : ""}`}
        data-pose={pose}
        style={{ ["--accent" as string]: accent, ["--tilt" as string]: `${cue.tiltDeg}deg` }}
      >
        {waves ? (
          <>
            <span className="sound-wave wave-1" />
            <span className="sound-wave wave-2" />
            <span className="sound-wave wave-3" />
          </>
        ) : null}
        <div className="popp-tilt">
          <img src={idleFrame} alt="" className="avatar-face" />
          <img ref={midMouth} src={mouthMid} alt="" className="avatar-mouth" data-mouth="mid" />
          <img ref={openMouth} src={mouthOpenFrame} alt="" className="avatar-mouth" data-mouth="open" style={{ opacity: pose === "speak" ? "1" : "0" }} />
          <span className={`antenna-glow${cue.antenna || pose === "think" ? " on" : ""}`} />
        </div>
        {projected ? (
          <span className="projector" aria-hidden>
            <span className="projector-glow" />
            <span className="projector-scan" />
          </span>
        ) : null}
        <span className={`listen-ring${cue.ring ? " on" : ""}`} />
        {cheer ? (
          <span className="thumbs-up" data-testid="thumbs-up" aria-hidden>
            <span className="thumb-up" />
            <span className="thumb-palm" />
          </span>
        ) : null}
        {pose === "wander" ? <span className="home-ring" aria-hidden /> : null}
        {hangupIn ? (
          <div className="hangup-ring" data-testid="hangup-ring" aria-hidden>
            <span>{hangupIn}</span>
          </div>
        ) : null}
      </div>
      {showName ? <p className="mt-4 text-center text-sm tracking-[0.28em] text-white/70 uppercase">{name}</p> : null}
    </div>
  );
}
