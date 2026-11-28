import type { Phase } from "../core/types";

export type MicViz = "off" | "muted" | "live" | "jamie" | "capturing" | "wake" | "passive" | "asleep" | "keeping";

export function micViz(input: {
  micReady: boolean;
  muted: boolean;
  onCall: boolean;
  phase: Phase;
  level: number;
  wakeFlash: boolean;
  asleep?: boolean;
  keepListening?: boolean;
}): MicViz {
  if (!input.micReady) return "off";
  if (input.muted) return "muted";
  if (input.onCall) return "passive";
  if (input.wakeFlash) return "wake";
  if (input.asleep) return "asleep";
  if (input.phase === "listening" || input.phase === "transcribing") return "capturing";
  if (input.level >= 0.12) return "jamie";
  if (input.keepListening) return "keeping";
  return "live";
}

export function micLabel(state: MicViz, callName = ""): string {
  if (state === "off") return "Mic off";
  if (state === "muted") return "Mic muted";
  if (state === "passive") return callName ? `Passive, call with ${callName}` : "Passive, call active";
  if (state === "asleep") return "Waiting for Popp bot";
  if (state === "keeping") return "Keep listening";
  if (state === "wake") return "Wake word";
  if (state === "capturing") return "Popp bot listening";
  if (state === "jamie") return "Jamie speaking";
  return "Mic live";
}
