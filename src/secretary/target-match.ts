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
 *   Partial-name rule: a runner-up that matched only a piece of a multi-word name ("home" of "Home Assistant") is
 *   dropped from the contest when the best matched a whole name and leads it by >= PARTIAL_MARGIN ("Homar" -> Homer).
 *
 * parseExplicitTransferCommand and the utterance debouncer share findTransferLead + resolveLooseTarget: a lead verb
 * (after fillers or "Popp Bot,") plus a loose name. Weak leads (call, go to, talk to) need a bot name right away.
 *
 * Fix36 item 4 (strict transfer phrases only): a transfer fires ONLY on a real imperative transfer phrase followed
 * cleanly by a bot name. There is no sound-alike "garbled lead" matching any more ("transformer" never transfers).
 * Discussion about transfers (list words, "phrasing", "when I say ...", quoted phrases, "phone call with Marge")
 * never dispatches, and common words such as "call" never fuzzy-match a bot name (call != Carl).
 */
import { BOTS } from "../bots/map";

/** Minimal roster entry: a DeskBot or the debouncer's RosterEntry both fit. */
export type MatchBot = { id: string; name: string; wakePhrase?: string; aliases?: readonly string[] };
type DeskBot = MatchBot;

export const MATCH_THRESHOLD = 0.84; // minimum score to auto-match
export const TIE_MARGIN = 0.06; // best must beat the runner-up by this much, else tie or none
export const PARTIAL_MARGIN = 0.04; // smaller lead that is enough when the runner-up only matched part of a multi-word name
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
 * NOTE "accountant" names two bots on purpose (HAND_MULTI below): it ties and the secretary asks which one.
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
  bamboo: "bambu",
  bambo: "bambu",
  "bam boo": "bambu",
  "bamboo assistant": "bambu",
  "bambu assistant": "bambu",
  "bamboo assistant printer one": "bambu",
  "bambu assistant printer one": "bambu",
  lawyer: "lionel",
  margie: "marge",
  apoo: "apu",
};

/** Aliases that name several bots on purpose: they tie, and the secretary asks which one. */
export const HAND_MULTI: Record<string, readonly string[]> = {
  accountant: ["lisa", "kirk"],
  accountants: ["lisa", "kirk"],
};

const STOP = new Set(["the", "a", "mr", "ms", "miss", "mrs", "dr", "bot", "my"]);
const TITLES = ["mr", "miss", "ms", "dr", "professor", "chief", "mayor", "reverend"];
const LEAD_STRIP = new Set(["the", "my", "mr", "miss", "ms", "mrs", "dr", "professor"]);

const norm = (s: string): string =>
  s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const core = (s: string): string =>
  norm(s).split(" ").filter((t) => t && !STOP.has(t)).join(" ");

/** True when alias is only a piece of a multi-word persona name: "home" of "Home Assistant" (not "claude" of "Claude - Consultant"). */
const isPartialAlias = (alias: string, botName: string): boolean => {
  const persona = core(botName.split(/\s+-\s+/)[0] ?? botName);
  return persona.includes(" ") && alias !== persona && ` ${persona} `.includes(` ${alias} `);
};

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
    const names = [bot.name, persona, bot.wakePhrase ?? "", ...(role ? [role] : [])];
    const tokens = new Set<string>();
    for (const nm of names) {
      add(nm, bot.id);
      add(core(nm), bot.id);
      for (const t of core(nm).split(" ")) if (t) tokens.add(t);
    }
    for (const a of bot.aliases ?? []) add(a, bot.id);
    for (const t of tokens) {
      add(t, bot.id);
      for (const title of TITLES) add(`${title} ${t}`, bot.id);
    }
  }
  const have = new Set(roster.map((b) => b.id));
  for (const [alias, id] of Object.entries(HAND_ALIASES)) if (have.has(id)) add(alias, id);
  for (const [alias, ids] of Object.entries(HAND_MULTI)) for (const id of ids) if (have.has(id)) add(alias, id);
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
  // A runner-up that matched only a piece of a multi-word name ("home" of "Home Assistant") is not a real rival
  // when the best matched a whole name and leads it by PARTIAL_MARGIN. Everything else is judged as before.
  const partialLoser = (r: typeof top): boolean =>
    r !== top &&
    top.score - r.score >= PARTIAL_MARGIN - EPS &&
    !isPartialAlias(top.alias, names.get(top.botId) ?? "") &&
    isPartialAlias(r.alias, names.get(r.botId) ?? "");
  const contenders = ranked.filter((r) => !partialLoser(r));
  const close = contenders.filter((r) => r.score >= MATCH_THRESHOLD && top.score - r.score < TIE_MARGIN - EPS);
  if (close.length > 1) return { kind: "tie", candidates: close.map(cand) };
  const runner = contenders[1];
  if (runner && top.score - runner.score < TIE_MARGIN - EPS) return { kind: "none" }; // ambiguous but no real tie
  return won(top);
}

// ---------------------------------------------------------------- loose target resolution

/** Words that carry no name: "the lawyer guy Hutz" -> "lawyer hutz". */
const DROP = new Set(["the", "my", "uh", "um", "er", "ah", "please", "over", "guy", "a", "an", "to", "now", "thanks"]);
const LOOSE_TOKENS = 6; // only the first tokens of a tail are searched
const WEAK_MIN_SCORE = 0.9; // fuzzy floor after a weak lead ("call", "go to", "talk to", ...)

/**
 * Ordinary words that must never FUZZY-match a bot name ("call" is not "Carl"). They can still match when they are
 * an exact alias. A span made only of these words is never a fuzzy hit.
 */
const NO_FUZZY = new Set([
  "call", "calls", "called", "calling", "caller", "phone", "last", "next", "first", "voice", "line", "hold",
  "transfer", "transfers", "transferred", "transferring", "transform", "transformer", "transformers", "translate",
  "phrase", "phrases", "phrasing", "word", "words", "wording", "name", "names", "command", "commands", "bot", "bots",
  "like", "then", "them", "this", "that", "with", "back", "through", "switch", "send", "put", "hand", "connect",
  "talk", "speak", "open", "tell", "said", "say", "says", "instead",
]);
const allCommon = (span: string): boolean => span.split(" ").every((w) => NO_FUZZY.has(w));

export interface LooseOptions {
  fuzzy?: boolean; // false: exact alias hits only (partials, bot speech)
  maxStart?: number; // a hit must begin within this many tokens (default 2)
  minScore?: number; // fuzzy hits need at least this score (default MATCH_THRESHOLD)
  skip?: ReadonlySet<string>; // bot ids to ignore
}

interface Hit {
  botId: string;
  botName: string;
  score: number;
  alias: string;
  s: number;
  l: number;
}

/**
 * Find the bot a loose phrase names ("the lawyer guy Hutz", "Bamboo Assistant, the printer one").
 * Every span of up to MAX_TARGET_WORDS tokens goes through matchTransferTarget. Single-bot hits beat ties;
 * exact beats fuzzy, then the longer span, then the better score, then the earlier one.
 */
export function resolveLooseTarget(
  phrase: string,
  roster: readonly DeskBot[] = BOTS,
  opts: LooseOptions = {},
): TargetMatch {
  const { fuzzy = true, maxStart = 2, minScore = MATCH_THRESHOLD, skip } = opts;
  const toks = norm(phrase)
    .split(" ")
    .filter((t) => t && !DROP.has(t))
    .slice(0, LOOSE_TOKENS);
  const ok = (score: number, span: string, alias?: string): boolean =>
    score >= 1 ||
    (fuzzy &&
      score >= minScore &&
      span.length >= 4 &&
      !allCommon(span) && // "call" must never fuzzy-match "Carl"
      // Phonetic hits (score 0.9) need real spelling similarity too ("qwerty" ~ "crowd"), checked on every de-titled variant ("miss hoovr" -> "hoovr").
      (!alias || variantsOf(span).some((v) => jaroWinkler(v, alias) >= (v.includes(" ") ? 0.88 : 0.8))));
  const hits: Hit[] = [];
  const ties: { candidates: TargetCandidate[]; s: number; l: number }[] = [];
  for (let s = 0; s < toks.length && s <= maxStart; s++) {
    for (let l = 1; l <= Math.min(MAX_TARGET_WORDS, toks.length - s); l++) {
      const span = toks.slice(s, s + l).join(" ");
      const r = matchTransferTarget(span, roster);
      if (r.kind === "match") {
        if (skip?.has(r.botId) || !ok(r.score, span, r.matchedAlias)) continue;
        hits.push({ botId: r.botId, botName: r.botName, score: r.score, alias: r.matchedAlias, s, l });
      } else if (r.kind === "tie") {
        const cs = r.candidates.filter((c) => !skip?.has(c.botId));
        const c0 = cs[0];
        if (!c0 || !ok(c0.score, span)) continue;
        if (cs.length === 1) hits.push({ ...c0, alias: span, s, l });
        else ties.push({ candidates: cs, s, l });
      }
    }
  }
  hits.sort(
    (x, y) => Number(y.score >= 1) - Number(x.score >= 1) || y.l - x.l || y.score - x.score || x.s - y.s,
  );
  const h = hits[0];
  if (h) return { kind: "match", botId: h.botId, botName: h.botName, score: h.score, matchedAlias: h.alias };
  ties.sort((x, y) => y.l - x.l || x.s - y.s);
  const t = ties[0];
  return t ? { kind: "tie", candidates: t.candidates } : { kind: "none" };
}

// ---------------------------------------------------------------- transfer leads

export interface TransferLead {
  lead: string;
  tail: string; // normalized text after the lead
  weak: boolean; // "call", "go to", "talk to", ...: counts only when a plausible bot name follows right away
}

const STRONG = [
  "transfer(?: me)?(?: back| over)? (?:to|into)",
  "(?:do|make) (?:a|the) transfer(?: me)?(?: back| over)? (?:to|into)", // "let's do a transfer to Smithers"
  "transfer (?:media|me (?:2|two))", // ASR manglings of "transfer me to"
  "transfer me",
  "switch(?: me)?(?: back| over)? to",
  "send me(?: (?:back|over|through))* (?:to|into)",
  "send me through",
  "put me through(?: to)?",
  "patch me through(?: to)?",
  "hand me (?:(?:off|over) )?to",
  "get me(?: back)?(?: to)?",
  "connect me(?: back)? (?:to|with)",
  "let me (?:talk|speak) (?:to|with)",
].join("|");
const WEAK = ["send to", "through to", "(?:talk|speak) (?:to|with)", "call", "go to", "open"].join("|");
const HEAD = new RegExp(
  "^(?:(?:hey|hi|ok|okay|yeah|yes|well|so|um|uh|er|please|now|then|and|just|alright|can you|could you|would you|will you" +
    "|go ahead and|lets|let us|i (?:want|need|would like)(?: you)? to|i wanna|id like(?: you)? to|popp ?bot|pop ?bot|grok bot(?: bot)?)\\b\\s*)+",
);
const TRAILING = /(?: (?:please|now|thanks|thank you|for me))+$/;
const MESSAGE_HEAD = /^(?:message|tell|ask|text|email|dm|notify|ping|remind|say|send a message)\b/;
const PUT_ON = /^put (.+?) on$/;
/** Leads a person says but a bot also says about itself ("transferring you to X"): matched at the start only, never mid-sentence. */
const ANCHORED_ONLY = [
  "transfer(?:ring)? you(?: back| over)? (?:to|into)",
  "transferring(?: me)?(?: back| over)? (?:to|into)",
  "transform(?:ing)?(?: me| you)?(?: back| over)? (?:to|into)",
].join("|");
const ANCHORED_STRONG = new RegExp(`^(${STRONG}|${ANCHORED_ONLY})(?: (.*))?$`);
const ANCHORED_WEAK = new RegExp(`^(${WEAK})(?: (.*))?$`);
/** "Can you transfer me to Claude?": STT adds the "?" to a polite request, so it does not make it a question. */
const POLITE_HEAD = /^(?:(?:hey|hi|ok|okay|please|so|well|and|now|then|popp ?bot|pop ?bot) )*(?:can|could|would|will) you /;

/**
 * Strictness guards (fix36). A tail that holds list / discussion / meta words is talk ABOUT transfers, not a command:
 * "put me through, or call, or transfer, and then the bot name". Matched on " tail " (normalized, space padded).
 */
const DISCUSS_TAIL =
  / (?:or|like|instead|phrasing|phrases?|words?|wording|commands?|says?|said|saying|means?|examples?|quotes?|quoted|and then|bot names?) /;
/** Discussion wording in the few words BEFORE a mid-sentence lead ("for phrasing like", "the phrase", "quote", "or"). */
const DISCUSS_BEFORE =
  /(?:^| )(?:phrasing|phrases?|words?|wording|commands?|examples?|quotes?|quoted|says?|said|saying|means?)(?: |$)|(?:^| )(?:like|or|instead|than|such as)$/;
/** A weak lead followed by one of these is not a bot name ("call with Marge", "call me back", "call is over"). */
const WEAK_BAD_START = new Set([
  "with", "for", "about", "from", "was", "is", "are", "were", "be", "that", "which", "and", "or", "in", "on", "at",
  "of", "by", "as", "when", "if", "because", "but", "so", "then", "me", "us", "you", "him", "her", "them", "it",
  "back", "again", "later", "this", "these", "those", "there", "here",
]);
const tailIsDiscussion = (tail: string): boolean => !!tail && DISCUSS_TAIL.test(` ${tail} `);
/** True when a found lead may dispatch: no discussion words in its tail, and a weak lead is not followed by a function word. */
function leadAllowed(l: TransferLead): boolean {
  if (tailIsDiscussion(l.tail)) return false;
  if (l.weak && WEAK_BAD_START.has(l.tail.split(" ")[0] ?? "")) return false;
  return true;
}

/**
 * The transfer lead in an utterance, after fillers and an address like "Popp Bot,". Message verbs never lead.
 * anywhere=true also finds a strong lead mid-sentence (the partial-utterance debouncer); weak leads must start the line.
 * A lead whose tail is discussion/list wording, or a mid-sentence lead preceded by question/narration/discussion
 * wording, is not a lead at all.
 */
export function findTransferLead(raw: string, anywhere = false): TransferLead | null {
  const t = norm(raw).replace(HEAD, "").replace(TRAILING, "");
  if (!t || MESSAGE_HEAD.test(t)) return null;
  // A bot's question ("Do you want me to transfer to Claude?") is never a transfer command. A polite request
  // ("Can you transfer me to Claude?") is not one: STT adds the "?", so a polite head waives it for anchored leads.
  const asked = /\?\s*$/.test(raw) && (anywhere || !POLITE_HEAD.test(norm(raw)));
  if (asked || QUESTION_HEAD.test(t)) return null;
  const pick = (m: RegExpExecArray | null, weak: boolean): TransferLead | null =>
    m ? { lead: m[1] ?? "", tail: (m[2] ?? "").trim(), weak } : null;
  const put = PUT_ON.exec(t);
  const anchored =
    pick(ANCHORED_STRONG.exec(t), false) ??
    pick(ANCHORED_WEAK.exec(t), true) ??
    (put ? { lead: "put on", tail: put[1] ?? "", weak: false } : null);
  if (anchored) return leadAllowed(anchored) ? anchored : null;
  if (!anywhere) return null;
  const re = new RegExp(`(?:^| )(${STRONG})(?= |$)`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) {
    const before = t.slice(0, m.index).split(" ").filter(Boolean).slice(-6).join(" ");
    if (midBlocked(before)) continue;
    const lead: TransferLead = { lead: m[1] ?? "", tail: t.slice(m.index + m[0].length).trim(), weak: false };
    if (leadAllowed(lead)) return lead;
  }
  return null;
}

/** Resolve a lead's tail. Weak leads accept only a bot named right away, with a stricter fuzzy floor. */
export function resolveLeadTarget(
  lead: TransferLead,
  roster: readonly DeskBot[] = BOTS,
  opts: LooseOptions = {},
): TargetMatch {
  return resolveLooseTarget(lead.tail, roster, lead.weak ? { ...opts, maxStart: 0, minScore: WEAK_MIN_SCORE } : opts);
}

const QUESTION_HEAD = /^(?:you|want me|do you|did you|are you|shall i|should i)\b/;

/**
 * REMOVED from the transfer path (fix36 item 4). The old Double Metaphone "sounds like transfer" matcher let words
 * such as "transformer" start a transfer. Only real imperative transfer phrases (findTransferLead,
 * parseMidSentenceTransfer) dispatch now. This stub is kept only so existing imports still compile; it never
 * returns a lead.
 * @deprecated always returns null.
 */
export function findGarbledLead(_raw: string, _roster: readonly DeskBot[] = BOTS): TransferLead | null {
  return null;
}

const sameTok = (a: string, b: string): boolean =>
  a === b || (a.length >= 4 && b.length >= 4 && (jaroWinkler(a, b) >= 0.88 || phoneticMatch(doubleMetaphone(a), doubleMetaphone(b))));

/**
 * The bot a bare FULL roster label names ("Mr. Smithers, Personal Assistant", "Claude - Programmer"), or null.
 * Only "Name - Role" labels count (a bare short name is not a full label). Titles are optional, STT misspellings are
 * allowed token by token, and the label must match exactly one bot.
 */
const LABEL_ROLE_WORDS = new Set([
  "assistant", "personal", "teacher", "programmer", "consultant", "designer", "editor", "technology", "drafter",
  "ebay", "main", "manager", "scout", "support", "bot", "printer", "lawyer", "accountant", "video", "writer",
]);

export function fullRosterLabel(text: string, roster: readonly DeskBot[] = BOTS): string | null {
  // "<Bot>, <Role> filled me in" names the PREVIOUS bot, and a question is never a label request.
  if (/\bfilled (?:me|you|us) in\b|\?\s*$/.test(text.toLowerCase())) return null;
  const t = core(text).split(" ").filter(Boolean);
  if (t.length < 2) return null;
  const hand = t.length >= 3 ? HAND_ALIASES[t.join(" ")] : undefined;
  if (hand && roster.some((b) => b.id === hand)) return hand;
  const hits = new Set<string>();
  // Sidebar labels "<Name> - <Role>" ("Mr. Smithers - Personal Assistant") whose roster name has no role.
  for (let k = 1; k < t.length; k++) {
    const head = t.slice(0, k).join(" ");
    const tail = t.slice(k);
    // The whole tail must be role words: "Lisa, I need an accountant" is a sentence, not a label.
    if (!tail.every((w) => LABEL_ROLE_WORDS.has(w))) continue;
    const r = matchTransferTarget(head, roster);
    if (r.kind === "match" && r.score >= 1) hits.add(r.botId);
  }
  for (const bot of roster) {
    if (!/\s[-\u2013\u2014]\s/.test(bot.name)) continue;
    const l = core(bot.name).split(" ").filter(Boolean);
    if (l.length === t.length && l.every((w, i) => sameTok(w, t[i] ?? ""))) hits.add(bot.id);
  }
  return hits.size === 1 ? ([...hits][0] ?? null) : null;
}

function parseAnchoredTransfer(
  transcript: string,
  roster: readonly DeskBot[] = BOTS,
): TransferCommand {
  const lead = findTransferLead(transcript);
  if (!lead) {
    // No lead verb: a bare full roster label ("Mr. Smithers, Personal Assistant") names its bot.
    const id = fullRosterLabel(transcript, roster);
    const bot = id ? roster.find((b) => b.id === id) : undefined;
    return bot ? { kind: "transfer", botId: bot.id, botName: bot.name, score: 1 } : { kind: "none" };
  }
  if (!lead.tail) return { kind: "none" };
  const r = resolveLeadTarget(lead, roster);
  if (r.kind === "match") return { kind: "transfer", botId: r.botId, botName: r.botName, score: r.score };
  // A weak lead ("call ...") asks only when the tie is an exact alias such as "accountant".
  if (r.kind === "tie" && (!lead.weak || (r.candidates[0]?.score ?? 0) >= 1)) {
    const list = r.candidates.slice(0, 4).map((c) => c.botName);
    const last = list.pop();
    const question = `Which one did you mean: ${list.length ? `${list.join(", ")} or ` : ""}${last ?? ""}?`;
    return { kind: "tie", candidates: r.candidates, question };
  }
  return { kind: "none" };
}

/**
 * An explicit transfer command: an anchored lead ("send me to Homer", fillers and "Popp Bot," allowed) or, failing
 * that, a strong phrase mid-sentence (parseMidSentenceTransfer).
 */
export function parseExplicitTransferCommand(
  transcript: string,
  roster: readonly DeskBot[] = BOTS,
): TransferCommand {
  const anchored = parseAnchoredTransfer(transcript, roster);
  return anchored.kind === "none" ? parseMidSentenceTransfer(transcript, roster) : anchored;
}

/**
 * Strong phrases accepted mid-sentence on a live call ("No, I'm just showing them the app. Send me back to PopBot.").
 * Only "me" forms: "transferring you to" / "I'll send you to" is a bot narrating, never Jamie asking. Bare "back to" and
 * "go back to" are ordinary speech ("I'll get back to you"), so they count only when an EXACT roster name follows.
 * A bare "call" is never a mid-sentence lead ("phone call with Marge", "or call").
 */
const MID_LEADS = [
  "send me(?: (?:back|over|through))* (?:to|into)",
  "transfer me(?: back| over)? (?:to|into)",
  "(?:do|make) (?:a|the) transfer(?: me)?(?: back| over)? (?:to|into)",
  "switch me(?: back| over)? to",
  "put me through to",
  "patch me through to",
  "connect me(?: back)? (?:to|with)",
  "go back to",
  "back to",
].join("|");
/** Question or narration wording in the few words before the lead ("do you want me to", "when I say", "I'm going to"). */
const MID_BLOCK =
  /(?:^| )(?:(?:can|could|would|will|should|shall|do|does|did|are|is|am) (?:you|i|we|they|he|she)|(?:want|wants|like|need) me to|(?:i|you|we|they|he|she|to|will|would|can|could) (?:say|said|says|saying|tell|told|ask|asked|asking|telling)|going to|gonna|about to|ill|i will|we will|trying to)(?: |$)/;
/** A lead right after "you/him/her/them/us" is about someone else ("transferring you back to Claude"). */
const MID_BLOCK_END = /(?:^| )(?:you|him|her|them|us)$/;
const MID_SENTENCE = /[^.!?;\n]+[.!?;]*/g;

/** The words before a mid-sentence lead make it a question, narration, or talk about transfer phrases. */
function midBlocked(before: string): boolean {
  return MID_BLOCK.test(before) || MID_BLOCK_END.test(before) || DISCUSS_BEFORE.test(before);
}

/** A strong transfer phrase anywhere in the line (fix34). Questions, narration, discussion and ties never dispatch. */
export function parseMidSentenceTransfer(raw: string, roster: readonly DeskBot[] = BOTS): TransferCommand {
  const sentences = raw.replace(/\b(mr|mrs|ms|dr|prof)\./gi, "$1").match(MID_SENTENCE) ?? [];
  for (const sentence of sentences) {
    if (sentence.includes("?")) continue; // a question, even a polite one, never moves a call mid-sentence
    if (/["\u201c\u201d]/.test(sentence)) continue; // a quoted phrase is being talked about, not said
    const t = norm(sentence).replace(HEAD, "").replace(TRAILING, "");
    if (!t || MESSAGE_HEAD.test(t) || QUESTION_HEAD.test(t)) continue;
    const re = new RegExp(`(?:^| )(${MID_LEADS})(?= |$)`, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(t)) !== null) {
      const before = t.slice(0, m.index).split(" ").filter(Boolean).slice(-6).join(" ");
      if (midBlocked(before)) continue;
      const tail = t.slice(m.index + m[0].length).trim();
      if (!tail || tailIsDiscussion(tail)) continue;
      const strict = m[1] === "back to" || m[1] === "go back to";
      const r = resolveLooseTarget(tail, roster, strict ? { fuzzy: false, maxStart: 0 } : { maxStart: 0 });
      if (r.kind !== "match") continue;
      // bare "back to": the name must be (nearly) all that is left ("back to Claude"), not a sentence that starts with one
      const words = tail.split(" ").filter((w) => w && !DROP.has(w)).length;
      if (strict && words > r.matchedAlias.split(" ").length + 1) continue;
      return { kind: "transfer", botId: r.botId, botName: r.botName, score: r.score };
    }
  }
  return { kind: "none" };
}

export interface LiveLineRoute {
  cmd: TransferCommand;
  /** none: no transfer. anchored: lead at the start. bare-label: a full roster label. mid-sentence: fix34. */
  via: "none" | "anchored" | "bare-label" | "mid-sentence";
  /** The line looks like bot speech/echo (and is not an anchored command): it must not move the call, and it is no wake. */
  ignoredBot: boolean;
}

/** The live-call transfer decision as a pure function (liveCallCommand in useSecretary). botSpeech is asked lazily. */
export function liveLineRoute(text: string, botSpeech: () => boolean, roster: readonly DeskBot[] = BOTS): LiveLineRoute {
  const anchored = parseAnchoredTransfer(text, roster);
  const cmd = anchored.kind === "none" ? parseMidSentenceTransfer(text, roster) : anchored;
  let via: LiveLineRoute["via"] = "none";
  if (cmd.kind !== "none") via = anchored.kind === "none" ? "mid-sentence" : findTransferLead(text) ? "anchored" : "bare-label";
  return { cmd, via, ignoredBot: cmd.kind === "transfer" && via !== "anchored" && botSpeech() };
}

const SPLIT_MAX_TOKENS = 4; // a name after a bare lead is short ("Claude", "Mr. Smithers Personal Assistant")
/** Short replies that are never a bot name, so they never count as a missed transfer target. */
const SPLIT_CHATTER = new Set([
  "yes", "yeah", "yep", "yup", "no", "nope", "okay", "ok", "hello", "hi", "hey", "thanks", "thank", "stop", "wait",
  "cancel", "never", "mind", "nothing", "sorry", "right", "sure", "well", "what", "who", "why", "how", "oh", "hmm",
  "huh", "you", "this", "that", "there", "here", "again", "sir", "please",
]);

export type SplitTarget =
  | { kind: "match"; botId: string; botName: string; score: number }
  | { kind: "tie"; candidates: TargetCandidate[] }
  | { kind: "unknown"; tail: string }
  | { kind: "filler" }
  | { kind: "none" };

/**
 * The name half of a transfer split across two finals ("Okay, let's transfer to" ... "Amazon"). Call it only on a
 * user final heard shortly after a bare lead. Fillers (um, uh, the) are dropped. A short reply that is the name of
 * exactly one roster bot is a match; a one or two word name-like reply naming nobody is "unknown" (log it, never ask);
 * "filler" means nothing but fillers (keep waiting); a longer reply, a question or a message line is "none".
 */
export function resolveSplitTarget(raw: string, roster: readonly DeskBot[] = BOTS): SplitTarget {
  const toks = norm(raw).split(" ").filter((t) => t && !DROP.has(t));
  if (!toks.length) return { kind: "filler" };
  if (/\?\s*$/.test(raw) || MESSAGE_HEAD.test(toks.join(" ")) || toks.length > SPLIT_MAX_TOKENS) return { kind: "none" };
  const r = resolveLooseTarget(raw, roster, { maxStart: 0 });
  if (r.kind === "match") {
    // The whole reply must be the name ("Claude"), not a sentence that starts with one ("Claude is slow").
    return r.matchedAlias.split(" ").length >= toks.length - 1 ? { kind: "match", botId: r.botId, botName: r.botName, score: r.score } : { kind: "none" };
  }
  if (r.kind === "tie") return toks.length <= 2 ? { kind: "tie", candidates: r.candidates } : { kind: "none" };
  const nameLike = toks.length <= 2 && toks.every((t) => /^[a-z]{3,}$/.test(t) && !SPLIT_CHATTER.has(t));
  return nameLike ? { kind: "unknown", tail: toks.join(" ") } : { kind: "none" };
}
