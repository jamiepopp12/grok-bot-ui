import table from "../../windows/call-signals.json";

export type GrokCallStatus = "idle" | "muted" | "live";
export type GrokMuteState = "on" | "off" | "unknown";

export interface GrokUiState {
  hangup: boolean;
  mute: GrokMuteState;
  start: boolean;
  returnToCall: boolean;
  endChatModal: boolean;
  treeReady: boolean;
  seq: number;
  hangupName?: string | null;
  startName?: string | null;
  muteName?: string | null;
  modalNames?: string[];
  titles?: string[];
  labels?: string[];
}

/** Tables shared with the Windows host (same JSON file). */
export const HANGUP_BUTTONS: readonly string[] = table.hangup;
export const START_BUTTONS: readonly string[] = table.start;
/** The Mute button is named "Mute" while the mic is open and "Unmute" while it is muted. */
export const MUTE_BUTTONS: readonly string[] = table.mute;
/** End chat modal button names (same JSON file). "End and chat" is also Grok Bot's hang-up label when no Cancel is beside it. */
export const END_AND_CHAT_NAME: string = table.modal.endAndChat;
export const CANCEL_NAME: string = table.modal.cancel;

const RETURN_PREFIX = "return to the voice chat";
/** Name the Mute button takes once muted (ToggleState.On). Reported as mute = "on". */
const UNMUTE_LABEL = "unmute";

export function deriveCallStatus(s: GrokUiState): GrokCallStatus {
  if (!s.treeReady) return "idle";
  // fix36: the End chat modal hides the Hang up button, but the call is still live behind it.
  if (s.endChatModal === true) return s.mute === "on" ? "muted" : "live";
  if (!s.hangup) return "idle";
  return s.mute === "on" ? "muted" : "live";
}

/**
 * fix38b: the End chat modal keeps a call live only when the call was already live/muted before the modal appeared.
 * A modal that shows up while Popp is idle (for example during a transfer, after the old call was hung up) is not a live call.
 * `prev` is the status shown before this read.
 */
export function modalKeepsLive(prev: GrokCallStatus, s: GrokUiState): boolean {
  return s.treeReady && s.endChatModal === true && !s.hangup && prev !== "idle";
}

function norm(value: string): string {
  return value.trim().toLowerCase();
}

function exactListed(text: string, list: readonly string[]): boolean {
  const label = norm(text);
  if (!label) return false;
  return list.some((item) => norm(item) === label);
}

/** "Return to the voice chat", or that phrase followed by a space and more text. */
function isReturnPrefix(text: string): boolean {
  const label = norm(text);
  return label === RETURN_PREFIX || label.startsWith(`${RETURN_PREFIX} `);
}

export interface UiaControl {
  controlType: string;
  name: string;
  /** Inside the "Conversation transcript" Group. Never a control. */
  inTranscript?: boolean;
  /** Inside the end-chat modal. Collected as a modal name, not a call control. */
  inModal?: boolean;
}

function controlKind(controlType: string): "button" | "hyperlink" | "other" {
  const type = controlType.trim().toLowerCase();
  if (type === "button" || type.endsWith(".button")) return "button";
  if (type === "hyperlink" || type.endsWith(".hyperlink")) return "hyperlink";
  return "other";
}

export type AcceptedControl = "hangup" | "return" | "start" | "mute" | "unmute";

/**
 * Buttons only, matched by exact name. A Hyperlink is accepted only as return-to-call.
 * Return-to-call also matches "Return to the voice chat <bot name>".
 * Anything inside the transcript is ignored, even when it quotes a control.
 * Mute button: "Mute" -> "mute" (mic open), "Unmute" -> "unmute" (muted). Both come from the shared table.
 */
export function acceptedCallControl(input: UiaControl): AcceptedControl | null {
  if (input.inTranscript) return null;
  const kind = controlKind(input.controlType);
  if (kind === "other") return null;
  if (isReturnPrefix(input.name)) return "return";
  if (kind !== "button") return null;
  if (exactListed(input.name, HANGUP_BUTTONS)) return "hangup";
  if (exactListed(input.name, START_BUTTONS)) return "start";
  if (exactListed(input.name, MUTE_BUTTONS)) {
    return norm(input.name) === UNMUTE_LABEL ? "unmute" : "mute";
  }
  return null;
}

/** Build the UI state from real controls only. */
export function snapshotFromControls(controls: UiaControl[], seq = 0): GrokUiState {
  let hangupName: string | null = null;
  let startName: string | null = null;
  let muteName: string | null = null;
  let mute: GrokMuteState = "unknown";
  let returnToCall = false;
  let endAndChatName: string | null = null;
  let cancelName: string | null = null;
  const modalNames: string[] = [];

  for (const control of controls) {
    if (control.inTranscript) continue;
    const name = control.name.trim();
    if (control.inModal) {
      if (name && controlKind(control.controlType) === "button") modalNames.push(name);
      continue;
    }
    if (controlKind(control.controlType) === "button" && exactListed(name, [CANCEL_NAME])) cancelName ??= name;
    switch (acceptedCallControl(control)) {
      case "hangup":
        if (exactListed(name, [END_AND_CHAT_NAME])) endAndChatName ??= name;
        else hangupName ??= name;
        break;
      case "start":
        startName ??= name;
        break;
      case "return":
        returnToCall = true;
        break;
      case "mute":
        if (muteName === null) {
          muteName = name;
          mute = "off";
        }
        break;
      case "unmute":
        if (muteName === null) {
          muteName = name;
          mute = "on";
        }
        break;
      default:
        break;
    }
  }

  // fix33 C2: "End and chat" is the hang-up control only when no Cancel button is present. With Cancel it is the End chat modal.
  if (endAndChatName !== null) {
    if (hangupName === null && cancelName === null) hangupName = endAndChatName;
    else modalNames.push(endAndChatName, ...(cancelName === null ? [] : [cancelName]));
  }

  const hangup = hangupName !== null;
  return {
    hangup,
    mute: hangup ? mute : "unknown",
    start: startName !== null,
    returnToCall,
    endChatModal: modalNames.length > 0,
    treeReady: controls.length > 0,
    seq,
    hangupName,
    startName,
    muteName: hangup ? muteName : null,
    modalNames,
  };
}
