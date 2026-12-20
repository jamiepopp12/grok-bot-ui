import { useEffect, useRef } from "react";
import type { Phase } from "../../core/types";
import { POPP_BOT_ID } from "../../bots/handoff";
import { avatarPose, flapIntervalMs, listenCue, mouthShape, projectionActive, wavesActive } from "../avatar-pose";
import { PoppFigure } from "./PoppFigure";
import type { Quip } from "../figure-motion";

/**
 * Which bot the stage shows.
 * - Idle always shows Popp Bot.
 * - `confirmedBotId === undefined` (caller not updated yet): fall back to `botId`.
 * - `confirmedBotId === null`: no confirmed call, so Popp Bot.
 * - Otherwise: the bot Jamie is actually talking to. During a transfer this stays the
 *   old confirmed bot, so the stage never shows the target early.
 */
export function resolveStageBot(input: { botId: string; confirmedBotId?: string | null; phase: string }): string {
  if (input.phase === "idle") return POPP_BOT_ID;
  if (input.confirmedBotId === undefined) return input.botId;
  return input.confirmedBotId || POPP_BOT_ID;
}

export function AvatarStage({
  name,
  src,
  botId,
  confirmedBotId,
  confirmedName,
  confirmedSrc,
  phase,
  onCall = false,
  lineSpeaking = false,
  laughing = false,
  wake = false,
  success = false,
  asleep = false,
  quip = "none" as Quip,
  levelRef,
  accent,
  hangupIn = null,
  showName = true,
}: {
  name: string;
  src: string;
  botId: string;
  /** The bot Jamie is really connected to. Null or Idle means Popp Bot. */
  confirmedBotId?: string | null;
  /** Name and portrait of the confirmed bot when it differs from botId. */
  confirmedName?: string;
  confirmedSrc?: string;
  phase: Phase;
  onCall?: boolean;
  lineSpeaking?: boolean;
  laughing?: boolean;
  wake?: boolean;
  success?: boolean;
  asleep?: boolean;
  quip?: Quip;
  levelRef: { current: number };
  accent: string;
  hangupIn?: number | null;
  showName?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const midMouth = useRef<HTMLImageElement>(null);
  const openMouth = useRef<HTMLImageElement>(null);
  const shownId = resolveStageBot({ botId, confirmedBotId, phase });
  const popp = shownId === POPP_BOT_ID;
  const pose = popp ? avatarPose({ onCall, phase, lineSpeaking, laughing }) : "idle";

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
      const current = avatarPose({ onCall, phase, lineSpeaking, laughing });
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
  }, [levelRef, onCall, phase, lineSpeaking, laughing, popp]);

  if (!popp) {
    const matchesProps = shownId === botId;
    const portraitName = matchesProps ? name : (confirmedName ?? "");
    const portraitSrc = matchesProps ? src : (confirmedSrc ?? "");
    return (
      <div
        className="flex flex-col items-center justify-center"
        data-testid="avatar-stage"
        data-pose="idle"
        data-bot={shownId}
        style={{ position: "relative", width: "100%", height: "100%", background: "#000" }}
      >
        <div className={`avatar-frame avatar-${phase}`} style={{ ["--accent" as string]: accent }}>
          {portraitSrc ? <img src={portraitSrc} alt="" className="avatar-face" /> : null}
          {hangupIn ? (
            <div className="hangup-ring" data-testid="hangup-ring" aria-hidden>
              <span>{hangupIn}</span>
            </div>
          ) : null}
        </div>
        {showName && portraitName ? (
          <p className="mt-4 text-center text-sm tracking-[0.28em] text-white/70 uppercase">{portraitName}</p>
        ) : null}
      </div>
    );
  }

  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cue = listenCue(pose, reduced);
  const waves = wavesActive(pose, reduced);
  const projected = projectionActive(pose);
  const poppName = matchesPoppName(name, botId);

  return (
    <div
      ref={frame}
      className={`popp-avatar pose-${pose}${reduced ? " reduced-motion" : ""}`}
      data-testid="avatar-stage"
      data-pose={pose}
      data-bot={POPP_BOT_ID}
      style={{
        ["--accent" as string]: accent,
        ["--tilt" as string]: `${cue.tiltDeg}deg`,
        // Full widescreen, pure black, nothing clips the feet (no box, border, or overflow crop).
        position: "relative",
        width: "100%",
        height: "100%",
        background: "#000",
        border: "none",
        borderRadius: 0,
        boxShadow: "none",
        padding: 0,
        overflow: "visible",
      }}
    >
      <PoppFigure
        phase={phase}
        onCall={onCall}
        lineSpeaking={lineSpeaking}
        asleep={asleep}
        wake={wake}
        quip={quip === "none" && success ? "thumb" : quip}
        levelRef={levelRef}
        reduced={reduced}
      >
        {waves ? (
          <>
            <span className="sound-wave wave-1" />
            <span className="sound-wave wave-2" />
            <span className="sound-wave wave-3" />
          </>
        ) : null}
        {projected ? (
          <span className="projector" aria-hidden>
            <span className="projector-glow" />
            <span className="projector-scan" />
          </span>
        ) : null}
        <span className={`listen-ring${cue.ring ? " on" : ""}`} />
        {pose === "wander" ? <span className="home-ring" aria-hidden /> : null}
        {hangupIn ? (
          <div className="hangup-ring" data-testid="hangup-ring" aria-hidden>
            <span>{hangupIn}</span>
          </div>
        ) : null}
      </PoppFigure>
      {showName ? (
        <p
          className="text-center text-sm tracking-[0.28em] text-white/70 uppercase"
          style={{ position: "absolute", top: 12, left: 0, right: 0, margin: 0, pointerEvents: "none" }}
        >
          {poppName}
        </p>
      ) : null}
    </div>
  );
}

/** Label for the Popp Bot stage: use the passed name only when it belongs to Popp Bot. */
function matchesPoppName(name: string, botId: string): string {
  return botId === POPP_BOT_ID && name ? name : "Popp Bot";
}
