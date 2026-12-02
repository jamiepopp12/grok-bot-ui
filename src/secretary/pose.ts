import type { Phase } from "../core/types";

export type OverlayPose = "idle" | "connecting" | "listening" | "talking";

/** Map a secretary pose onto the existing Popp Bot figure. onCall stays false so the figure keeps moving. */
export function figurePhase(pose: OverlayPose): { phase: Phase; lineSpeaking: boolean } {
  if (pose === "talking") return { phase: "speaking", lineSpeaking: true };
  if (pose === "listening") return { phase: "listening", lineSpeaking: false };
  if (pose === "connecting") return { phase: "thinking", lineSpeaking: false };
  return { phase: "idle", lineSpeaking: false };
}
