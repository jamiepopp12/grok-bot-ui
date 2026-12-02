const HANGUP_NAMES = new Set(["hang up", "end call", "end voice chat"]);

/** The composer shows this only while it is empty. "Send message" must never be clicked. */
export function isStartVoiceChat(name: string): boolean {
  return name.trim().toLowerCase() === "start voice chat";
}

export function isSendMessage(name: string): boolean {
  return name.trim().toLowerCase() === "send message";
}

export function isHangupButton(name: string): boolean {
  return HANGUP_NAMES.has(name.trim().toLowerCase());
}

export type CallVisual = "live" | "connecting" | "idle" | "unknown";

/** Hang up means a call is up. The Connecting progress bar is gone once audio starts. */
export function interpretCall(input: { startName: string; hangupName: string; connecting: boolean }): CallVisual {
  if (isHangupButton(input.hangupName) && input.connecting) return "connecting";
  if (isHangupButton(input.hangupName)) return "live";
  if (isStartVoiceChat(input.startName)) return "idle";
  return "unknown";
}
