import { BOTS, type DeskBot } from "../bots/map";

/**
 * Short-name voice commands (fix27 #62).
 *
 * A bot's short name alone ("Homer", "hey Bart", "call Lisa") is a command:
 * idle -> call that bot, in a call -> transfer to that bot.
 * The caller decides which of the two applies. This module only says WHICH bot was named, or nothing.
 *
 * Guards: a name counts only when the whole utterance is
 *   [leading fillers / lead-ins] name [trailing fillers]
 * Names buried in sentences ("I watched Homer on TV") and message verbs ("tell Lisa hi") never count.
 */

export type ShortNameResult =
  | { kind: "bot"; botId: string; botName: string; alias: string }
  | { kind: "ambiguous"; alias: string; botIds: string[] }
  | { kind: "none" };

const NONE: ShortNameResult = { kind: "none" };

/** Popp Bot itself is woken elsewhere. It is not a short-name target, and neither are its aliases. */
const POPP_BOT_ID = "popp-bot";
const POPP_BOT_PHRASE = "popp bot";

/** Longest utterance (in words) that can still be a short-name command. */
const MAX_WORDS = 14;

/** Lowercase, apostrophes dropped, every other non letter/digit run becomes one space, trimmed. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function splitWords(value: string): string[] {
  return normalize(value).split(" ").filter(Boolean);
}

/* ---------- alias table ---------- */

/**
 * Nicknames and unambiguous speech-to-text variants.
 * `ids` are tried in order and the first id that exists in BOTS is used,
 * so a nickname still works if the roster id differs (for example "willie" vs "groundskeeper-willie").
 */
const NICKNAMES: { alias: string; ids: string[] }[] = [
  { alias: "cbg", ids: ["comic-book-guy"] },
  { alias: "comic book guy", ids: ["comic-book-guy"] },
  { alias: "willie", ids: ["groundskeeper-willie", "willie"] },
  { alias: "willy", ids: ["groundskeeper-willie", "willie"] },
  { alias: "burns", ids: ["mr-burns"] },
  { alias: "mr burns", ids: ["mr-burns"] },
  { alias: "monty burns", ids: ["mr-burns"] },
  { alias: "bob", ids: ["sideshow-bob"] },
  { alias: "sideshow bob", ids: ["sideshow-bob"] },
  { alias: "wiggum", ids: ["chief-wiggum"] },
  { alias: "chief wiggum", ids: ["chief-wiggum"] },
  { alias: "grandpa", ids: ["abe"] },
  { alias: "krabapple", ids: ["edna"] },
];

/** First words that are too generic to stand alone as a short name. */
const FIRST_WORD_STOP = new Set(["my", "mr", "mrs", "ms", "dr", "the", "day", "park", "cad", "popp"]);

function buildTable(): Map<string, Set<string>> {
  const table = new Map<string, Set<string>>();
  const roster: DeskBot[] = BOTS.filter((bot) => bot.id !== POPP_BOT_ID);
  const known = new Set(roster.map((bot) => bot.id));

  const add = (alias: string, botId: string): void => {
    const key = normalize(alias);
    if (key.length < 2 || key === POPP_BOT_PHRASE) return;
    let ids = table.get(key);
    if (!ids) {
      ids = new Set<string>();
      table.set(key, ids);
    }
    ids.add(botId);
  };

  // 1. Full name, name before " - ", wake phrase, aliases.
  for (const bot of roster) {
    add(bot.name, bot.id);
    const beforeDash = bot.name.split(/\s+[-\u2013\u2014]\s+/)[0];
    if (beforeDash) add(beforeDash, bot.id);
    add(bot.wakePhrase, bot.id);
    for (const alias of bot.aliases) add(alias, bot.id);
  }

  // 2. Nicknames.
  for (const nick of NICKNAMES) {
    const id = nick.ids.find((candidate) => known.has(candidate));
    if (id) add(nick.alias, id);
  }

  // 3. First word of multi-word names, only when exactly one bot owns it and no other bot already uses it.
  const firstOwners = new Map<string, Set<string>>();
  for (const bot of roster) {
    const words = splitWords(bot.name);
    if (words.length < 2) continue;
    const first = words[0] ?? "";
    if (first.length < 3 || FIRST_WORD_STOP.has(first)) continue;
    let owners = firstOwners.get(first);
    if (!owners) {
      owners = new Set<string>();
      firstOwners.set(first, owners);
    }
    owners.add(bot.id);
  }
  for (const [first, owners] of firstOwners) {
    if (owners.size !== 1) continue;
    const owner = [...owners][0];
    if (!owner) continue;
    const existing = table.get(first);
    if (existing && [...existing].some((id) => id !== owner)) continue;
    add(first, owner);
  }

  return table;
}

let cachedTable: Map<string, Set<string>> | null = null;

function table(): Map<string, Set<string>> {
  if (!cachedTable) cachedTable = buildTable();
  return cachedTable;
}

/** Normalized alias -> bot ids. For tests and logging. Returns a fresh copy. */
export function botAliasTable(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [alias, ids] of table()) out.set(alias, [...ids]);
  return out;
}

/* ---------- utterance guards ---------- */

/** Single words that may precede the name or follow it without changing the meaning. */
const LEADING_FILLER = new Set(["please", "uh", "um", "er", "ah", "so", "well"]);
const TRAILING_FILLER = new Set(["please", "pls", "now", "thanks", "thank", "you", "right"]);

/** Message verbs are never calls: "tell Lisa hi", "text Homer". */
const MESSAGE_VERBS = new Set(["message", "messages", "text", "texts", "email", "emails", "dm", "tell", "ask", "send", "notify", "remind"]);

const LEAD_INS: string[][] = [
  "hey",
  "hi",
  "hello",
  "ok",
  "okay",
  "call",
  "get",
  "get me",
  "talk to",
  "talk with",
  "speak to",
  "speak with",
  "switch to",
  "switch me to",
  "go to",
  "put on",
  "bring up",
  "open",
  "connect me to",
  "connect me with",
  "transfer to",
  "transfer me to",
  "let me talk to",
  "let me talk with",
  "let me speak to",
  "let me speak with",
  "i want",
  "i want to talk to",
  "i want to speak to",
  "i wanna talk to",
  "i would like to talk to",
  "id like to talk to",
  "can i talk to",
  "can i talk with",
  "can i speak to",
  "can i speak with",
]
  .map((phrase) => phrase.split(" "))
  .sort((a, b) => b.length - a.length);

/** Length in words of the longest lead-in starting at words[index], or 0. */
function leadLengthAt(words: readonly string[], index: number): number {
  for (const lead of LEAD_INS) {
    if (index + lead.length > words.length) continue;
    if (lead.every((word, offset) => words[index + offset] === word)) return lead.length;
  }
  return 0;
}

/* ---------- public matcher ---------- */

export function shortNameCommand(transcript: string): ShortNameResult {
  const words = splitWords(transcript);
  if (!words.length || words.length > MAX_WORDS) return NONE;

  // Skip leading fillers and lead-ins ("hey", "please", "can i talk to", ...).
  let index = 0;
  let leadSeen = false;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (LEADING_FILLER.has(word)) {
      index += 1;
      continue;
    }
    const leadLength = leadLengthAt(words, index);
    if (leadLength > 0) {
      index += leadLength;
      leadSeen = true;
      continue;
    }
    break;
  }

  // Message verbs at the start are never a call.
  if (MESSAGE_VERBS.has(words[index] ?? "")) return NONE;

  // "talk to the comic book guy"
  if (leadSeen && words[index] === "the") index += 1;

  const rest = words.slice(index);
  if (!rest.length) return NONE;

  // Longest alias that starts here and leaves only trailing fillers.
  const aliases = table();
  for (let k = rest.length; k >= 1; k -= 1) {
    const tail = rest.slice(k);
    if (!tail.every((word) => TRAILING_FILLER.has(word))) continue;
    const alias = rest.slice(0, k).join(" ");
    const ids = aliases.get(alias);
    if (!ids || !ids.size) continue;
    const botIds = [...ids];
    if (botIds.length > 1) return { kind: "ambiguous", alias, botIds };
    const bot = BOTS.find((candidate) => candidate.id === botIds[0]);
    if (!bot) return NONE;
    return { kind: "bot", botId: bot.id, botName: bot.name, alias };
  }
  return NONE;
}
