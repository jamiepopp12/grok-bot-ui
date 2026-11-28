import { levenshtein, speechWords } from "../core/fuzzy";

/** The name has to start inside this many words. */
export const NAME_WINDOW = 5;
/** A name score at or above this wakes. */
export const WAKE_SCORE = 0.82;
/** Below a wake, but close enough to remember for a follow-up. */
export const NEAR_SCORE = 0.45;
/** How long a near-miss stays relevant. */
export const NEAR_MISS_MS = 12_000;

const POP_WORDS = new Set(["pop", "popp", "pa", "hop", "top", "pup"]);
const BOT_WORDS = new Set(["bot", "bott", "but", "pot", "on", "flop", "flap", "bop", "boat", "bought"]);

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
  if (word === "bot") return 1;
  if (BOT_WORDS.has(word)) return 0.9;
  if (word.length < 2 || word.length > 5) return 0;
  if (levenshtein(word, "bot") <= 1) return 0.86;
  const bones = metaphone(word);
  if (bones === "bt" || bones === "pt" || bones === metaphone("bot")) return 0.82;
  return 0;
}

/** "popbot" and "popflop" are one token after Whisper drops the space. */
function gluedPair(word: string): { score: number } | null {
  for (const head of ["popp", "pop"]) {
    if (!word.startsWith(head) || word.length <= head.length + 1) continue;
    const tail = word.slice(head.length);
    const second = botLike(tail, head);
    if (second <= 0) continue;
    return { score: (popLike(head) + second) / 2 };
  }
  return null;
}

/**
 * Fuzzy name match. A pop-like word plus a bot-like word, in the first few
 * words, with or without a greeting. The rest of the line is the command.
 */
export function scorePoppWake(transcript: string): WakeScore {
  const words = speechWords(transcript);
  const empty = { score: 0, matched: false, remainder: "" };
  if (!words.length) return empty;
  const limit = Math.min(words.length, NAME_WINDOW);
  let bestScore = 0;
  let bestEnd = 0;
  for (let i = 0; i < limit; i++) {
    const glued = gluedPair(words[i] ?? "");
    if (glued && glued.score > bestScore) {
      bestScore = glued.score;
      bestEnd = i + 1;
    }
    if (i + 1 >= words.length) continue;
    const head = words[i] ?? "";
    const first = popLike(head);
    const second = botLike(words[i + 1] ?? "", head);
    if (first <= 0 || second <= 0) continue;
    const score = (first + second) / 2;
    if (score > bestScore) {
      bestScore = score;
      bestEnd = i + 2;
    }
  }
  return {
    score: bestScore,
    matched: bestScore >= WAKE_SCORE,
    remainder: words.slice(bestEnd).join(" "),
  };
}

/** Whisper often invents these from a quiet room. They are not a wake. */
export function isSilenceHallucination(transcript: string): boolean {
  const words = speechWords(transcript);
  if (!words.length) return true;
  const line = words.join(" ");
  if (HALLUCINATIONS.has(line)) return true;
  if (/^(ha\s*)+$/.test(line)) return true;
  if (words.length === 1 && (words[0]?.length ?? 0) <= 2) return true;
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
