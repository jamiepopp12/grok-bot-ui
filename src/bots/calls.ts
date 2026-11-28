import { phraseAt, speechWords, utteranceEqualsPhrase } from "../core/fuzzy";
import type { WakeSensitivity } from "../core/types";
import { BOTS, botForTranscript, type DeskBot } from "./map";
import { DEFAULT_HANGUP_PHRASES, DEFAULT_TRANSFER_PHRASES } from "./phrases";
import { summonTarget } from "./switcher";

export type Heard =
  | { type: "wake"; bot: DeskBot }
  | { type: "end" }
  | { type: "none" };

export interface PhraseLists {
  transfer: string[];
  hangup: string[];
}

export function defaultPhraseLists(): PhraseLists {
  return { transfer: [...DEFAULT_TRANSFER_PHRASES], hangup: [...DEFAULT_HANGUP_PHRASES] };
}

/** The whole utterance is a hang-up phrase. Bare "stop" or "end" does not count. */
export function isHangupLine(transcript: string, phrases: string[] = DEFAULT_HANGUP_PHRASES): boolean {
  return phrases.some((phrase) => utteranceEqualsPhrase(transcript, phrase));
}

function findTransfer(transcript: string, prefixes: string[]): DeskBot | null {
  const words = speechWords(transcript);
  let best: { bot: DeskBot; length: number; score: number } | null = null;
  for (let i = 0; i < words.length; i++) {
    for (const prefix of prefixes) {
      const hit = phraseAt(words.slice(i), prefix);
      if (!hit) continue;
      const rest = words.slice(i + hit.length);
      for (const bot of BOTS) {
        for (const name of [bot.wakePhrase, ...bot.aliases]) {
          const nameHit = phraseAt(rest, name);
          if (!nameHit) continue;
          if (!best || nameHit.length > best.length || (nameHit.length === best.length && nameHit.score > best.score)) {
            best = { bot, length: nameHit.length, score: nameHit.score };
          }
        }
      }
    }
  }
  return best?.bot ?? null;
}

export interface CallChange {
  kind: "switch" | "end" | "none";
  hangup: boolean;
  pressCall: boolean;
  url: string;
  botId: string;
  botName: string;
  pill: string;
  /** Split-screen calls never touch window geometry or visibility. */
  minimizeOverlay: false;
  hideOverlay: false;
  moveOrResize: false;
}

/** What a transcript does while a call is up. Does not touch windows. */
export function planCallChange(
  currentId: string | null,
  transcript: string,
  sensitivity: WakeSensitivity = "normal",
  phrases: PhraseLists = defaultPhraseLists(),
): CallChange {
  const none: CallChange = {
    kind: "none",
    hangup: false,
    pressCall: false,
    url: "",
    botId: currentId ?? "",
    botName: "",
    pill: "",
    minimizeOverlay: false,
    hideOverlay: false,
    moveOrResize: false,
  };
  const heard = hearDesk(transcript, sensitivity, phrases);
  if (heard.type === "end") {
    return {
      ...none,
      kind: "end",
      hangup: true,
      pill: "Idle — say a name",
    };
  }
  if (heard.type !== "wake") return none;
  return {
    kind: "switch",
    hangup: currentId !== null,
    pressCall: true,
    url: heard.bot.chatUrl,
    botId: heard.bot.id,
    botName: heard.bot.name,
    pill: `On call with ${heard.bot.name}`,
    minimizeOverlay: false,
    hideOverlay: false,
    moveOrResize: false,
  };
}

export function planPick(currentId: string | null, bot: DeskBot): CallChange {
  const link = summonTarget(bot.chatUrl);
  return {
    kind: "switch",
    hangup: currentId !== null,
    pressCall: true,
    url: link.ok ? link.url : bot.chatUrl,
    botId: bot.id,
    botName: bot.name,
    pill: `On call with ${bot.name}`,
    minimizeOverlay: false,
    hideOverlay: false,
    moveOrResize: false,
  };
}

export function hearDesk(
  transcript: string,
  sensitivity: WakeSensitivity = "loose",
  phrases: PhraseLists = defaultPhraseLists(),
): Heard {
  if (isHangupLine(transcript, phrases.hangup)) return { type: "end" };
  const transferred = findTransfer(transcript, phrases.transfer);
  const bot = transferred ?? botForTranscript(transcript, { wakeSensitivity: sensitivity });
  if (!bot) return { type: "none" };
  const link = summonTarget(bot.chatUrl);
  if (!link.ok) return { type: "none" };
  return { type: "wake", bot: { ...bot, chatUrl: link.url } };
}

/** Grok Bot does not publish whether its voice call is talking. Callers pass false until that exists. */
export function botSpeechDetectable(): false {
  return false;
}

export function silenceRemainingMs(lastVoiceAt: number, now: number, timeoutSec: number): number {
  return timeoutSec * 1000 - (now - lastVoiceAt);
}

export function shouldHangUp(lastVoiceAt: number, now: number, timeoutSec: number, botSpeaking: boolean): boolean {
  if (botSpeaking) return false;
  return silenceRemainingMs(lastVoiceAt, now, timeoutSec) <= 0;
}

/** Ignore the room for this long after we start or end a call, so a greeting is not a new wake. */
export const CALL_GUARD_MS = 2500;

export function inCallGuard(startedAt: number, now: number, guard = CALL_GUARD_MS): boolean {
  return startedAt > 0 && now - startedAt < guard;
}

const STRONG_TRANSFER = ["transfer to", "transfer me to", "switch to", "put me through to"];

export interface FastPathPlan {
  action: "commit" | "arm" | "none";
  hangup: boolean;
  botId: string;
}

function prefixRelation(words: string[], phrase: string): "none" | "partial" | "full" {
  const targets = speechWords(phrase);
  if (!words.length || !targets.length) return "none";
  if (words.length < targets.length) {
    return phraseAt(words, targets.slice(0, words.length).join(" ")) ? "partial" : "none";
  }
  return phraseAt(words, phrase) ? "full" : "none";
}

/**
 * Decide from a partial transcript. A finished transfer or wake hangs up now.
 * A prefix that is still being spoken only arms mute. There is no Grok Bot
 * transfer API, so the desk hangs up and opens the next chat itself.
 */
export function fastPathFor(
  transcript: string,
  sensitivity: WakeSensitivity = "loose",
  phrases: PhraseLists = defaultPhraseLists(),
): FastPathPlan {
  const none: FastPathPlan = { action: "none", hangup: false, botId: "" };
  const heard = hearDesk(transcript, sensitivity, phrases);
  if (heard.type === "end") return { action: "commit", hangup: true, botId: "" };
  if (heard.type === "wake") return { action: "commit", hangup: true, botId: heard.bot.id };
  const words = speechWords(transcript);
  if (!words.length) return none;
  for (const prefix of STRONG_TRANSFER) {
    if (prefixRelation(words, prefix) === "full") return { action: "commit", hangup: true, botId: "" };
  }
  for (const prefix of phrases.transfer) {
    if (prefixRelation(words, prefix) === "partial") return { action: "arm", hangup: false, botId: "" };
  }
  if (words.length === 1) {
    for (const bot of BOTS) {
      const parts = speechWords(bot.wakePhrase);
      if (parts.length >= 2 && phraseAt(words, parts[0] ?? "")) return { action: "arm", hangup: false, botId: "" };
    }
  }
  return none;
}

export function hangupCountdown(lastVoiceAt: number, now: number, timeoutSec: number, botSpeaking: boolean): number | null {
  if (botSpeaking) return null;
  const left = silenceRemainingMs(lastVoiceAt, now, timeoutSec);
  if (left <= 0 || left > 5000) return null;
  return Math.ceil(left / 1000);
}
