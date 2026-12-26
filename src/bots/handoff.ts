import { speechWords } from "../core/fuzzy";
import { isSilenceHallucination, scorePoppWake, type WakeTune } from "./popp-wake";

/** The desk's own assistant. It has no Grok Bot agent link. */
export const POPP_BOT_ID = "popp-bot";

export const TRANSFER_ANNOUNCEMENT = (name: string) => `Hang on, transferring you to ${name}.`;
export const ON_CALL_SWITCH_LINE = (name: string) => `Transferring you to ${name} now.`;
export const HANDBACK_LINE = "Transferring you back to Popp Bot now, thanks.";
export const WELCOME_BACK_LINE = "You're back with Popp Bot.";

/**
 * Opening instruction for a bot, used for BOTH call start (wake) and transfers.
 * Pure text: it contains the bot's own name and nothing else, never any conversation
 * content (Jamie's context-only rule, fix32 part D).
 * The bot must open with exactly one sentence of 8 words or fewer ("Hey, I'm <Bot name>.
 * What do you need?") and never recap or explain (fix32 part D2).
 */
export function greetingInstruction(botName: string): string {
  const name = String(botName ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const who = name || "your bot name";
  return `[Silent instruction, do not read aloud.] Open with exactly one sentence of 8 words or fewer: "Hey, I'm ${who}. What do you need?" No recap, no summary, no "filled me in", no explanation.`;
}

/** Alias kept for part D callers and tests. Same text as greetingInstruction. */
export const transferGreetingInstruction = greetingInstruction;

export type HandoffStep =
  | { type: "speak-on-call"; text: string }
  | { type: "hangup" }
  | { type: "speak-local"; text: string }
  | { type: "start-call"; botId: string };

/**
 * Spoken order for a transfer. Popp Bot speaks only while no Grok Bot call is up.
 * A line played into a live call is speak-on-call, and it always comes before hangup.
 */
export function handoffSteps(
  action: "transfer" | "return",
  input: { onCall: boolean; targetName: string; targetId: string },
): HandoffStep[] {
  if (action === "return") {
    return [
      { type: "speak-on-call", text: HANDBACK_LINE },
      { type: "hangup" },
      { type: "speak-local", text: WELCOME_BACK_LINE },
    ];
  }
  const local = { type: "speak-local" as const, text: TRANSFER_ANNOUNCEMENT(input.targetName) };
  const start = { type: "start-call" as const, botId: input.targetId };
  if (!input.onCall) return [local, start];
  return [
    { type: "speak-on-call", text: ON_CALL_SWITCH_LINE(input.targetName) },
    { type: "hangup" },
    local,
    start,
  ];
}

const CHATTER = new Set([
  "will",
  "well",
  "hello",
  "okay",
  "ok",
  "hi",
  "hey",
  "thanks",
  "thank",
  "yeah",
  "yes",
  "you",
]);

/**
 * Popp Bot's name, including the way Whisper mangles it ("pop flop", "pop on").
 * A greeting can sit in front. Bare "Popp" is not enough. "Hey Homer" is not handled here.
 */
export function poppAddress(transcript: string, tune?: WakeTune): { matched: boolean; remainder: string; score: number } {
  if (isSilenceHallucination(transcript)) return { matched: false, remainder: "", score: 0 };
  const scored = scorePoppWake(transcript, undefined, tune);
  if (!scored.matched) {
    const words = speechWords(transcript);
    const grok = words.findIndex((word, index) => word === "grok" && words[index + 1] === "bot");
    if (grok >= 0 && grok < 5) {
      const end = words[grok + 2] === "bot" ? grok + 3 : grok + 2;
      return { matched: true, remainder: words.slice(end).join(" "), score: 1 };
    }
    return { matched: false, remainder: "", score: scored.score };
  }
  return scored;
}

/** While asleep, only an address to Popp Bot counts. A bare name wakes; a remainder is the question. */
export function asleepWake(transcript: string): "ignore" | "wake" | "talk" {
  const address = poppAddress(transcript);
  if (!address.matched) return "ignore";
  return address.remainder ? "talk" : "wake";
}

/** A normal question for the local assistant. Greetings that false-triggered Willie are not questions. */
export function shouldAskPopp(transcript: string): boolean {
  const words = speechWords(transcript).filter((word) => !["uh", "um", "er", "ah"].includes(word));
  if (!words.length) return false;
  return !words.every((word) => CHATTER.has(word));
}
