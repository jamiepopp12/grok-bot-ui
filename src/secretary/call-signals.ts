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

export const UNKNOWN_IS_LIVE_MS = 1500;

/**
 * After Start voice chat disappears, a waking or calling poll that still reads unknown
 * is the call. Grok Bot 1.10.1 often hides the hang-up control for a moment.
 */
export function promoteUnknownCall(input: {
  phase: string;
  call: CallVerdict;
  startPresent: boolean;
  unknownSince: number;
  now: number;
}): CallVerdict {
  const watching = input.phase === "waking" || input.phase === "calling" || input.phase === "transferring";
  if (!watching || input.call !== "unknown" || input.startPresent || input.unknownSince <= 0) return input.call;
  if (input.now - input.unknownSince < UNKNOWN_IS_LIVE_MS) return input.call;
  return "live";
}

export type StallRetry = "wait" | "assume-live" | "press-start";

/**
 * Re-poll is the poll that reaches 10s. Unknown or live means the call is up, so do not click Start.
 * Press Start only when that button is actually on screen. Never give up to idle.
 */
export function stallRetry(input: {
  phase: string;
  pose: string;
  call: CallVerdict;
  startPresent: boolean;
  since: number;
  now: number;
  retried: boolean;
}): StallRetry {
  const stall = wakeStall(input);
  if (!stall.stalled) return "wait";
  if (input.call === "live" || input.call === "unknown" || !input.startPresent) return "assume-live";
  if (!input.retried) return "press-start";
  return "assume-live";
}

/** A missing Start button is not proof the call failed. */
export function keepCallAfterMiss(error: string, phase: string): boolean {
  return error === "start-not-available" && (phase === "waking" || phase === "calling" || phase === "transferring");
}

export function shouldHoldCommand(phase: string): boolean {
  return phase === "waking" || phase === "transferring";
}

/** Waking or connecting with no live signal. One retry, then assume the call is up. */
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
