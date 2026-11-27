import raw from "../../bots/wake-map.json";
import { matchLooseName } from "../core/fuzzy";
import type { Settings, WakeSensitivity } from "../core/types";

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
  /** First name the room says, for example Supreme or Homer. */
  wakePhrase: string;
  /** Extra ways to say the same bot. Fuzzy, and still only at the start of the line. */
  aliases: string[];
  wakeThreshold: number;
  chatUrl: string;
  accent: string;
  accentSecondary: string;
  voice: BotVoice;
}

export const BOTS: DeskBot[] = raw.bots.map((bot) => ({ ...bot, aliases: bot.aliases ?? [] }));

export function chatUrlFor(bot: DeskBot, settings: Pick<Settings, "botChatUrls">): string {
  const override = settings.botChatUrls[bot.id];
  return (override ?? bot.chatUrl).trim();
}

export function botForTranscript(
  transcript: string,
  settings?: Partial<Pick<Settings, "wakeSensitivity" | "botChatUrls">>,
): DeskBot | null {
  const sensitivity: WakeSensitivity = settings?.wakeSensitivity ?? "loose";
  let best: { bot: DeskBot; score: number } | null = null;
  for (const bot of BOTS) {
    for (const phrase of [bot.wakePhrase, ...bot.aliases]) {
      const scored = matchLooseName(transcript, phrase, sensitivity);
      if (!scored.matched) continue;
      if (!best || scored.score > best.score) best = { bot, score: scored.score };
    }
  }
  if (!best) return null;
  if (settings?.botChatUrls) return { ...best.bot, chatUrl: chatUrlFor(best.bot, { botChatUrls: settings.botChatUrls }) };
  return best.bot;
}

export function withSavedUrls(settings: Pick<Settings, "botChatUrls">): DeskBot[] {
  return BOTS.map((bot) => ({ ...bot, chatUrl: chatUrlFor(bot, settings) }));
}
