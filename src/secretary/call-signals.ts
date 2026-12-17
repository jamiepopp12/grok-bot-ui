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

export function exactListed(text: string, list: readonly string[]): boolean {
  const label = norm(text);
  if (!label) return false;
  return list.some((item) => norm(item) === label);
}

/** "Return to the voice chat" or that phrase plus the bot name. A sentence that only mentions it does not count. */
export function isReturnPrefix(text: string): boolean {
  const label = norm(text);
  return label === "return to the voice chat" || label.startsWith("return to the voice chat ");
}

export interface UiaControl {
  controlType: string;
  name: string;
  inTranscript?: boolean;
}

function controlKind(controlType: string): "button" | "hyperlink" | "other" {
  const type = controlType.trim().toLowerCase();
  if (type === "button" || type.endsWith(".button")) return "button";
  if (type === "hyperlink" || type.endsWith(".hyperlink")) return "hyperlink";
  return "other";
}

/**
 * A live call control is a Button, or a Hyperlink whose name is the return-to-call prefix.
 * Text inside the Conversation transcript is never a control, even when it quotes one.
 */
export function acceptedCallControl(input: UiaControl): "hangup" | "return" | "start" | "live" | null {
  if (input.inTranscript) return null;
  const kind = controlKind(input.controlType);
  if (kind === "other") return null;
  if (kind === "button" && exactListed(input.name, HANGUP_BUTTONS)) return "hangup";
  if (isReturnPrefix(input.name)) return "return";
  if (kind === "button" && exactListed(input.name, START_BUTTONS)) return "start";
  if (kind === "button" && exactListed(input.name, LIVE_SIGNALS)) return "live";
  return null;
}

/** Snapshot fields from real controls. A live phrase in the transcript does not fill hangupName. */
export function snapshotFromControls(controls: UiaControl[]): {
  call: CallVerdict;
  startName: string;
  hangupName: string;
  signals: string[];
} {
  let startName = "";
  let hangupName = "";
  const signals: string[] = [];
  for (const control of controls) {
    const hit = acceptedCallControl(control);
    if (!hit) continue;
    if (hit === "start") {
      if (!startName) startName = control.name;
      continue;
    }
    if ((hit === "hangup" || hit === "return") && !hangupName) hangupName = control.name;
    if (!signals.includes(control.name)) signals.push(control.name);
  }
  let call: CallVerdict = "unknown";
  if (hangupName || signals.length > 0) call = "live";
  else if (startName) call = "idle";
  return { call, startName, hangupName, signals };
}

export function isLiveSignal(text: string): boolean {
  return matchSignal(text, LIVE_SIGNALS) !== null;
}

export function isHangupControl(text: string): boolean {
  return exactListed(text, HANGUP_BUTTONS);
}

export function isStartControl(text: string): boolean {
  return exactListed(text, START_BUTTONS);
}

export function isReturnToCall(text: string): boolean {
  return isReturnPrefix(text);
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

export type DeskPresenceId = "sleeping" | "idle" | "connecting" | "live" | "transferring" | "heard";

export interface DeskPresence {
  id: DeskPresenceId;
  label: string;
}

/** Exactly one status. Live is only the detected call, not the desk phase by itself. */
export function deskPresence(input: {
  phase: string;
  call: CallVerdict;
  resting: boolean;
  botName: string;
  heard: string | null;
  connectingForSec: number;
}): DeskPresence {
  if (input.heard) return { id: "heard", label: `Heard: ${input.heard}` };
  if (input.phase === "transferring") return { id: "transferring", label: `Transferring to ${input.botName || "bot"}` };
  const asleep = input.resting && input.phase !== "calling" && input.phase !== "waking" && input.phase !== "transferring";
  if (asleep) return { id: "sleeping", label: "Zzz" };
  if (input.call === "live") return { id: "live", label: "Live" };
  const connecting = input.phase === "waking" || input.phase === "hanging-up" || input.phase === "calling" || input.call === "connecting";
  if (connecting) return { id: "connecting", label: `Connecting ${Math.max(0, input.connectingForSec)}s` };
  return { id: "idle", label: "Idle" };
}

export function statusLamp(call: CallVerdict, phase: string, resting: boolean): "idle" | "connecting" | "live" {
  const presence = deskPresence({ phase, call, resting, botName: "", heard: null, connectingForSec: 0 });
  if (presence.id === "live") return "live";
  if (presence.id === "connecting" || presence.id === "transferring") return "connecting";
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
  const watching = input.phase === "waking" || input.phase === "calling";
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
