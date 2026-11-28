export type StatusTone = "green" | "red" | "wake";

/** Green while the wake word is armed. Red when the room is muted or the mic is down. Wake flashes brighter. */
export function deskStatus(input: { micReady: boolean; muted: boolean; wakeFlash: boolean }): { tone: StatusTone; label: string } {
  if (input.muted || !input.micReady) return { tone: "red", label: input.muted ? "Muted" : "Offline" };
  if (input.wakeFlash) return { tone: "wake", label: "Online" };
  return { tone: "green", label: "Online" };
}
