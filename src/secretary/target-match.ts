/**
 * Loose transfer-target matching: "Hoover", "the printer", "eBay" -> a roster bot, no confirmation prompt.
 *
 * Alias sources (buildAliasTable, one table per roster, all normalized: lowercase, no punctuation):
 *   1. full bot name, persona before " - " ("Claude - Consultant" -> "claude"), role after the dash ("consultant")
 *   2. every name / wakePhrase / persona / role token, minus stopwords (the a mr ms miss mrs dr bot my),
 *      plus the name with stopwords removed ("My Disney Experience" -> "disney experience")
 *   3. wakePhrase and the roster's own aliases
 *   4. title forms: Mr/Miss/Ms/Dr/Professor/Chief/Mayor/Reverend + each name token
 *   5. HAND_ALIASES below (nicknames the roster does not carry)
 * An alias that belongs to several bots (e.g. "popp", "consultant") is never auto-picked: it becomes a tie.
 *
 * Scoring per bot = max over the phrase variants (leading the/my/mr/miss/ms/dr/professor stripped) and aliases of:
 *   exact alias 1.0 | Jaro-Winkler | PHONETIC_SCORE when Double Metaphone codes overlap (code length >= 2).
 * Decision: exact hits win outright (several bots with the same exact alias = tie). Otherwise the best must be
 *   >= MATCH_THRESHOLD and lead the runner-up by >= TIE_MARGIN. Tie = two or more bots >= MATCH_THRESHOLD within
 *   TIE_MARGIN of the best. Anything else (e.g. best 0.85 vs runner-up 0.80) is "none", the safe answer.
 *
 * parseExplicitTransferCommand only fires when the utterance STARTS (after fillers) with an explicit transfer lead.
 */
import { BOTS } from "../bots/map";
import type { DeskBot } from "../bots/map";

export const MATCH_THRESHOLD = 0.84; // minimum score to auto-match
export const TIE_MARGIN = 0.06; // best must beat the runner-up by this much, else tie or none
export const PHONETIC_SCORE = 0.9; // score when Double Metaphone codes overlap
export const MAX_TARGET_WORDS = 5; // longest target phrase accepted after a transfer lead
const MIN_KEEP = 0.5; // scores below this are not ranked
const EPS = 1e-9;

export interface TargetCandidate {
  botId: string;
  botName: string;
  score: number;
}
export type TargetMatch =
  | { kind: "match"; botId: string; botName: string; score: number; matchedAlias: string }
  | { kind: "tie"; candidates: TargetCandidate[] }
  | { kind: "none" };
export type TransferCommand =
  | { kind: "transfer"; botId: string; botName: string; score: number }
  | { kind: "tie"; candidates: TargetCandidate[]; question: string }
  | { kind: "none" };

/**
 * HAND_ALIASES: nicknames and roles the roster does not carry. Key is the normalized alias, value is the bot id.
 * Entries whose bot id is not in the roster are ignored.
 * NOTE "accountant": no roster bot is identifiable as the accountant, so it is deliberately NOT mapped.
 * Add it here once Jamie says which bot it is.
 */
export const HAND_ALIASES: Record<string, string> = {
  printer: "marge",
  ebay: "mickey",
  "e bay": "mickey",
  programmer: "claude",
  professor: "frink",
  "the professor": "frink",
  hoover: "elizabeth",
  "miss hoover": "elizabeth",
  "ms hoover": "elizabeth",
  cbg: "comic-book-guy",
  willie: "willie",
  willy: "willie",
  burns: "mr-burns",
  monty: "mr-burns",
  bob: "sideshow-bob",
  flanders: "ned",
  krabappel: "edna",
  brockman: "kent",
  hutz: "lionel",
  mcclure: "troy",
  grampa: "abe",
  grandpa: "abe",
  selma: "patty",
  lenny: "carl",
  reverend: "lovejoy",
};

const STOP = new Set(["the", "a", "mr", "ms", "miss", "mrs", "dr", "bot", "my"]);
const TITLES = ["mr", "miss", "ms", "dr", "professor", "chief", "mayor", "reverend"];
const LEAD_STRIP = new Set(["the", "my", "mr", "miss", "ms", "mrs", "dr", "professor"]);

const norm = (s: string): string =>
  s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const core = (s: string): string =>
  norm(s).split(" ").filter((t) => t && !STOP.has(t)).join(" ");

// ---------------------------------------------------------------- Jaro-Winkler

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  if (!a || !b) return 0;
  const win = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am: boolean[] = new Array<boolean>(a.length).fill(false);
  const bm: boolean[] = new Array<boolean>(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const hi = Math.min(b.length - 1, i + win);
    for (let j = Math.max(0, i - win); j <= hi; j++) {
      if (!bm[j] && a[i] === b[j]) {
        am[i] = true;
        bm[j] = true;
        m++;
        break;
      }
    }
  }
  if (!m) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!am[i]) continue;
    while (!bm[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  t /= 2;
  const jaro = (m / a.length + m / b.length + (m - t) / m) / 3;
  let p = 0;
  while (p < 4 && p < a.length && p < b.length && a[p] === b[p]) p++;
  return jaro > 0.7 ? jaro + p * 0.1 * (1 - jaro) : jaro;
}

// ---------------------------------------------------------------- Double Metaphone
// Condensed port of Lawrence Philips' algorithm: main English rules kept, rare foreign-name special cases dropped.
// Returns [primary, secondary], each up to 4 chars.

export function doubleMetaphone(word: string): [string, string] {
  const w = word.toUpperCase().replace(/[^A-Z]/g, "");
  const n = w.length;
  const at = (i: number): string => (i >= 0 && i < n ? w.charAt(i) : "");
  const is = (i: number, ...ss: string[]): boolean => i >= 0 && ss.some((s) => w.startsWith(s, i));
  const one = (i: number, set: string): boolean => at(i) !== "" && set.includes(at(i));
  const vowel = (i: number): boolean => one(i, "AEIOUY");
  let p = "";
  let s = "";
  const add = (a: string, b: string = a): void => {
    p += a;
    s += b;
  };
  let i = is(0, "GN", "KN", "PN", "WR", "PS") ? 1 : 0;
  while (i < n && (p.length < 4 || s.length < 4)) {
    const next = at(i + 1);
    let skip = 1;
    switch (at(i)) {
      case "A":
      case "E":
      case "I":
      case "O":
      case "U":
      case "Y":
        if (i === 0) add("A");
        break;
      case "B":
        add("P");
        if (next === "B") skip = 2;
        break;
      case "C":
        if (is(i, "CH")) {
          const k =
            is(i, "CHIA") ||
            (i === 0 && is(1, "HARAC", "HARIS", "HOR", "HYM", "HIA", "HEM") && !is(0, "CHORE")) ||
            one(i + 2, "TS") ||
            ((i === 0 || one(i - 1, "AOUE")) && one(i + 2, "LRNMBHFVW"));
          if (k) add("K");
          else if (i === 0) add("X");
          else if (is(0, "MC")) add("K");
          else add("X", "K");
          skip = 2;
        } else if (is(i, "CC") && !(i === 1 && at(0) === "M")) {
          if (one(i + 2, "IEH") && !is(i + 2, "HU")) {
            add((i === 1 && at(0) === "A") || is(i - 1, "UCCEE", "UCCES") ? "KS" : "X");
            skip = 3;
          } else {
            add("K");
            skip = 2;
          }
        } else if (is(i, "CK", "CG", "CQ")) {
          add("K");
          skip = 2;
        } else if (is(i, "CI", "CE", "CY")) {
          add("S", is(i, "CIO", "CIE", "CIA") ? "X" : "S");
          skip = 2;
        } else {
          add("K");
          skip = one(i + 1, "CKQ") && !is(i + 1, "CE", "CI") ? 2 : 1;
        }
        break;
      case "D":
        if (is(i, "DG")) {
          if (one(i + 2, "IEY")) {
            add("J");
            skip = 3;
          } else {
            add("TK");
            skip = 2;
          }
        } else {
          add("T");
          if (is(i, "DT", "DD")) skip = 2;
        }
        break;
      case "F":
        add("F");
        if (next === "F") skip = 2;
        break;
      case "G":
        if (next === "H") {
          if (i === 0) add(at(2) === "I" ? "J" : "K");
          else if (!vowel(i - 1)) add("K");
          else if (i > 2 && at(i - 1) === "U" && one(i - 3, "CGLRT")) add("F");
          skip = 2;
        } else if (next === "N") {
          add("N", "KN");
          skip = 2;
        } else if (one(i + 1, "EIY")) {
          if (i === 0) add("K", "J");
          else add("J", "K");
          skip = 2;
        } else {
          add("K");
          if (next === "G") skip = 2;
        }
        break;
      case "H":
        if ((i === 0 || vowel(i - 1)) && vowel(i + 1)) {
          add("H");
          skip = 2;
        }
        break;
      case "J":
        add("J");
        if (next === "J") skip = 2;
        break;
      case "K":
        add("K");
        if (next === "K") skip = 2;
        break;
      case "L":
        add("L");
        if (next === "L") skip = 2;
        break;
      case "M":
        add("M");
        if (next === "M") skip = 2;
        break;
      case "N":
        add("N");
        if (next === "N") skip = 2;
        break;
      case "P":
        if (next === "H") {
          add("F");
          skip = 2;
        } else {
          add("P");
          if (one(i + 1, "PB")) skip = 2;
        }
        break;
      case "Q":
        add("K");
        if (next === "Q") skip = 2;
        break;
      case "R":
        add("R");
        if (next === "R") skip = 2;
        break;
      case "S":
        if (is(i, "SH")) {
          add("X");
          skip = 2;
        } else if (is(i, "SIO", "SIA")) {
          add("S", "X");
          skip = 3;
        } else if (is(i, "SCH")) {
          add("SK");
          skip = 3;
        } else if (is(i, "SC")) {
          if (one(i + 2, "EIY")) {
            add("S");
            skip = 3;
          } else {
            add("SK");
            skip = 2;
          }
        } else {
          add("S");
          if (one(i + 1, "SZ")) skip = 2;
        }
        break;
      case "T":
        if (is(i, "TION", "TIA", "TCH")) {
          add("X");
          skip = 3;
        } else if (is(i, "TH")) {
          add(is(i + 2, "OM", "AM") ? "T" : "0", "T");
          skip = 2;
        } else {
          add("T");
          if (one(i + 1, "TD")) skip = 2;
        }
        break;
      case "V":
        add("F");
        if (next === "V") skip = 2;
        break;
      case "W":
        if (i === 0 && (vowel(i + 1) || is(i, "WH"))) add("A", vowel(i + 1) ? "F" : "A");
        else if (i === n - 1 && vowel(i - 1)) add("", "F");
        break;
      case "X":
        if (i === 0) add("S");
        else add("KS");
        if (one(i + 1, "CX")) skip = 2;
        break;
      case "Z":
        if (next === "H") {
          add("J");
          skip = 2;
        } else {
          add("S");
          if (next === "Z") skip = 2;
        }
        break;
      default:
        break;
    }
    i += skip;
  }
  return [p.slice(0, 4), s.slice(0, 4)];
}

const phoneticMatch = (a: readonly string[], b: readonly string[]): boolean =>
  a.some((x) => x.length >= 2 && b.includes(x));

// ---------------------------------------------------------------- alias table

export interface AliasEntry {
  alias: string;
  ids: string[];
  codes: [string, string];
}
const cache = new WeakMap<readonly DeskBot[], AliasEntry[]>();

export function buildAliasTable(roster: readonly DeskBot[] = BOTS): AliasEntry[] {
  const hit = cache.get(roster);
  if (hit) return hit;
  const map = new Map<string, Set<string>>();
  const add = (raw: string, id: string): void => {
    const a = norm(raw);
    if (!a) return;
    let set = map.get(a);
    if (!set) {
      set = new Set<string>();
      map.set(a, set);
    }
    set.add(id);
  };
  for (const bot of roster) {
    const parts = bot.name.split(/\s+-\s+/);
    const persona = parts[0] ?? bot.name;
    const role = parts[1];
    const names = [bot.name, persona, bot.wakePhrase, ...(role ? [role] : [])];
    const tokens = new Set<string>();
    for (const nm of names) {
      add(nm, bot.id);
      add(core(nm), bot.id);
      for (const t of core(nm).split(" ")) if (t) tokens.add(t);
    }
    for (const a of bot.aliases) add(a, bot.id);
    for (const t of tokens) {
      add(t, bot.id);
      for (const title of TITLES) add(`${title} ${t}`, bot.id);
    }
  }
  const have = new Set(roster.map((b) => b.id));
  for (const [alias, id] of Object.entries(HAND_ALIASES)) if (have.has(id)) add(alias, id);
  const table = Array.from(map, ([alias, ids]) => ({
    alias,
    ids: Array.from(ids),
    codes: doubleMetaphone(alias),
  }));
  cache.set(roster, table);
  return table;
}

// ---------------------------------------------------------------- matching

/** Normalized phrase plus progressively de-titled variants ("the professor" -> "professor"). */
function variantsOf(phrase: string): string[] {
  const out: string[] = [];
  let t = norm(phrase);
  while (t) {
    out.push(t);
    const words = t.split(" ");
    if (words.length < 2 || !LEAD_STRIP.has(words[0] ?? "")) break;
    t = words.slice(1).join(" ");
  }
  return out;
}

function scoreAlias(v: string, codes: readonly string[], e: AliasEntry): number {
  if (v === e.alias) return 1;
  const j = jaroWinkler(v, e.alias);
  return phoneticMatch(codes, e.codes) ? Math.max(j, PHONETIC_SCORE) : j;
}

export function matchTransferTarget(phrase: string, roster: readonly DeskBot[] = BOTS): TargetMatch {
  const vs = variantsOf(phrase).map((v) => ({ v, codes: doubleMetaphone(v) }));
  if (!vs.length) return { kind: "none" };
  const best = new Map<string, { score: number; alias: string }>();
  for (const e of buildAliasTable(roster)) {
    let s = 0;
    for (const x of vs) s = Math.max(s, scoreAlias(x.v, x.codes, e));
    if (s < MIN_KEEP) continue;
    for (const id of e.ids) {
      const cur = best.get(id);
      if (!cur || s > cur.score) best.set(id, { score: s, alias: e.alias });
    }
  }
  const names = new Map(roster.map((b) => [b.id, b.name] as const));
  const ranked = Array.from(best, ([botId, r]) => ({
    botId,
    botName: names.get(botId) ?? botId,
    score: r.score,
    alias: r.alias,
  })).sort((a, b) => b.score - a.score || a.botName.localeCompare(b.botName));
  const top = ranked[0];
  if (!top) return { kind: "none" };
  const cand = (r: { botId: string; botName: string; score: number }): TargetCandidate => ({
    botId: r.botId,
    botName: r.botName,
    score: r.score,
  });
  const won = (r: typeof top): TargetMatch => ({ ...cand(r), kind: "match", matchedAlias: r.alias });

  const exact = ranked.filter((r) => r.score >= 1);
  if (exact.length > 1) return { kind: "tie", candidates: exact.map(cand) };
  if (exact.length === 1) return won(top);

  if (top.score < MATCH_THRESHOLD) return { kind: "none" };
  const close = ranked.filter((r) => r.score >= MATCH_THRESHOLD && top.score - r.score < TIE_MARGIN - EPS);
  if (close.length > 1) return { kind: "tie", candidates: close.map(cand) };
  const runner = ranked[1];
  if (runner && top.score - runner.score < TIE_MARGIN - EPS) return { kind: "none" }; // ambiguous but no real tie
  return won(top);
}

// ---------------------------------------------------------------- explicit command parsing

const FILLER = /^(?:hey|ok|okay|please|can you|could you|would you|now|alright|so|um)\b\s*/;
const TRAILING = /(?: (?:please|now|thanks|thank you|for me))+$/;
const LEAD = new RegExp(
  "^(?:" +
    [
      "transfer(?: me)?(?: back| over)? (?:to|into)",
      "transfer (?:media|me (?:2|two))", // ASR manglings of "transfer me to"
      "switch(?: me)?(?: back| over)? to",
      "put me through to",
      "patch me through to",
      "connect me(?: back)? (?:to|with)",
      "send me(?: back| over)? to",
      "hand me (?:off|over) to",
      "go to",
      "let me (?:talk|speak) to",
    ].join("|") +
    ") (.+)$",
);
const PUT_ON = /^put (.+?) on$/;

export function parseExplicitTransferCommand(
  transcript: string,
  roster: readonly DeskBot[] = BOTS,
): TransferCommand {
  let t = norm(transcript);
  while (FILLER.test(t)) t = t.replace(FILLER, "");
  t = t.replace(TRAILING, "");
  const target = (LEAD.exec(t) ?? PUT_ON.exec(t))?.[1];
  if (!target || target.split(" ").length > MAX_TARGET_WORDS) return { kind: "none" };
  const r = matchTransferTarget(target, roster);
  if (r.kind === "match") return { kind: "transfer", botId: r.botId, botName: r.botName, score: r.score };
  if (r.kind === "tie") {
    const list = r.candidates.slice(0, 4).map((c) => c.botName);
    const last = list.pop();
    const question = `Which one did you mean: ${list.length ? `${list.join(", ")} or ` : ""}${last ?? ""}?`;
    return { kind: "tie", candidates: r.candidates, question };
  }
  return { kind: "none" };
}
