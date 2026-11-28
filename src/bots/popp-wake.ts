import { levenshtein, speechWords } from "../core/fuzzy";

/** The name has to start inside this many words. */
/** The name can sit after a clipped onset. Five words dropped "Hello PopBot" in "roof, so that sucks. Hello PopBot." */
export const NAME_WINDOW = 12;
/** A name score at or above this wakes. */
export const WAKE_SCORE = 0.82;
/** Below a wake, but close enough to remember for a follow-up. */
export const NEAR_SCORE = 0.45;
/** How long a near-miss stays relevant. */
export const NEAR_MISS_MS = 12_000;

const POP_WORDS = new Set(["pop", "popp", "pa", "hop", "top", "hot", "pup"]);
const GREETINGS = new Set(["hello", "hey", "hi", "hiya"]);
/** These only count as the name when a greeting sits immediately in front. */
const WEAK_HEADS = new Set(["hot", "top", "hop", "pa", "pup"]);
const MID_FILLER = new Set(["a", "the", "uh", "um"]);
const BOT_WORDS = new Set(["bot", "bott", "on", "flop", "flap", "bop", "boat", "bought"]);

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

function metaphone(word: string): string {
  const raw = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!raw) return "";
  const first = raw[0] ?? "";
  const tail = raw
    .slice(1)
    .replace(/[aeiouy]/g, "")
    .replace(/(.)\1+/g, "$1");
  return (first + tail).replace(/(.)\1+/g, "$1").slice(0, 4);
}

function popLike(word: string): number {
  if (word === "pop" || word === "popp") return 1;
  if (POP_WORDS.has(word)) return 0.9;
  if (word.length < 2 || word.length > 4) return 0;
  if (levenshtein(word, "pop") <= 1) return 0.86;
  if (metaphone(word) === metaphone("pop")) return 0.84;
  return 0;
}

function botLike(word: string, head: string): number {
  // "on" and "flop" are what Whisper made of "bot" after "pop", not after "hop" or "top".
  if (word === "on" || word === "flop" || word === "flap") {
    return head === "pop" || head === "popp" ? 0.9 : 0;
  }
  if (word === "spot") {
    return head === "pop" || head === "popp" || head === "top" || head === "hot" || head === "hop" ? 0.9 : 0;
  }
  if (word === "bot") return 1;
  // "but" and "pot" are ordinary words. They are not "bot" except for the exact spellings above.
  if (word === "but" || word === "pot") return 0;
  // "bought" is six letters. Whisper and Grok both turn "bot" into it after "pop".
  if (word === "bought") return head === "pop" || head === "popp" ? 0.9 : 0;
  if (BOT_WORDS.has(word)) return 0.9;
  if (word.length < 2 || word.length > 5) return 0;
  if (levenshtein(word, "bot") <= 1) return 0.86;
  const bones = metaphone(word);
  if (bones === "bt" || bones === "pt" || bones === metaphone("bot")) return 0.82;
  return 0;
}

/** "popbot" and "popflop" are one token after Whisper drops the space. */
function gluedPair(word: string): { score: number } | null {
  if (word === "ohbot" || word === "obot") return { score: 0.86 };
  for (const head of ["popp", "pop"]) {
    if (!word.startsWith(head) || word.length <= head.length + 1) continue;
    const tail = word.slice(head.length);
    const second = botLike(tail, head);
    if (second <= 0) continue;
    return { score: (Math.max(popLike(head), head === "pa" ? 0.9 : 0) + second) / 2 };
  }
  return null;
}

/**
 * Fuzzy name match. A pop-like word plus a bot-like word, in the first few
 * words, with or without a greeting. The rest of the line is the command.
 */
function keep(bestScore: number, bestEnd: number, score: number, end: number): { score: number; end: number } {
  if (score > bestScore || (score === bestScore && end > bestEnd)) return { score, end };
  return { score: bestScore, end: bestEnd };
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

/** The name has to start in one of the first four words. Later "Popp Bot" is the model's own voice. */
const WAKE_START = 4;

/** Spellings Grok's transcriber has produced for the wake phrase. Checked before the fuzzy score. */
export const WAKE_SPELLINGS: string[][] = [
  ["hey", "popp", "bot"],
  ["hello", "popp", "bot"],
  ["hey", "pop", "bot"],
  ["hello", "pop", "bot"],
  ["popp", "bot"],
  ["pop", "bot"],
  ["pop", "pot"],
  ["popp", "pot"],
  ["pop", "bought"],
  ["popp", "bought"],
  ["popbot"],
  ["poppbot"],
  ["poppot"],
];

function spellingHit(words: string[]): WakeScore | null {
  const start = Math.min(words.length, WAKE_START);
  for (let i = 0; i < start; i++) {
    for (const target of WAKE_SPELLINGS) {
      if (i + target.length > words.length) continue;
      let same = true;
      for (let j = 0; j < target.length; j++) {
        if (words[i + j] !== target[j]) same = false;
      }
      if (!same) continue;
      return { score: 0.98, matched: true, remainder: words.slice(i + target.length).join(" ") };
    }
  }
  return null;
}

export function scorePoppWake(transcript: string, window = NAME_WINDOW, tune?: WakeTune): WakeScore {
  const words = speechWords(transcript);
  const empty = { score: 0, matched: false, remainder: "" };
  if (!words.length || isRepeatedHallucination(words)) return empty;
  const spelled = spellingHit(words);
  if (spelled) return spelled;
  const learned = variantHit(words, tune?.variants ?? []);
  if (learned) return learned;
  const threshold = tune?.threshold ?? WAKE_SCORE;
  const limit = Math.min(words.length, Math.max(1, window), WAKE_START);
  let bestScore = 0;
  let bestEnd = 0;
  for (let i = 0; i < limit; i++) {
    const glued = gluedPair(words[i] ?? "");
    if (glued) {
      const next = keep(bestScore, bestEnd, glued.score, i + 1);
      bestScore = next.score;
      bestEnd = next.end;
    }
    const head = words[i] ?? "";
    if ((head === "oh" || head === "o") && i + 1 < words.length) {
      const second = botLike(words[i + 1] ?? "", "pop");
      if (second >= 0.9) {
        const next = keep(bestScore, bestEnd, 0.86, i + 2);
        bestScore = next.score;
        bestEnd = next.end;
      }
    }
    if ((head === "up" || head === "papa" || head === "poppa" || head === "pappa") && (words[i + 1] === "bot" || words[i + 1] === "bott")) {
      const greeted = head !== "up" || GREETINGS.has(words[i - 1] ?? "");
      if (greeted) {
        const next = keep(bestScore, bestEnd, 0.88, i + 2);
        bestScore = next.score;
        bestEnd = next.end;
      }
    }
    if ((head === "pop" || head === "popp") && words[i + 1] === head) {
      const next = keep(bestScore, bestEnd, 0.86, i + 2);
      bestScore = next.score;
      bestEnd = next.end;
    }
    if (i + 1 >= words.length) continue;
    if (WEAK_HEADS.has(head) && !GREETINGS.has(words[i - 1] ?? "")) continue;
    const first = popLike(head);
    if (first <= 0) continue;
    let secondIndex = i + 1;
    if (MID_FILLER.has(words[secondIndex] ?? "") && i + 2 < words.length) secondIndex = i + 2;
    if (secondIndex >= limit && secondIndex !== i + 1 && secondIndex >= words.length) continue;
    const second = botLike(words[secondIndex] ?? "", head);
    if (second <= 0) continue;
    const next = keep(bestScore, bestEnd, (first + second) / 2, secondIndex + 1);
    bestScore = next.score;
    bestEnd = next.end;
  }
  return {
    score: bestScore,
    matched: bestScore >= threshold,
    remainder: words.slice(bestEnd).join(" "),
  };
}

export interface WakeStats {
  heard: number;
  hit: number;
  miss: number;
  other: number;
  unmatched?: number;
}

/** A miss is a near wake that did not match. Ordinary speech is other, not a miss. While asleep, a non-match is unmatched. */
export function recordWakeStat(stats: WakeStats, score: number, matched: boolean, asleep = false): void {
  stats.heard += 1;
  if (matched) {
    stats.hit += 1;
    return;
  }
  if (asleep) {
    stats.unmatched = (stats.unmatched ?? 0) + 1;
    return;
  }
  if (score >= NEAR_SCORE) stats.miss += 1;
  else stats.other += 1;
}

/** Desk log for a line heard while asleep that was not a wake. */
export function unmatchedWakeLog(text: string): string {
  const clipped = text.replace(/\s+/g, " ").trim().slice(0, 80);
  return `desk wake unmatched ${JSON.stringify(clipped)}`;
}

export function wakeStatsLine(stats: { heard: number; hit: number; miss: number; other?: number; unmatched?: number }): string {
  const attempts = stats.hit + stats.miss;
  const rate = attempts ? stats.hit / attempts : 0;
  return `desk wake-stats heard=${stats.heard} attempts=${attempts} hit=${stats.hit} miss=${stats.miss} other=${stats.other ?? 0} unmatched=${stats.unmatched ?? 0} rate=${rate.toFixed(2)}`;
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
