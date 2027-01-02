/**
 * fix32 G: a call may only be dropped by an explicit end command from Jamie.
 * Pure helpers, no UI or bridge access.
 */

import { isStandaloneHangup } from "../bots/phrases";

function norm(value: string): string {
  return value
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Whole-line explicit end commands (after normalize). */
const END_LINES = new Set([
  "hang up",
  "hang up now",
  "hang up please",
  "please hang up",
  "end call",
  "end the call",
  "end call now",
  "end the call now",
  "end the call please",
  "please end the call",
  "please end call",
  "end this call",
  "end this call now",
  "end this call please",
  "goodbye end call",
  "goodbye end the call",
  "goodbye hang up",
  "bye end call",
  "bye end the call",
  "bye hang up",
]);

/** Conditional, instructional or reported wording is never a command. */
const NOT_A_COMMAND =
  /\b(?:and|then|if|when|once|before|after|unless|until|to|can|could|should|would|will|you can|you could|you should|you may|you need to|you have to|have to|need to|want to|going to|gonna|let me|call back|calls back|back)\b/;

/** Fillers allowed before an end command: "let's", "ok", "alright", "that's all (good)", "so", "just". */
const LEAD_FILLER = /^(?:(?:lets|let us|ok|okay|alright|all right|thats all good|thats all|all good|so|just|well|please)\s+)+/;

/** Jamie may address the bot first: "okay", "hey", "Popp Bot" ("Popp Bot hang up", "okay hang up"). */
const ADDRESS_LEAD = /^(?:(?:okay|ok|alright|all right|hey|hello|hi)\s+)*(?:(?:popp|pop)\s+bot\s+|popbot\s+|poppbot\s+)?/;

/**
 * True only for a short, bare, explicit end-call command.
 * "hang up and call back", "you can hang up", "if you hang up" are all false.
 * Leading fillers are fine: "let's end this call", "ok hang up", "that's all good, so end the call".
 */
export function isExplicitEndCommand(text: string, extra: string[] = []): boolean {
  const line = norm(text);
  if (!line) return false;
  // fix31 standalone phrases ("bye", "goodbye", "that's all", ...) when they are the WHOLE utterance.
  // A whole-line match can never be a conditional or instructional sentence, so it runs before NOT_A_COMMAND.
  if (isStandaloneHangup(text, extra)) return true;
  if (NOT_A_COMMAND.test(line)) return false;
  const bare = line.replace(ADDRESS_LEAD, "");
  return END_LINES.has(bare) || END_LINES.has(bare.replace(LEAD_FILLER, ""));
}

/** Lines that look like a hang-up mention but must never act (used for logging). */
export function mentionsHangup(text: string): boolean {
  return /\b(?:hang up|hangup|end the call|end call)\b/.test(norm(text));
}

/**
 * Decide whether a heard line may drop the call.
 * botSpeech: the line came from the echo gate or matches recent bot speech.
 */
export function mayHangUp(text: string, botSpeech: boolean, extra: string[] = []): boolean {
  if (botSpeech) return false;
  return isExplicitEndCommand(text, extra);
}

/** Rolling memory of recent bot speech, for echo matching. */
export function createBotSpeechMemory(windowMs = 15_000, max = 12) {
  const items: { text: string; at: number }[] = [];
  return {
    add(text: string, now: number): void {
      const t = norm(text);
      if (!t) return;
      items.push({ text: t, at: now });
      while (items.length > max) items.shift();
    },
    /** True when the heard text equals, contains, or is contained by recent bot speech. */
    matches(text: string, now: number): boolean {
      const h = norm(text);
      if (!h) return false;
      return items.some((i) => now - i.at <= windowMs && (i.text.includes(h) || h.includes(i.text)));
    },
  };
}
