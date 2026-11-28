import { phraseAt, speechWords } from "../core/fuzzy";

/** The desk's own assistant. It has no Grok Bot agent link. */
export const POPP_BOT_ID = "popp-bot";

export const TRANSFER_ANNOUNCEMENT = (name: string) => `Hang on, transferring you to ${name}.`;
export const ON_CALL_SWITCH_LINE = (name: string) => `Transferring you to ${name} now.`;
export const HANDBACK_LINE = "Transferring you back to Popp Bot now, thanks.";
export const WELCOME_BACK_LINE = "You're back with Popp Bot.";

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

const POPP_ADDRESSES = ["grok bot bot", "popp bot", "pop bot", "poppbot", "popbot", "grok bot"];
const POPP_GREETING = new Set(["hey", "hi", "yo", "ok", "okay"]);

/**
 * Popp Bot's own name, with one optional greeting in front:
 * Hey, Hi, Yo, OK, or Okay. "Hey Homer" is not handled here.
 *
 * Bare "Popp" is intentionally not a wake word. It is one short token, and
 * the fuzzy matcher will also accept "pop" and similar one-edit words, which
 * fires on ordinary speech. "Popp Bot" (and the short forms above) is the
 * shortest phrase that stays specific.
 */
export function poppAddress(transcript: string): { matched: boolean; remainder: string } {
  let words = speechWords(transcript);
  if (!words.length) return { matched: false, remainder: "" };
  if (POPP_GREETING.has(words[0] ?? "")) words = words.slice(1);
  if (!words.length) return { matched: false, remainder: "" };
  for (const name of POPP_ADDRESSES) {
    const hit = phraseAt(words, name);
    if (!hit) continue;
    return { matched: true, remainder: words.slice(hit.length).join(" ") };
  }
  return { matched: false, remainder: "" };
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
