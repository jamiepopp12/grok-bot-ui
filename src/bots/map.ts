import raw from "../../bots/wake-map.json";
import { matchWake } from "../core/fuzzy";
import type { Settings } from "../core/types";

export interface BotVoice {
  xaiVoiceId: string;
  xaiSpeed: number;
  useSpeechTags: boolean;
  offlinePitch: number;
  offlineRate: number;
  offlineVoiceHints: string[];
}

export interface DeskBot {
  id: string;
  name: string;
  wakePhrase: string;
  wakeThreshold: number;
  chatUrl: string;
  accent: string;
  accentSecondary: string;
  voice: BotVoice;
}

export const BOTS: DeskBot[] = raw.bots;

export function chatUrlFor(bot: DeskBot, settings: Settings): string {
  const override = settings.botChatUrls[bot.id];
  return (override ?? bot.chatUrl).trim();
}

export function botForTranscript(transcript: string, settings?: Settings): DeskBot | null {
  let best: { bot: DeskBot; score: number } | null = null;
  for (const bot of BOTS) {
    const scored = matchWake(transcript, bot.wakePhrase, settings?.wakeSensitivity ?? "loose");
    if (!scored.matched) continue;
    if (!best || scored.score > best.score) best = { bot, score: scored.score };
  }
  if (!best) return null;
  if (settings) return { ...best.bot, chatUrl: chatUrlFor(best.bot, settings) };
  return best.bot;
}

export function withSavedUrls(settings: Settings): DeskBot[] {
  return BOTS.map((bot) => ({ ...bot, chatUrl: chatUrlFor(bot, settings) }));
}
