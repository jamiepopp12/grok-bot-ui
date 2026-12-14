import { isHangupControl, isStartControl, verdictFromSignals } from "./call-signals";

/** The composer shows this only while it is empty. "Send message" must never be clicked. */
export function isStartVoiceChat(name: string): boolean {
  return isStartControl(name);
}

export function isSendMessage(name: string): boolean {
  return name.trim().toLowerCase() === "send message";
}

export function isHangupButton(name: string): boolean {
  return isHangupControl(name);
}

export type CallVisual = "live" | "connecting" | "idle" | "unknown";

/** A live signal from any Grok Bot window wins. A progress bar alone is still connecting. */
export function interpretCall(input: { startName: string; hangupName: string; connecting: boolean; signals?: string[] }): CallVisual {
  return verdictFromSignals({
    labels: [input.hangupName, input.startName, ...(input.signals ?? [])],
    connecting: input.connecting,
    start: isStartVoiceChat(input.startName),
  });
}
