import type { Phase } from "../core/types";

export type AvatarPose = "idle" | "listen" | "speak";

/** Listening is a CSS cue on the idle frame: a small tilt, a glowing antenna, and a faint ring. */
export const LISTEN_TILT_DEG = -3;

export function avatarPose(input: { onCall: boolean; phase: Phase; lineSpeaking: boolean }): AvatarPose {
  if (input.onCall) return "idle";
  if (input.lineSpeaking || input.phase === "speaking") return "speak";
  if (input.phase === "listening" || input.phase === "transcribing") return "listen";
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

export function listenCue(pose: AvatarPose, reducedMotion: boolean): { tiltDeg: number; antenna: boolean; ring: boolean; pulse: boolean } {
  if (pose !== "listen") return { tiltDeg: 0, antenna: false, ring: false, pulse: false };
  return { tiltDeg: LISTEN_TILT_DEG, antenna: true, ring: true, pulse: !reducedMotion };
}
