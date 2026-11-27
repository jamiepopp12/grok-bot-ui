import { normalizeSpeech, similarity } from "../core/fuzzy";
import type { WakeSensitivity } from "../core/types";
import { botForTranscript, type DeskBot } from "./map";
import { summonTarget } from "./switcher";

const END_FILLERS = new Set(["uh", "um", "er", "ah"]);
const NOT_END = new Set(["shop", "step", "stopper", "send", "sent", "tend", "went", "star", "stay", "store", "and", "hand", "spend"]);

export type Heard =
  | { type: "wake"; bot: DeskBot }
  | { type: "end" }
  | { type: "none" };

/** Standalone "end" or "stop", plus a tight fuzzy miss. Extra words do not count. */
export function isEndCommand(transcript: string): boolean {
  const words = normalizeSpeech(transcript)
    .split(" ")
    .filter((word) => word && !END_FILLERS.has(word));
  if (words.length !== 1) return false;
  const word = words[0]!;
  if (NOT_END.has(word)) return false;
  return fuzzyShort(word, "end") || fuzzyShort(word, "stop");
}

function fuzzyShort(word: string, target: string): boolean {
  if (word === target) return true;
  if (word[0] !== target[0]) return false;
  if (Math.abs(word.length - target.length) > 1) return false;
  return similarity(word, target) >= 0.8;
}

export function hearDesk(transcript: string, sensitivity: WakeSensitivity = "loose"): Heard {
  if (isEndCommand(transcript)) return { type: "end" };
  const bot = botForTranscript(transcript, { wakeSensitivity: sensitivity });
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

export function hangupCountdown(lastVoiceAt: number, now: number, timeoutSec: number, botSpeaking: boolean): number | null {
  if (botSpeaking) return null;
  const left = silenceRemainingMs(lastVoiceAt, now, timeoutSec);
  if (left <= 0 || left > 5000) return null;
  return Math.ceil(left / 1000);
}
