import { BOTS } from "../bots/map";
import type { DeskBot } from "../bots/map";

export type LiveBotKind = "self-intro" | "native-transfer" | "label";

export interface LiveBotMatch {
  botId: string;
  botName: string;
  kind: LiveBotKind;
}

interface Phrase {
  bot: DeskBot;
  tokens: string[];
}

interface NameHit {
  bots: DeskBot[];
  /** Words left over after the matched name (leading "the" already dropped). */
  rest: string[];
}

/** Lowercase words only: apostrophes dropped, every other punctuation or dash becomes a space. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);
}

/** STT spellings folded to the roster spelling before matching ("bamboo" is two edits from "bambu"). */
const STT_FIX = new Map([
  ["bamboo", "bambu"],
  ["bambou", "bambu"],
  ["bambo", "bambu"],
]);

function canon(tokens: string[]): string[] {
  return tokens
    .join(" ")
    .replace(/\bbam (?:boo|bu)\b/g, "bambu")
    .split(" ")
    .filter(Boolean)
    .map((t) => STT_FIX.get(t) ?? t);
}

// Clause-start fillers that may precede an intro phrase. Input is normalized: single spaces, no punctuation.
const LEAD = "(?:(?:hey|hi|hello|okay|ok|so|well|yeah|alright|now|and|right) )*";
const LEAD_RE = new RegExp(`^${LEAD}`);

const TRANSFER_RE = new RegExp(
  `^${LEAD}(?:(?:im|i am|ill|i will|let me|going to|im going to) )*` +
    "(?:(?:putting|put) you through to|(?:transferring|connecting|routing) you (?:over )?to|sending you (?:over |through )?to|(?:youre|you are|you) (?:now )?through to) ",
);

const SELF_RES: RegExp[] = [
  new RegExp(`^${LEAD}this is `),
  new RegExp(`^(?:(?:hey|hi|hello) [a-z0-9]+ )?${LEAD}its `),
  new RegExp(`^${LEAD}(?:youre|you are) (?:now )?(?:talking|speaking) (?:to|with) `),
  new RegExp(`^${LEAD}(?:youve|you have) reached `),
  // Self-intro by name only ("I'm going to ...", "I'm not sure" never match: a roster name has to follow).
  new RegExp(`^${LEAD}(?:im|i am|my name is) `),
];

const SIGN_OFF = new Set(["here", "speaking"]);
const AFTER_SIGN_OFF = new Set(["i", "im", "ive", "with", "and", "just", "hi", "hello", "hey", "to", "from"]);
const TITLES = new Set(["teacher", "programmer", "consultant"]);

function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.slice(i) === long.slice(i + 1);
}

function phrasesFor(roster: readonly DeskBot[]): Phrase[] {
  const out: Phrase[] = [];
  for (const bot of roster) {
    for (const phrase of [bot.name, bot.wakePhrase, ...bot.aliases]) {
      const all = words(phrase);
      const tokens = canon(all[0] === "the" ? all.slice(1) : all);
      if (tokens.length) out.push({ bot, tokens });
    }
  }
  return out;
}

/** Longest roster match that starts at the first word of the span. Trailing words (titles etc.) are ignored. */
function matchName(span: string[], phrases: Phrase[]): NameHit | undefined {
  const toks = canon(span[0] === "the" ? span.slice(1) : span);
  let best: { len: number; edits: number; bots: Map<string, DeskBot> } | undefined;
  for (const { bot, tokens } of phrases) {
    if (tokens.length > toks.length) continue;
    let edits = 0;
    for (let i = 0; i < tokens.length && edits <= 1; i++) {
      const want = tokens[i] ?? "";
      const heard = toks[i] ?? "";
      if (want === heard) continue;
      if (want.length >= 5 && heard.length >= 5 && withinOneEdit(want, heard)) edits++;
      else edits = 2;
    }
    if (edits > 1) continue;
    if (!best || tokens.length > best.len || (tokens.length === best.len && edits < best.edits)) {
      best = { len: tokens.length, edits, bots: new Map([[bot.id, bot]]) };
    } else if (tokens.length === best.len && edits === best.edits) {
      best.bots.set(bot.id, bot);
    }
  }
  return best && { bots: [...best.bots.values()], rest: toks.slice(best.len) };
}

function toMatch(hit: NameHit, kind: LiveBotKind): LiveBotMatch | null {
  const bot = hit.bots[0];
  // Two different bots tied on the same span: ambiguous.
  if (!bot || hit.bots.length > 1) return null;
  return { botId: bot.id, botName: bot.name, kind };
}

/** undefined = no intro in this clause, null = intro found but ambiguous. */
function detectClause(clause: string, phrases: Phrase[]): LiveBotMatch | null | undefined {
  const text = `${words(clause).join(" ")} `;

  const intros: [RegExp, LiveBotKind][] = [[TRANSFER_RE, "native-transfer"], ...SELF_RES.map((re): [RegExp, LiveBotKind] => [re, "self-intro"])];
  for (const [re, kind] of intros) {
    const m = re.exec(text);
    if (!m) continue;
    const hit = matchName(text.slice(m[0].length).split(" ").filter(Boolean), phrases);
    if (hit) return toMatch(hit, kind);
  }

  // "<previous bot> filled me in" names the bot that handed over, never the speaker.
  if (/\b(?:filled|fills|filling) me in\b/.test(text)) return undefined;

  // "<bot> here" / "<bot> speaking" at the start of a clause.
  const lead = LEAD_RE.exec(text);
  const hit = matchName(text.slice(lead ? lead[0].length : 0).split(" ").filter(Boolean), phrases);
  if (!hit) return undefined;
  const own = new Set<string>(TITLES);
  for (const p of phrases) if (hit.bots.includes(p.bot)) for (const t of p.tokens) own.add(t);
  let j = 0;
  while (j < hit.rest.length && own.has(hit.rest[j] ?? "")) j++;
  const signOff = hit.rest[j];
  const next = hit.rest[j + 1];
  if (signOff && SIGN_OFF.has(signOff) && (next === undefined || AFTER_SIGN_OFF.has(next))) {
    return toMatch(hit, "self-intro");
  }
  return undefined;
}

// Role nouns that make "<Name>, <Role>" a roster label rather than a conversational mention.
const ROLE_WORDS = new Set(["assistant", "teacher", "programmer", "consultant", "designer", "secretary", "guy", "coach", "advisor", "helper", "manager", "engineer", "expert", "specialist", "writer", "planner", "tutor"]);
// A role part containing any of these is a sentence, not a label.
const TALK_WORDS = new Set(["i", "im", "you", "your", "youre", "we", "me", "my", "can", "could", "will", "would", "please", "is", "are", "do", "does", "what", "how", "why", "who"]);

/**
 * A bare "<Name>, <Role>" / "<Name> - <Role>" sentence naming a roster bot other than the one on stage.
 * Screen only: callers must never start a transfer from the "label" kind.
 * Only considered when the stage bot is known, so it can never pick a bot on an idle screen.
 */
function detectLabel(sentence: string, phrases: Phrase[], stageBotId: string | null | undefined): LiveBotMatch | null {
  if (!stageBotId) return null;
  const m = /^\s*([^,–—]+?)\s*(?:,|\s-\s|[–—])\s*(.+?)\s*$/.exec(sentence);
  if (!m) return null;
  const roleToks = words(m[2] ?? "");
  if (roleToks.length < 1 || roleToks.length > 5 || roleToks.some((t) => TALK_WORDS.has(t))) return null;
  const hit = matchName(words(m[1] ?? ""), phrases);
  const bot = hit && hit.bots.length === 1 ? hit.bots[0] : undefined;
  if (!hit || hit.rest.length || !bot || bot.id === stageBotId) return null;
  // Optional role/title fields on the roster entry are accepted too, when the roster has them.
  const own = bot as unknown as { role?: unknown; title?: unknown };
  const known = words(`${typeof own.role === "string" ? own.role : ""} ${typeof own.title === "string" ? own.title : ""}`);
  const isRole = roleToks.some((t) => ROLE_WORDS.has(t)) || (known.length > 0 && roleToks.every((t) => known.includes(t)));
  return isRole ? { botId: bot.id, botName: bot.name, kind: "label" } : null;
}

/**
 * Detects which bot is talking now from what the recognizer heard (self-introduction or a
 * native transfer announcement). The latest announcement in the transcript wins.
 * Returns null when nothing is announced or the announced name is ambiguous.
 */
export function detectLiveBotFromSpeech(
  transcript: string,
  roster: readonly DeskBot[] = BOTS,
  opts: { stageBotId?: string | null | undefined } = {},
): { botId: string; botName: string; kind: LiveBotKind } | null {
  const phrases = phrasesFor(roster);
  const text = transcript.replace(/\b(mr|mrs|ms|dr)\./gi, "$1");
  let result: LiveBotMatch | null = null;
  for (const sentence of text.split(/[.!?;\n]+/)) {
    const parts = sentence.split(",");
    let found = false;
    for (let i = 0; i < parts.length; i++) {
      const hit = detectClause(parts.slice(i).join(" "), phrases);
      if (hit !== undefined) {
        result = hit;
        found = true;
        break;
      }
    }
    if (!found) {
      const label = detectLabel(sentence, phrases, opts.stageBotId);
      if (label) result = label;
    }
  }
  return result;
}
