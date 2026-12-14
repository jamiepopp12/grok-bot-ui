import { phraseAt, similarity, speechWords } from "../core/fuzzy";
import type { WakeSensitivity } from "../core/types";
import { POPP_BOT_ID } from "./handoff";
import { wantsPoppBack } from "./popp-wake";
import { BOTS, botForTranscript, type DeskBot } from "./map";
import { DEFAULT_HANGUP_PHRASES, DEFAULT_TRANSFER_PHRASES, isStandaloneHangup } from "./phrases";
import { summonTarget } from "./switcher";

export type Heard =
  | { type: "wake"; bot: DeskBot }
  | { type: "return-to-popp" }
  | { type: "back" }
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
  return isStandaloneHangup(transcript, phrases);
}

export function findTransfer(transcript: string, prefixes: string[]): DeskBot | null {
  const words = speechWords(transcript);
  let i = 0;
  const leads = new Set(["hello", "hey", "hi", "hiya", "ok", "okay"]);
  while (leads.has(words[i] ?? "")) i += 1;
  const start = words.slice(i);
  let best: { bot: DeskBot; length: number; score: number } | null = null;
  for (const prefix of prefixes) {
    const hit = phraseAt(start, prefix);
    if (!hit) continue;
    const rest = skipLeadFiller(start.slice(hit.length));
    for (const bot of BOTS) {
      for (const name of [bot.name, bot.wakePhrase, ...bot.aliases]) {
        const nameHit = phraseAt(rest, name);
        if (!nameHit) continue;
        if (!best || nameHit.length > best.length || (nameHit.length === best.length && nameHit.score > best.score)) {
          best = { bot, length: nameHit.length, score: nameHit.score };
        }
      }
    }
    if (!best) {
      const fuzzy = fuzzyBot(rest);
      if (fuzzy) best = { bot: fuzzy, length: 1, score: 0.8 };
    }
  }
  return best?.bot ?? null;
}

function compactName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Persona names survive a slurred word, for example "homr" for Homer. */
function fuzzyBot(words: string[]): DeskBot | null {
  const spoken = compactName(words.slice(0, 2).join(" "));
  if (spoken.length < 3) return null;
  let best: DeskBot | null = null;
  let score = 0;
  for (const bot of BOTS) {
    for (const name of [bot.name, bot.wakePhrase, ...bot.aliases]) {
      const folded = compactName(name);
      if (folded.length < 3) continue;
      const next = similarity(spoken, folded);
      if (next > score) {
        score = next;
        best = bot;
      }
    }
  }
  return score >= 0.72 ? best : null;
}

function skipLeadFiller(words: string[]): string[] {
  if (words[0] === "the" || words[0] === "a") return words.slice(1);
  return words;
}

export interface CallChange {
  kind: "switch" | "end" | "return" | "return-to-popp" | "none";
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
  const live = currentId !== null && currentId !== POPP_BOT_ID;
  if (live) {
    if (isStandaloneHangup(transcript, phrases.hangup)) {
      return {
        ...none,
        kind: "return-to-popp",
        hangup: true,
        botId: POPP_BOT_ID,
        botName: "Popp Bot",
        pill: "With Popp Bot",
      };
    }
    return none;
  }
  const heard = hearDesk(transcript, sensitivity, phrases);
  if (heard.type === "return-to-popp") {
    if (!live) return none;
    return {
      ...none,
      kind: "return-to-popp",
      hangup: true,
      botId: POPP_BOT_ID,
      botName: "Popp Bot",
      pill: "With Popp Bot",
    };
  }
  if (live && wantsPoppBack(transcript)) {
    return {
      ...none,
      kind: "return-to-popp",
      hangup: true,
      botId: POPP_BOT_ID,
      botName: "Popp Bot",
      pill: "With Popp Bot",
    };
  }
  if (live) {
    const strong = findTransfer(transcript, STRONG_TRANSFER);
    if (!strong || strong.id === POPP_BOT_ID) return none;
    const link = summonTarget(strong.chatUrl);
    if (!link.ok) return none;
    return {
      kind: "switch",
      hangup: true,
      pressCall: true,
      url: link.url,
      botId: strong.id,
      botName: strong.name,
      pill: `On call with ${strong.name}`,
      minimizeOverlay: false,
      hideOverlay: false,
      moveOrResize: false,
    };
  }
  if (heard.type === "back") {
    return {
      ...none,
      kind: "return",
      hangup: currentId !== null && currentId !== POPP_BOT_ID,
      botId: POPP_BOT_ID,
      botName: "Popp Bot",
      pill: "Idle — say a name",
    };
  }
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
  if (isHangupLine(transcript, phrases.hangup)) return { type: "return-to-popp" };
  const transferred = findTransfer(transcript, phrases.transfer);
  const bot = transferred ?? botForTranscript(transcript, { wakeSensitivity: sensitivity });
  if (!bot) return { type: "none" };
  if (bot.id === POPP_BOT_ID) return { type: "back" };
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

export const STRONG_TRANSFER = ["transfer to", "transfer me to", "switch to", "put me through to"];

/** A partial like "good" must not count as "goodbye" on the fast path. */
export function isPartialHangup(transcript: string, phrases: string[] = DEFAULT_HANGUP_PHRASES): boolean {
  const words = speechWords(transcript);
  if (!words.length || isHangupLine(transcript, phrases)) return false;
  return phrases.some((phrase) => {
    const targets = speechWords(phrase);
    if (words.length === 1 && targets.length === 1) {
      const target = targets[0] ?? "";
      const heard = words[0] ?? "";
      return target.startsWith(heard) && heard !== target && heard.length >= 3;
    }
    if (!targets.length || words.length >= targets.length) return false;
    return targets.slice(0, words.length).every((target, index) => target === words[index] || target.startsWith(words[index] ?? ""));
  });
}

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
  options?: { onCall?: boolean },
): FastPathPlan {
  const none: FastPathPlan = { action: "none", hangup: false, botId: "" };
  if (options?.onCall) {
    if (isStandaloneHangup(transcript, phrases.hangup)) return { action: "commit", hangup: true, botId: POPP_BOT_ID };
    return none;
  }
  if (isPartialHangup(transcript, phrases.hangup)) return none;
  const heard = hearDesk(transcript, sensitivity, phrases);
  if (heard.type === "return-to-popp") {
    if (!options?.onCall) return none;
    return { action: "commit", hangup: true, botId: POPP_BOT_ID };
  }
  if (options?.onCall && wantsPoppBack(transcript)) {
    return { action: "commit", hangup: true, botId: POPP_BOT_ID };
  }
  if (options?.onCall) {
    const strong = findTransfer(transcript, STRONG_TRANSFER);
    if (strong && strong.id !== POPP_BOT_ID) return { action: "commit", hangup: true, botId: strong.id };
    for (const prefix of STRONG_TRANSFER) {
      if (prefixRelation(speechWords(transcript), prefix) === "partial") return { action: "arm", hangup: false, botId: "" };
    }
    return none;
  }
  if (heard.type === "back") return { action: "commit", hangup: true, botId: POPP_BOT_ID };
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
