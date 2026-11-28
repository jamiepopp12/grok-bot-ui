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

const BARE_CHATTER = new Set(["will", "well", "hello", "okay", "ok", "hi", "hey", "thanks", "yeah", "yes"]);

export function botForTranscript(
  transcript: string,
  settings?: Partial<Pick<Settings, "wakeSensitivity" | "botChatUrls">>,
): DeskBot | null {
  const sensitivity: WakeSensitivity = settings?.wakeSensitivity ?? "loose";
  const content = transcript
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word && !["uh", "um", "er", "ah", "a", "the"].includes(word));
  if (!content.length || content.every((word) => BARE_CHATTER.has(word))) return null;
  const hits: { bot: DeskBot; score: number }[] = [];
  for (const bot of BOTS) {
    let score = 0;
    for (const phrase of [bot.wakePhrase, ...bot.aliases]) {
      const scored = matchLooseName(transcript, phrase, sensitivity);
      if (scored.matched && scored.score > score) score = scored.score;
    }
    if (score > 0) hits.push({ bot, score });
  }
  hits.sort((a, b) => b.score - a.score);
  const best = hits[0];
  if (!best) return null;
  const runner = hits.find((hit) => hit.bot.id !== best.bot.id);
  if (best.score < 0.98 && runner && best.score - runner.score < 0.08) return null;
  if (settings?.botChatUrls) return { ...best.bot, chatUrl: chatUrlFor(best.bot, { botChatUrls: settings.botChatUrls }) };
  return best.bot;
}

export function withSavedUrls(settings: Pick<Settings, "botChatUrls">): DeskBot[] {
  return BOTS.map((bot) => ({ ...bot, chatUrl: chatUrlFor(bot, settings) }));
}
