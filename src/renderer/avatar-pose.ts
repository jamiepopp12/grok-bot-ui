import type { Phase } from "../core/types";

export type AvatarPose = "idle" | "listen" | "speak" | "think" | "laugh" | "wander";

/** Listening is a CSS cue on the idle frame: a small tilt, a glowing antenna, and a faint ring. */
export const LISTEN_TILT_DEG = -3;
/** Quiet time before the idle hop. Long enough that it is not constant. */
export const IDLE_WANDER_AFTER_MS = 20000;
export const WANDER_MS = 2800;
export const LAUGH_MS = 2200;
export const CHEER_MS = 1400;

const JOKE = /\b(ha(ha)+|he(he)+|lol|lmao|rofl)\b|\[(laugh|laughs|laughing|chuckle|joke)\]|\b(just kidding|that(?:'s| is) a joke|i(?:'m| am) joking)\b/i;

/** A reply that is clearly a joke. Ordinary answers stay plain. */
export function replyIsJoke(text: string): boolean {
  return JOKE.test(text);
}

export function avatarPose(input: {
  onCall: boolean;
  phase: Phase;
  lineSpeaking: boolean;
  laughing?: boolean;
  wandering?: boolean;
}): AvatarPose {
  if (input.onCall) return "idle";
  if (input.lineSpeaking || input.phase === "speaking") return "speak";
  if (input.phase === "listening" || input.phase === "transcribing") return "listen";
  if (input.phase === "thinking") return "think";
  if (input.laughing) return "laugh";
  if (input.wandering) return "wander";
  return "idle";
}

/** Closed, half-open, open, half-open. Audio end returns to closed. */
export const MOUTH_CYCLE = ["closed", "mid", "open", "mid"] as const;
export type MouthShape = (typeof MOUTH_CYCLE)[number];

export function mouthShape(step: number, pose: AvatarPose, reducedMotion: boolean): MouthShape {
  if (pose !== "speak") return "closed";
  if (reducedMotion) return "open";
  const index = ((step % MOUTH_CYCLE.length) + MOUTH_CYCLE.length) % MOUTH_CYCLE.length;
  return MOUTH_CYCLE[index] ?? "closed";
}

/** Louder speech flaps a little faster. Quiet speech stays near 120 ms. */
export function flapIntervalMs(amplitude: number): number {
  const level = Math.min(1, Math.max(0, amplitude));
  return Math.round(120 - level * 40);
}

/** Concentric rings run only during Popp Bot speech, and they stop when motion is reduced. */
export function wavesActive(pose: AvatarPose, reducedMotion: boolean): boolean {
  return pose === "speak" && !reducedMotion;
}

/**
 * A small original thumbs-up. Wake shows it immediately. A finished plain
 * reply shows it once speaking is over. A live call or speech hides it.
 */
export function showThumbsUp(input: {
  onCall: boolean;
  lineSpeaking: boolean;
  phase: Phase;
  wake: boolean;
  success: boolean;
}): boolean {
  if (input.onCall || input.lineSpeaking || input.phase === "speaking") return false;
  return input.wake || input.success;
}

/** Thinking is drawn as a warm projected frame. Flicker is CSS, and reduced motion leaves the glow still. */
export function projectionActive(pose: AvatarPose): boolean {
  return pose === "think";
}

export function listenCue(pose: AvatarPose, reducedMotion: boolean): { tiltDeg: number; antenna: boolean; ring: boolean; pulse: boolean } {
  if (pose !== "listen") return { tiltDeg: 0, antenna: false, ring: false, pulse: false };
  return { tiltDeg: LISTEN_TILT_DEG, antenna: true, ring: true, pulse: !reducedMotion };
}
