import { similarity, speechWords } from "../core/fuzzy";
import { BOTS, type DeskBot } from "./map";
import { DEFAULT_TRANSFER_PHRASES } from "./phrases";

/**
 * Built-in transfer intents. These are always checked, even when a saved
 * settings list is missing a line. Longer phrases are tried first.
 */
export const TRANSFER_INTENTS = [
  "transfer me to",
  "transfer to",
  "connect me to",
  "connect me with",
  "connect to",
  "put me through to",
  "switch to",
  "talk to",
  "get me",
  "transfer",
  "connect",
  "call",
];

/** Whisper turns "guy" into these. They count as the same word. */
const GUY_WORDS = new Set(["guy", "guys", "guide", "guides", "diet", "diets", "gay", "gai", "guye"]);

const YES_WORDS = new Set(["yes", "yeah", "yep", "yup", "correct", "right"]);
const NO_WORDS = new Set(["no", "nope", "nah"]);

const CONFIRM_SCORE = 0.72;
const TRANSFER_SCORE = 0.82;

export interface RosterBot {
  id: string;
  name: string;
  phrases: string[];
}

export interface ScoredBot {
  id: string;
  name: string;
  score: number;
  phrase: string;
}

export type TransferDecision =
  | { kind: "none"; log: string }
  | { kind: "transfer"; botId: string; name: string; score: number; log: string }
  | { kind: "confirm"; botId: string; name: string; score: number; log: string }
  | { kind: "miss"; log: string }
  | { kind: "yes"; botId: string; name: string; log: string }
  | { kind: "no"; log: string };

export function splitRoleLabel(label: string): { character: string; role: string } {
  const parts = label.split(/\s+-\s+/).map((part) => part.trim()).filter(Boolean);
  return { character: parts[0] ?? label.trim(), role: parts.slice(1).join(" - ") };
}

export function bundledRoster(labels: string[] = []): RosterBot[] {
  const bots: RosterBot[] = BOTS.filter((bot) => bot.id !== "popp-bot" && bot.chatUrl).map((bot) => ({
    id: bot.id,
    name: bot.name,
    phrases: uniquePhrases([bot.name, bot.wakePhrase, ...bot.aliases]),
  }));
  for (const label of labels) {
    const { character, role } = splitRoleLabel(label);
    if (!character) continue;
    const hit = bots.find((bot) => phraseScore(speechWords(character), speechWords(bot.name)) >= 0.9);
    if (!hit) continue;
    hit.phrases = uniquePhrases([...hit.phrases, character, role ? `${character} ${role}` : ""]);
  }
  return bots;
}

export function transferPrefixes(saved: string[] = []): string[] {
  const seen = new Set<string>();
  const phrases = [...TRANSFER_INTENTS, ...DEFAULT_TRANSFER_PHRASES, ...saved];
  const unique = phrases.filter((phrase) => {
    const key = phrase.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.sort((a, b) => speechWords(b).length - speechWords(a).length);
}

function uniquePhrases(phrases: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const phrase of phrases) {
    const key = speechWords(phrase).join(" ");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(phrase.trim());
  }
  return out;
}

function tokenScore(heard: string, target: string): number {
  if (!heard || !target) return 0;
  if (heard === target) return 1;
  if (GUY_WORDS.has(heard) && GUY_WORDS.has(target)) return 0.9;
  const sim = similarity(heard, target);
  if (heard[0] === target[0] && sim >= 0.8) return sim;
  return 0;
}

function phraseScore(heard: string[], target: string[]): number {
  if (!target.length || heard.length < target.length) return 0;
  let sum = 0;
  for (let i = 0; i < target.length; i++) {
    const score = tokenScore(heard[i] ?? "", target[i] ?? "");
    if (score < 0.5) return 0;
    sum += score;
  }
  return sum / target.length;
}

function bestWindow(words: string[], target: string[]): { score: number } {
  if (!target.length || words.length < target.length) return { score: 0 };
  let best = 0;
  for (let i = 0; i <= words.length - target.length; i++) {
    best = Math.max(best, phraseScore(words.slice(i, i + target.length), target));
  }
  return { score: best };
}

export function rankBots(words: string[], roster: RosterBot[]): ScoredBot[] {
  const ranked: ScoredBot[] = [];
  for (const bot of roster) {
    let score = 0;
    let phrase = bot.name;
    for (const candidate of bot.phrases) {
      const target = speechWords(candidate);
      if (target.length < 2 && words.length !== 1) continue;
      const hit = words.length === target.length ? { score: phraseScore(words, target) } : bestWindow(words, target);
      if (hit.score > score) {
        score = hit.score;
        phrase = candidate;
      }
    }
    if (score > 0) ranked.push({ id: bot.id, name: bot.name, score, phrase });
  }
  ranked.sort((a, b) => b.score - a.score || b.phrase.length - a.phrase.length);
  return ranked;
}

const LEAD_WORDS = new Set(["hello", "hey", "hi", "hiya", "ok", "okay"]);
const NAME_HEADS = new Set(["pop", "popp", "hop", "up", "pa", "hot", "top"]);

/** The command has to be the start of the line, after an optional greeting or name. */
function commandWords(words: string[]): string[] {
  let i = 0;
  while (LEAD_WORDS.has(words[i] ?? "")) i += 1;
  const head = words[i] ?? "";
  const next = words[i + 1] ?? "";
  if (NAME_HEADS.has(head) && (next === "bot" || next === "bott")) i += 2;
  return words.slice(i);
}

function restAfterPrefix(words: string[], prefixes: string[], minWords: number): string[] | null {
  for (const prefix of prefixes) {
    const target = speechWords(prefix);
    if (target.length < minWords || words.length < target.length) continue;
    if (phraseScore(words.slice(0, target.length), target) < 0.99) continue;
    let rest = words.slice(target.length);
    if (rest[0] === "a" || rest[0] === "the") rest = rest.slice(1);
    return rest;
  }
  return null;
}

function intentRest(words: string[], prefixes: string[]): string[] | null {
  const headed = restAfterPrefix(commandWords(words), prefixes, 1);
  if (headed) return headed;
  for (let i = 1; i < words.length; i++) {
    const hit = restAfterPrefix(words.slice(i), prefixes, 2);
    if (hit && hit.length) return hit;
  }
  return null;
}

/** The model offered or announced a transfer. A question waits for yes. */
export function transferOfferInReply(text: string): { id: string; name: string; commit: boolean } | null {
  const line = text.toLowerCase();
  const asking = /shall i|should i|want me to|do you want/.test(line);
  const committing = /transferring you|i(?:'| a)?m transferring|i will transfer|i'll transfer/.test(line);
  if (!asking && !committing) return null;
  const best = rankBots(speechWords(text), bundledRoster())[0];
  if (!best || best.score < CONFIRM_SCORE) return null;
  return { id: best.id, name: best.name, commit: committing && !asking };
}

const SHOW_GROK = ["open chat", "show grok bot", "show grok", "open grok bot", "open grok", "show the chat", "open the chat"];

/** Jamie asked for the Grok Bot window. A transfer does not count. */
export function wantsGrokForward(transcript: string): boolean {
  const start = commandWords(speechWords(transcript));
  return SHOW_GROK.some((phrase) => {
    const target = speechWords(phrase);
    return phraseScore(start.slice(0, target.length), target) >= 0.99;
  });
}

/** While a Grok Bot call is up, the room is ignored. Jamie hangs up in that app. */
export function liveCallReaction(_transcript: string): "speech" {
  return "speech";
}

function logLine(intent: boolean, ranked: ScoredBot[], chosen: string): string {
  const top = ranked.slice(0, 4).map((item) => `${item.id}:${item.score.toFixed(2)}`).join(",");
  return `desk route intent=${intent ? "transfer" : "none"} candidates=${top || "none"} chosen=${chosen}`;
}

export function decideTransfer(
  transcript: string,
  options?: { phrases?: string[]; labels?: string[]; pending?: { id: string; name: string } | null },
): TransferDecision {
  const words = speechWords(transcript);
  const pending = options?.pending;
  if (pending && words.length > 0 && words.length <= 3 && YES_WORDS.has(words[0] ?? "")) {
    return { kind: "yes", botId: pending.id, name: pending.name, log: `desk route intent=confirm-yes chosen=${pending.id}` };
  }
  if (pending && words.length > 0 && words.length <= 3 && NO_WORDS.has(words[0] ?? "")) {
    return { kind: "no", log: "desk route intent=confirm-no chosen=none" };
  }
  const roster = bundledRoster(options?.labels ?? []);
  const prefixes = transferPrefixes(options?.phrases ?? []);
  const rest = intentRest(words, prefixes);
  const intent = rest !== null;
  const ranked = rankBots(intent ? rest! : words, roster).filter((item) => (intent ? true : speechWords(item.phrase).length >= 2));
  const best = ranked[0];
  if (intent && !best) return { kind: "miss", log: logLine(true, ranked, "none") };
  if (!best) return { kind: "none", log: logLine(false, ranked, "none") };
  if (intent && best.score < CONFIRM_SCORE) return { kind: "miss", log: logLine(true, ranked, "none") };
  if (intent && best.score < TRANSFER_SCORE) {
    return { kind: "confirm", botId: best.id, name: best.name, score: best.score, log: logLine(true, ranked, `confirm:${best.id}`) };
  }
  if (!intent) return { kind: "none", log: logLine(false, ranked, "none") };
  return { kind: "transfer", botId: best.id, name: best.name, score: best.score, log: logLine(true, ranked, best.id) };
}

export function botById(id: string): DeskBot | undefined {
  return BOTS.find((bot) => bot.id === id);
}
