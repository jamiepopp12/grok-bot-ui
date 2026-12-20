import { acceptedCallControl } from "./call-signals";

/** The composer shows this only while it is empty. "Send message" must never be clicked. */
export function isStartVoiceChat(name: string): boolean {
  return acceptedCallControl({ controlType: "Button", name }) === "start";
}

export function isSendMessage(name: string): boolean {
  return name.trim().toLowerCase() === "send message";
}

export function isHangupButton(name: string): boolean {
  return acceptedCallControl({ controlType: "Button", name }) === "hangup";
}

export type CallVisual = "live" | "connecting" | "idle" | "unknown";

/** Live only when the Hang up button is present. Mute, Return, and a missing Start button are not a live call. */
export function interpretCall(input: { startName: string; hangupName: string; connecting: boolean; signals?: string[] }): CallVisual {
  if (isHangupButton(input.hangupName)) return "live";
  if (input.connecting) return "connecting";
  if (isStartVoiceChat(input.startName)) return "idle";
  return "unknown";
}
