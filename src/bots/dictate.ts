import { phraseAt, speechWords } from "../core/fuzzy";
import { BOTS, type DeskBot } from "./map";

export interface DictateHit {
  bot: DeskBot;
  body: string;
}

export interface OutboundMessage {
  botId: string;
  botName: string;
  chatUrl: string;
  text: string;
}

export const CANCEL_MS = 3000;

/** "message Homer: turn on the lamp" or "tell Homer the door is open". The colon is stripped by speech cleanup. */
export function parseDictate(transcript: string, bots: DeskBot[] = BOTS): DictateHit | null {
  const words = speechWords(transcript);
  if (words.length < 3) return null;
  const head = words[0];
  if (head !== "message" && head !== "tell") return null;
  const rest = words.slice(1);
  let best: { bot: DeskBot; length: number; score: number } | null = null;
  for (const bot of bots) {
    for (const name of [bot.wakePhrase, bot.name, ...bot.aliases]) {
      const hit = phraseAt(rest, name);
      if (!hit) continue;
      if (!best || hit.length > best.length || (hit.length === best.length && hit.score > best.score)) {
        best = { bot, length: hit.length, score: hit.score };
      }
    }
  }
  if (!best) return null;
  const body = rest.slice(best.length).join(" ").trim();
  if (!body) return null;
  return { bot: best.bot, body };
}

/** A live call queues the line. Delivery waits until the call is down so the chat is not disturbed. */
export function queueOrSend(
  callActive: boolean,
  item: OutboundMessage,
  queued: OutboundMessage[],
): { queued: OutboundMessage[]; send: OutboundMessage | null } {
  if (callActive) return { queued: [...queued, item], send: null };
  return { queued, send: item };
}

export function cancelStillOpen(startedAt: number, now: number, ms = CANCEL_MS): boolean {
  return now >= startedAt && now < startedAt + ms;
}

/** Spoken "Sending to…" is local SAPI and only when no Grok Bot call is up. */
export function maySpeakConfirmation(callActive: boolean, enabled: boolean): boolean {
  return enabled && !callActive;
}

/**
 * Reading the newest Grok Bot message back through UI Automation is not reliable.
 * Electron windows often expose no text unless the app was started with a flag we cannot set.
 * Reply speech stays off.
 */
export function speakRepliesEnabled(): false {
  return false;
}
