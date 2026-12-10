import table from "../../windows/call-signals.json";

export type CallVerdict = "live" | "connecting" | "idle" | "unknown";

/** One table for Grok Bot 1.10.1. The Windows host reads the same JSON file. */
export const LIVE_SIGNALS = table.live;
export const HANGUP_BUTTONS = table.hangup;
export const RETURN_TO_CALL = table.returnToCall;
export const START_BUTTONS = table.start;

function norm(value: string): string {
  return value.trim().toLowerCase();
}

/** Exact match. Longer phrases also match when the control text contains them. */
export function matchSignal(text: string, list: readonly string[]): string | null {
  const label = norm(text);
  if (!label) return null;
  for (const item of list) {
    const want = norm(item);
    if (!want) continue;
    if (label === want) return item;
    if (want.length >= 12 && label.includes(want)) return item;
  }
  return null;
}

export function isLiveSignal(text: string): boolean {
  return matchSignal(text, LIVE_SIGNALS) !== null;
}

export function isHangupControl(text: string): boolean {
  return matchSignal(text, HANGUP_BUTTONS) !== null;
}

export function isStartControl(text: string): boolean {
  return matchSignal(text, START_BUTTONS) !== null;
}

export function isReturnToCall(text: string): boolean {
  return matchSignal(text, RETURN_TO_CALL) !== null;
}

export function hangupPlan(labels: string[]): "hangup" | "return-then-hangup" | "absent" {
  if (labels.some((label) => isHangupControl(label))) return "hangup";
  if (labels.some((label) => isReturnToCall(label))) return "return-then-hangup";
  return "absent";
}

export function verdictFromSignals(input: { labels: string[]; connecting: boolean; start: boolean }): CallVerdict {
  if (input.labels.some((label) => isLiveSignal(label))) return "live";
  if (input.connecting) return "connecting";
  if (input.start) return "idle";
  return "unknown";
}

export function statusLamp(call: CallVerdict, phase: string, resting: boolean): "idle" | "connecting" | "live" {
  if (resting && phase !== "calling" && phase !== "waking") return "idle";
  if (call === "live" || phase === "calling") return "live";
  if (call === "connecting" || phase === "waking" || phase === "transferring" || phase === "hanging-up") return "connecting";
  return "idle";
}

/** Waking or connecting with no live signal. One retry, then stay idle. */
export function wakeStall(input: { phase: string; pose: string; call: CallVerdict; since: number; now: number; retried: boolean }): { stalled: boolean; retry: boolean } {
  const stuck = input.phase === "waking" || input.pose === "connecting";
  if (!stuck || input.call === "live" || input.since <= 0) return { stalled: false, retry: false };
  if (input.now - input.since < 10_000) return { stalled: false, retry: false };
  return { stalled: true, retry: !input.retried };
}

/** Jamie's microphone has been quiet for the setting. Grok Bot talking does not reset it. */
export function callerQuietDue(lastSpeechAt: number, now: number, seconds: number, phase: string): boolean {
  if (phase !== "calling" || seconds <= 0) return false;
  return now - lastSpeechAt >= seconds * 1000;
}
