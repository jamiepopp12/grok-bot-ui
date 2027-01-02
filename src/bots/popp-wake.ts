import { speechWords } from "../core/fuzzy";

/** The name can sit after a clipped onset. Five words dropped "Hello PopBot" in "roof, so that sucks. Hello PopBot." */
export const NAME_WINDOW = 12;
/** A name score at or above this wakes. */
export const WAKE_SCORE = 0.82;
/** Below a wake, but close enough to remember for a follow-up. */
export const NEAR_SCORE = 0.45;
/** How long a near-miss stays relevant. */
export const NEAR_MISS_MS = 12_000;

/*
 * Explicit word sets. There is no edit-distance or metaphone wildcard any more:
 * a word either appears in a set below or it cannot be part of the name.
 */

const GREETINGS = new Set(["hello", "hey", "hi", "hiya", "yo"]);
/** "ok popp" counts as a greeting for the bare name, but only at the start of the line. */
const OK_WORDS = new Set(["ok", "okay"]);
/** Words that may sit in front of a weak pair and still count as "addressing" the bot. */
const LEAD_WORDS = new Set([...GREETINGS, "ok", "okay", "oh", "you", "uh", "um", "hmm"]);
/** Whisper puts these between "pop" and "bot" ("pop-a-bot"). */
const MID_FILLER = new Set(["a", "uh", "um"]);

/** "pop" and "popp" are the real name. */
const POP_HEADS = new Set(["pop", "popp"]);
/** Whisper mishears of "bot" that only count straight after pop/popp ("pop pod", "pop bod"). */
const POP_MISHEAR_TAILS = new Set(["pod", "bod"]);
/**
 * First word of a two-word name. Pop spellings plus the Whisper mishears Jamie gets:
 * poppa/pappa/papa (the "pa" onset), hop/top/hot (clipped p), pup/pub/bob/bop (vowel/stop swaps).
 */
const STRONG_HEADS = new Set([
  "pop",
  "popp",
  "poppa",
  "pappa",
  "papa",
  "pa",
  "hop",
  "top",
  "hot",
  "pup",
  "pub",
  "bob",
  "bop",
]);
const BOT_TAILS = new Set(["bot", "bott"]);
/** "flop"/"flap" are what Whisper made of "bot", but only after pop/popp. */
const FLOP_TAILS = new Set(["flop", "flap"]);

/**
 * Pairs that are also ordinary English ("hot pot", "top spot", "pop on", "pop but").
 * They wake only at the start of the line or after a greeting / "you", and not when a
 * noun phrase follows.
 */
const WEAK_PAIRS = new Map<string, Set<string>>([
  ["pop", new Set(["on", "but", "pot"])],
  ["popp", new Set(["on", "but", "pot"])],
  ["hot", new Set(["pot"])],
  ["top", new Set(["spot"])],
]);

/** Next word after a weak pair that means it was ordinary English, not the name. */
const TAIL_BLOCK = new Set([
  "the", "a", "an", "my", "your", "his", "her", "our", "their", "this", "that", "these", "those", "some",
  "to", "for", "in", "on", "at", "of", "with", "by", "from", "into", "over", "up", "off", "out",
  "not", "is", "was", "place", "restaurant", "recipe", "dinner", "lunch",
]);
/** Extra nouns that follow "pop" in normal speech. Only used for "hello pop". */
const GREET_POP_BLOCK = new Set([
  "art", "star", "stars", "music", "corn", "culture", "song", "songs", "bottle", "quiz", "tart", "tarts", "rocks",
]);
/** Extra nouns that follow "poppy" in normal speech. Only used for "hello poppy". */
const GREET_POPPY_BLOCK = new Set([...GREET_POP_BLOCK, "seed", "seeds", "field", "fields", "flower", "flowers"]);
/** Nouns that follow "hotpot" in ordinary speech. Only used by the hotpot form. */
const ORDINARY_NOUNS = new Set([
  "ad", "ads", "window", "windows", "menu", "menus", "blocker", "store", "stores", "shop", "shops",
  "book", "books", "tent", "tents", "notification", "notifications", "sale", "sales", "card", "cards",
  "message", "messages", "dialog", "box", "banner", "kitchen", "night", "party", "soup", "broth", "sauce", "base",
]);

/**
 * Glued single tokens (Whisper dropped the space or hyphen).
 * weak = needs the weak-pair position rule.
 * strict = (weak only) the next word must also not be in ORDINARY_NOUNS.
 */
const GLUED = new Map<string, { score: number; weak: boolean; strict?: boolean }>([
  ["popbot", { score: 1, weak: false }],
  ["poppbot", { score: 1, weak: false }],
  ["popbott", { score: 0.92, weak: false }],
  ["poppbott", { score: 0.92, weak: false }],
  ["popabot", { score: 0.9, weak: false }],
  ["poppabot", { score: 0.9, weak: false }],
  ["pappabot", { score: 0.9, weak: false }],
  ["papabot", { score: 0.9, weak: false }],
  ["hopbot", { score: 0.9, weak: false }],
  ["topbot", { score: 0.9, weak: false }],
  ["hotbot", { score: 0.9, weak: false }],
  ["pupbot", { score: 0.9, weak: false }],
  ["pubbot", { score: 0.9, weak: false }],
  ["bobbot", { score: 0.9, weak: false }],
  ["bopbot", { score: 0.9, weak: false }],
  ["popflop", { score: 0.9, weak: false }],
  ["popflap", { score: 0.9, weak: false }],
  ["ohbot", { score: 0.86, weak: false }],
  ["obot", { score: 0.86, weak: false }],
  ["topspot", { score: 0.86, weak: true }],
  // "hot pot" with the space dropped. Ordinary English, so position and tail rules apply.
  ["hotpot", { score: 0.86, weak: true, strict: true }],
  // "pop pod" glued. Not an English word, so no position rule.
  ["poppod", { score: 0.9, weak: false }],
]);

const HALLUCINATIONS = new Set([
  "you",
  "thank you",
  "thanks",
  "thanks for watching",
  "thank you for watching",
  "yeah",
  "yah",
  "yep",
  "ok",
  "okay",
  "uh",
  "um",
  "hmm",
  "haha",
  "hahaha",
  "ha ha",
  "lol",
]);

export interface WakeScore {
  score: number;
  matched: boolean;
  remainder: string;
}

/** Per-person wake line learned from voice training. Absent until he trains. */
export interface WakeTune {
  threshold?: number;
  variants?: string[];
}

interface Hit {
  score: number;
  end: number;
}

function better(best: Hit, score: number, end: number): Hit {
  if (score > best.score || (score === best.score && end > best.end)) return { score, end };
  return best;
}

/** Every word before `start` is a greeting / vocative / "you" / filler, and there are at most three. */
function leadOnly(words: string[], start: number): boolean {
  if (start > 3) return false;
  for (let k = 0; k < start; k++) {
    if (!LEAD_WORDS.has(words[k] ?? "")) return false;
  }
  return true;
}

/** The word after the name is not a determiner/preposition/noun that makes it plain English. */
function tailClear(words: string[], end: number, extra?: Set<string>): boolean {
  const next = words[end];
  if (next === undefined) return true;
  return !TAIL_BLOCK.has(next) && !(extra?.has(next) ?? false);
}

/**
 * Greeting at index i followed by a bare name ("hey popp", "hello pop", "hi poppy", "ok popp").
 * Returns 0 when there is no match.
 *
 * - Greeting at the start of the line (only lead words before it): popp 0.95, pop/poppy 0.9.
 * - Greeting later in the line: the old rule only, "hello pop"/"hello popp" at 0.86.
 * - "ok"/"okay" and "poppy" only count at the start of the line.
 */
function greetingScore(words: string[], i: number): number {
  const head = words[i] ?? "";
  const name = words[i + 1] ?? "";
  const atStart = leadOnly(words, i);
  const greeting = GREETINGS.has(head) || (OK_WORDS.has(head) && atStart);
  if (!greeting) return 0;

  if (name === "popp") {
    if (atStart) return tailClear(words, i + 2, GREET_POP_BLOCK) || !isBlockedByNoun(words, i + 2, GREET_POP_BLOCK) ? 0.95 : 0;
    return tailClear(words, i + 2, GREET_POP_BLOCK) ? 0.86 : 0;
  }
  if (name === "pop") {
    if (!tailClear(words, i + 2, GREET_POP_BLOCK)) return 0;
    return atStart ? 0.9 : 0.86;
  }
  if (name === "poppy") {
    if (!atStart || !tailClear(words, i + 2, GREET_POPPY_BLOCK)) return 0;
    return 0.9;
  }
  return 0;
}

/** True when the word at `index` is one of the plain nouns in `nouns` (ignores TAIL_BLOCK). */
function isBlockedByNoun(words: string[], index: number, nouns: Set<string>): boolean {
  const next = words[index];
  return next !== undefined && nouns.has(next);
}

function variantHit(words: string[], variants: string[]): WakeScore | null {
  const limit = Math.min(words.length, 6);
  for (const variant of variants) {
    const target = speechWords(variant);
    if (target.length < 2 || target.length > limit) continue;
    for (let i = 0; i <= Math.min(2, words.length - target.length); i++) {
      let ok = true;
      for (let j = 0; j < target.length; j++) {
        if (words[i + j] !== target[j]) ok = false;
      }
      if (!ok) continue;
      return { score: 0.95, matched: true, remainder: words.slice(i + target.length).join(" ") };
    }
  }
  return null;
}

/**
 * Name match on whole tokens only. A head word plus a tail word from the explicit
 * sets above, a glued token from GLUED, or a greeting form. The rest of the
 * line is the command.
 */
export function scorePoppWake(transcript: string, window = NAME_WINDOW, tune?: WakeTune): WakeScore {
  const words = speechWords(transcript);
  const empty = { score: 0, matched: false, remainder: "" };
  if (!words.length || isRepeatedHallucination(words)) return empty;
  const learned = variantHit(words, tune?.variants ?? []);
  if (learned) return learned;
  const threshold = tune?.threshold ?? WAKE_SCORE;
  const limit = Math.min(words.length, Math.max(1, window));
  let best: Hit = { score: 0, end: 0 };

  for (let i = 0; i < limit; i++) {
    const head = words[i] ?? "";

    // One token: "popbot", "hopbot", "topspot", "hotpot" ...
    const glued = GLUED.get(head);
    if (
      glued &&
      (!glued.weak ||
        (leadOnly(words, i) && tailClear(words, i + 1, glued.strict ? ORDINARY_NOUNS : undefined)))
    ) {
      best = better(best, glued.score, i + 1);
    }

    const next = words[i + 1];
    if (next === undefined) continue;

    // "hello pop", "hey popp", "hi poppy", "ok popp"
    const greet = greetingScore(words, i);
    if (greet > 0) best = better(best, greet, i + 2);

    // "oh bot", "up bot" (clipped onset), only near the start
    if ((head === "oh" || head === "o" || head === "up") && BOT_TAILS.has(next) && i <= 2) {
      best = better(best, head === "up" ? 0.88 : 0.86, i + 2);
    }

    // "pop pop": start of line only, never part of a 3+ loop
    if (POP_HEADS.has(head) && next === head && i <= 1 && words[i + 2] !== head && words[i - 1] !== head) {
      best = better(best, 0.86, i + 2);
    }

    // "pop pod", "pop bod": Whisper mishears of "bot" after pop/popp
    if (POP_HEADS.has(head) && POP_MISHEAR_TAILS.has(next)) {
      best = better(best, 0.9, i + 2);
    }

    // Two-word name
    if (STRONG_HEADS.has(head)) {
      const popHead = POP_HEADS.has(head);
      if (BOT_TAILS.has(next)) {
        const score = popHead ? (next === "bot" ? 1 : 0.92) : 0.9;
        best = better(best, score, i + 2);
      } else if (popHead && FLOP_TAILS.has(next)) {
        best = better(best, 0.9, i + 2);
      } else if (popHead && MID_FILLER.has(next) && BOT_TAILS.has(words[i + 2] ?? "")) {
        best = better(best, 0.94, i + 3); // "pop-a-bot"
      }
    }

    // Ambiguous English pairs: lead-in position and no noun phrase after.
    if (WEAK_PAIRS.get(head)?.has(next) && leadOnly(words, i) && tailClear(words, i + 2)) {
      best = better(best, 0.86, i + 2);
    }
  }

  return {
    score: best.score,
    matched: best.score > 0 && best.score >= threshold,
    remainder: words.slice(best.end).join(" "),
  };
}

export interface WakeStabilizerOptions {
  /** Matching partials needed inside windowMs to commit a wake. Default 2. */
  minPartials?: number;
  /** A partial at or above this score commits alone. Default 0.95. */
  highConfidence?: number;
  /** Max gap between matching partials. Default 2500 ms. */
  windowMs?: number;
}

export interface WakeStabilizerResult {
  wake: boolean;
  score: WakeScore;
  /** Matching partials counted at decision time, including this feed. */
  stableCount: number;
}

export interface WakeStabilizer {
  feed(kind: "partial" | "final", transcript: string, now: number, tune?: WakeTune): WakeStabilizerResult;
  reset(): void;
}

/**
 * Debounces streaming speech. A final that matches wakes at once. A partial wakes at
 * once only when it is a near-exact name; otherwise it needs `minPartials` matching
 * partials within `windowMs` of each other.
 */
export function createWakeStabilizer(options: WakeStabilizerOptions = {}): WakeStabilizer {
  const minPartials = Math.max(1, Math.floor(options.minPartials ?? 2));
  const highConfidence = options.highConfidence ?? 0.95;
  const windowMs = options.windowMs ?? 2500;
  let count = 0;
  let lastMatchAt = 0;

  function reset(): void {
    count = 0;
    lastMatchAt = 0;
  }

  function feed(kind: "partial" | "final", transcript: string, now: number, tune?: WakeTune): WakeStabilizerResult {
    const score = scorePoppWake(transcript, NAME_WINDOW, tune);
    if (count > 0 && now - lastMatchAt > windowMs) count = 0;

    if (kind === "final") {
      const stableCount = score.matched ? count + 1 : 0;
      reset();
      return { wake: score.matched, score, stableCount };
    }

    if (!score.matched) return { wake: false, score, stableCount: count };

    count += 1;
    lastMatchAt = now;
    const stableCount = count;
    if (score.score >= highConfidence || count >= minPartials) {
      reset();
      return { wake: true, score, stableCount };
    }
    return { wake: false, score, stableCount };
  }

  return { feed, reset };
}

export function wakeStatsLine(stats: { heard: number; hit: number; miss: number }): string {
  const rate = stats.heard ? stats.hit / stats.heard : 0;
  return `desk wake-stats heard=${stats.heard} hit=${stats.hit} miss=${stats.miss} rate=${rate.toFixed(2)}`;
}

/** Same cutoffs as the faster-whisper sidecar. Silence often comes back as "You". */
export const NO_SPEECH_MAX = 0.6;
export const AVG_LOGPROB_MIN = -1;

export function keepWhisperSegment(segment: { noSpeechProb?: number; avgLogProb?: number; text: string }): boolean {
  if ((segment.noSpeechProb ?? 0) > NO_SPEECH_MAX) return false;
  if ((segment.avgLogProb ?? 0) < AVG_LOGPROB_MIN) return false;
  return !isSilenceHallucination(segment.text);
}

/** Whisper often invents these from a quiet room. They are not a wake. */
export function isSilenceHallucination(transcript: string): boolean {
  const words = speechWords(transcript);
  if (!words.length) return true;
  const line = words.join(" ");
  if (HALLUCINATIONS.has(line)) return true;
  if (/^(ha\s*)+$/.test(line)) return true;
  if (words.length === 1 && (words[0]?.length ?? 0) <= 2) return true;
  if (isRepeatedHallucination(words)) return true;
  return false;
}

/** "pop, pop, pop" is a Whisper loop, not someone saying the name. */
export function isRepeatedHallucination(words: string[]): boolean {
  if (words.length < 3) return false;
  return words.every((word) => word === words[0]);
}

/**
 * Explicit hand-back phrases only. A bare name inside another bot's sentence
 * is not a hang-up. The live desk ignores these while a call is up.
 */
export function wantsPoppBack(transcript: string): boolean {
  const line = speechWords(transcript).join(" ");
  if (/^(?:hello |hey |hi )?(?:popp bot |pop bot )?(?:transfer (?:me )?back to (?:the )?popp bot|transfer (?:me )?to popp bot|popp bot take over)/.test(line)) {
    return true;
  }
  return false;
}

/** He is talking to Popp Bot even though the name was not recognized. */
export function addressesAsleep(transcript: string): boolean {
  const line = speechWords(transcript).join(" ");
  return (
    line.includes("can you hear me") ||
    line.includes("you can hear me") ||
    line.includes("arent you talking") ||
    line.includes("are you talking") ||
    line.includes("are you alive") ||
    line.includes("cant you talk") ||
    line.includes("volume so low")
  );
}

/** Root-mean-square of a microphone segment. Quiet noise stays under this. */
export function segmentRms(pcm: Float32Array): number {
  if (!pcm.length) return 0;
  let sum = 0;
  for (const sample of pcm) sum += sample * sample;
  return Math.sqrt(sum / pcm.length);
}

export const SEGMENT_RMS_MIN = 0.03;

export function segmentIsQuiet(pcm: Float32Array): boolean {
  return segmentRms(pcm) < SEGMENT_RMS_MIN;
}

/** Words allowed in front of the name for an idle wake. "there" is allowed only right after "hey". */
const IDLE_LEAD_WORDS = new Set(["hey", "hi", "hello", "okay", "ok", "yo", "um", "uh"]);
/** Longest name form is three words ("pop a bot"). */
const IDLE_NAME_MAX_WORDS = 3;

/** Idle wake never goes below this score, whatever the learned threshold says. */
export const IDLE_WAKE_MIN_SCORE = 0.9;
/** Head of the idle name. Only pop/popp: no poppa/papa and no hop/top/hot/bob/bop/pup/pub/pa. */
const IDLE_NAME_HEADS = new Set(["pop", "popp"]);
/** Word after the head: bot/bott, plus the pod/bod mishears. "flop"/"flap" do not wake idle. */
const IDLE_NAME_TAILS = new Set(["bot", "bott", "pod", "bod"]);
/** Glued one-token names that wake idle. */
const IDLE_GLUED_NAMES = new Set(["popbot", "poppbot", "popbott", "poppbott", "popabot", "poppabot", "poppod"]);

/** Idle minimum score: a learned threshold only counts when it is a finite number > 0 (0/null = unset). */
function idleMinScore(tune?: WakeTune): number {
  const threshold = tune?.threshold;
  const learned = typeof threshold === "number" && Number.isFinite(threshold) && threshold > 0 ? threshold : 0;
  return Math.max(learned, IDLE_WAKE_MIN_SCORE);
}

/** A clear "Popp Bot" name: glued token, pop/popp + bot/bott/pod/bod, or "pop a bot". */
function isClearIdleName(name: string[]): boolean {
  const [first = "", second = "", third = ""] = name;
  if (name.length === 1) return IDLE_GLUED_NAMES.has(first);
  if (!IDLE_NAME_HEADS.has(first)) return false;
  if (name.length === 2) return IDLE_NAME_TAILS.has(second);
  return name.length === 3 && second === "a" && (third === "bot" || third === "bott");
}

/**
 * Strict wake for the idle desk. The name must be the first thing said, after only the
 * allowed lead words ("hey", "hey there", "okay", ...). A name later in the sentence never wakes.
 * Only a clear two-word "Popp Bot" name counts (see isClearIdleName), and the score must reach
 * idleMinScore(tune). Loose forms that scorePoppWake accepts ("hey popp", "oh bot", "hot pot") do not wake.
 */
export function idlePoppWake(transcript: string, tune?: WakeTune): { matched: boolean; remainder: string; score: number } {
  const none = { matched: false, remainder: "", score: 0 };
  if (isSilenceHallucination(transcript)) return none;
  const words = speechWords(transcript);
  let lead = 0;
  while (lead < words.length) {
    const word = words[lead] ?? "";
    if (IDLE_LEAD_WORDS.has(word) || (word === "there" && words[lead - 1] === "hey")) lead += 1;
    else break;
  }

  // A learned variant must also lead.
  for (const variant of tune?.variants ?? []) {
    const target = speechWords(variant);
    if (target.length < 2 || target.length > 6) continue;
    for (let start = 0; start <= lead; start++) {
      if (target.every((word, j) => words[start + j] === word)) {
        return { matched: true, remainder: words.slice(start + target.length).join(" "), score: 0.95 };
      }
    }
  }

  // Learned variants were handled above. The idle floor is applied here, not through scorePoppWake's threshold.
  const minScore = idleMinScore(tune);
  const scoreOf = (part: string[]) => scorePoppWake(part.join(" "), NAME_WINDOW);
  let best = none;
  for (let start = 0; start <= lead; start++) {
    const rest = words.slice(start);
    for (let end = 1; end <= Math.min(IDLE_NAME_MAX_WORDS, rest.length); end++) {
      const hit = scoreOf(rest.slice(0, end));
      if (hit.score < minScore || hit.remainder) continue;
      if (!isClearIdleName(rest.slice(0, end))) continue;
      // The name has to begin at rest[0]: without that first word the rest must not still hold a name.
      if (end > 1 && scoreOf(rest.slice(1, end)).score > 0) continue;
      if (hit.score > best.score) best = { matched: true, remainder: rest.slice(end).join(" "), score: hit.score };
      break;
    }
  }
  return best;
}
