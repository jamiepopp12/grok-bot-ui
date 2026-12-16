import type { SecretaryAction } from "./machine";

export interface TransferRace {
  uiAt: number;
  hangupAt: number | null;
  grokAt: number | null;
}

/** The window state changes at this instant. Grok Bot has not been touched yet. */
export function markTransferUi(now: number): TransferRace {
  return { uiAt: now, hangupAt: null, grokAt: null };
}

export function markTransferStep(race: TransferRace, step: string, at: number): TransferRace {
  if (step === "hang-up" && race.hangupAt == null) return { ...race, hangupAt: at };
  if ((step === "start-voice-chat" || step === "focus") && race.grokAt == null) return { ...race, grokAt: at };
  return race;
}

/** Popp Bot's own UI and hang-up are recorded before any Grok Bot launch step. */
export function poppActsBeforeGrok(race: TransferRace): boolean {
  if (race.hangupAt == null) return false;
  if (race.uiAt > race.hangupAt) return false;
  if (race.grokAt != null && race.hangupAt > race.grokAt) return false;
  return true;
}

/** Hang-up is its own batch so it is sent before sidebar selection or a new call. */
export function splitTransferDrive(actions: SecretaryAction[]): { first: SecretaryAction[]; later: SecretaryAction[] } {
  if (!actions.some((action) => action.type === "hang-up")) return { first: [], later: actions };
  return {
    first: actions.filter((action) => action.type === "hang-up"),
    later: actions.filter((action) => action.type !== "hang-up"),
  };
}

/** Transfer, hang-up, and the following call still leave the microphone armed. */
export function listeningStaysActive(phase: string): boolean {
  return phase === "idle" || phase === "waking" || phase === "calling" || phase === "transferring" || phase === "hanging-up";
}

/**
 * A partial that arrives during a transfer is still heard.
 * Only a live call is allowed to start a new hang-up.
 */
export function partialDuringTransfer(phase: string): "classify" | "keep" | "drop" {
  if (phase === "calling") return "classify";
  if (phase === "waking" || phase === "transferring" || phase === "hanging-up") return "keep";
  return "drop";
}

/** A partial heard while the call is still coming up is transcribed and held. It is not dropped. */
export function partialShouldTranscribe(policy: "classify" | "keep" | "drop", fastFired: boolean): boolean {
  if (policy === "drop") return false;
  if (policy === "classify" && fastFired) return false;
  return true;
}
