export type WakeSensitivity = "strict" | "normal" | "loose";

export interface WakeScore {
  score: number;
  matched: boolean;
  remainder: string;
  startWord: number;
  endWord: number;
}

export function normalizeSpeech(input: string): string {
  return input
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const row = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(current + 1, row[j - 1]! + 1, prev + cost);
      prev = current;
    }
  }
  return row[b.length]!;
}

export function similarity(a: string, b: string): number {
  if (!a && !b) return 1;
  const max = Math.max(a.length, b.length);
  if (!max) return 1;
  return 1 - levenshtein(a, b) / max;
}

function skeleton(word: string): string {
  return word.replace(/[aeiou]/g, "").replace(/(.)\1+/g, "$1");
}

/** Words that show up in greetings and filler. They must not fuzzy-match a name. */
const CHATTER = new Set([
  "will",
  "well",
  "hello",
  "okay",
  "ok",
  "hi",
  "hey",
  "thanks",
  "thank",
  "yeah",
  "yes",
  "you",
  "what",
  "that",
  "this",
  "just",
  "like",
  "good",
  "morning",
  "please",
]);

function wordScore(heard: string, target: string): number | null {
  if (heard !== target && CHATTER.has(heard)) return null;
  const raw = similarity(heard, target);
  const heardBones = skeleton(heard);
  const targetBones = skeleton(target);
  // "will" and "willie" share a skeleton. Only boost when the lengths already agree.
  const lengthClose = Math.abs(heard.length - target.length) <= 1;
  const sameBones = lengthClose && heardBones.length >= 2 && heardBones === targetBones;
  const score = sameBones ? Math.max(raw, 0.9) : raw;
  if (score < 0.62) return null;
  const sameInitial = heard[0] === target[0];
  if (!sameInitial && score < 0.92) return null;
  return score;
}

const FILLERS = new Set(["uh", "um", "er", "ah", "a", "the"]);

interface Span {
  score: number;
  start: number;
  end: number;
}

function consider(best: Span, score: number, start: number, end: number): Span {
  const position = start > 4 ? score * 0.82 : score;
  if (position > best.score) return { score: position, start, end };
  return best;
}

export function scoreWakePhrase(
  transcript: string,
  phrase: string,
  threshold: number,
): WakeScore {
  const words = normalizeSpeech(transcript).split(" ").filter(Boolean);
  const targets = normalizeSpeech(phrase).split(" ").filter(Boolean);
  const empty: WakeScore = {
    score: 0,
    matched: false,
    remainder: "",
    startWord: -1,
    endWord: -1,
  };
  if (!words.length || !targets.length) return empty;

  let best: Span = { score: 0, start: -1, end: -1 };

  for (let i = 0; i <= words.length - targets.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = 0; j < targets.length; j++) {
      const scored = wordScore(words[i + j]!, targets[j]!);
      if (scored === null) {
        ok = false;
        break;
      }
      sum += scored;
    }
    if (ok) best = consider(best, sum / targets.length, i, i + targets.length);
  }

  if (targets.length === 2) {
    for (let i = 0; i <= words.length - 3; i++) {
      const middle = words[i + 1]!;
      if (!FILLERS.has(middle)) continue;
      const first = wordScore(words[i]!, targets[0]!);
      const second = wordScore(words[i + 2]!, targets[1]!);
      if (first === null || second === null) continue;
      best = consider(best, (first + second) / 2, i, i + 3);
    }
  }

  if (best.start < 0) return { ...empty, remainder: words.join(" ") };

  const remainder = words.slice(best.end).join(" ");
  return {
    score: Math.min(1, best.score),
    matched: best.score >= threshold,
    remainder,
    startWord: best.start,
    endWord: best.end,
  };
}

const SUPREME_CLOSE = new Set(["supreme", "suprem", "supreem", "supream", "spreme", "suppreme"]);
const SUPREME_LOOSE = new Set(["dream", "dreem", "seem", "seeme"]);
const LEADER_CLOSE = new Set(["leader", "leeder", "lider", "leadr"]);
const LEADER_LOOSE = new Set(["lead", "leed"]);

export function speechWords(input: string): string[] {
  return collapseSplits(normalizeSpeech(input).split(" ").filter(Boolean));
}

/** Score a phrase against the start of words. Short words must be nearly exact. */
export function phraseAt(words: string[], phrase: string): { score: number; length: number } | null {
  const targets = speechWords(phrase);
  if (!targets.length || words.length < targets.length) return null;
  let sum = 0;
  for (let i = 0; i < targets.length; i++) {
    const score = wordScore(words[i]!, targets[i]!);
    const minimum = targets[i]!.length <= 4 ? 0.92 : 0.84;
    if (score === null || score < minimum) return null;
    sum += score;
  }
  return { score: sum / targets.length, length: targets.length };
}

export function utteranceEqualsPhrase(transcript: string, phrase: string): boolean {
  const fillers = new Set(["uh", "um", "er", "ah"]);
  const words = speechWords(transcript).filter((word) => !fillers.has(word));
  const targets = speechWords(phrase);
  if (!words.length || words.length !== targets.length) return false;
  return phraseAt(words, targets.join(" ")) !== null;
}

function collapseSplits(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const next = words[i + 1];
    if (words[i] === "sup" && next && (next.startsWith("reme") || next === "ream")) {
      out.push("supreme");
      i += 1;
    } else {
      out.push(words[i]!);
    }
  }
  return out;
}

function firstPart(word: string, sensitivity: WakeSensitivity): number {
  if (SUPREME_CLOSE.has(word)) return 0.96;
  if (sensitivity === "loose" && SUPREME_LOOSE.has(word)) return 0.9;
  if (word[0] !== "s") return 0;
  const bones = skeleton(word) === skeleton("supreme") && skeleton(word).length >= 2 ? 0.9 : 0;
  const score = Math.max(similarity(word, "supreme"), bones);
  const min = sensitivity === "strict" ? 0.86 : sensitivity === "normal" ? 0.74 : 0.62;
  return score >= min ? score : 0;
}

function secondPart(word: string, sensitivity: WakeSensitivity): number {
  if (word === "court" || word === "reader") return 0;
  if (LEADER_CLOSE.has(word)) return word === "leader" ? 1 : 0.92;
  if (sensitivity !== "strict" && LEADER_LOOSE.has(word)) return 0.86;
  if (word[0] !== "l") return 0;
  const bones = skeleton(word) === skeleton("leader") && skeleton(word).length >= 2 ? 0.9 : 0;
  const score = Math.max(similarity(word, "leader"), bones);
  const min = sensitivity === "strict" ? 0.86 : sensitivity === "normal" ? 0.74 : 0.62;
  return score >= min ? score : 0;
}

/**
 * Wake match for the live desk. Looks at a phrase at the start of the line
 * and in the last three words. Loose (the default) accepts the Whisper
 * mishears Jamie actually gets. Strict stays with a close spelling.
 */
/** First-name wake. The name is the first word, after one filler at most. Short names stay strict so "more" is not Moe. */
export function matchLooseName(
  transcript: string,
  name: string,
  sensitivity: WakeSensitivity = "loose",
): { matched: boolean; score: number } {
  const target = normalizeSpeech(name);
  if (!target) return { matched: false, score: 0 };
  const words = collapseSplits(normalizeSpeech(transcript).split(" ").filter(Boolean));
  if (!words.length) return { matched: false, score: 0 };
  let idx = 0;
  if (FILLERS.has(words[0]!) && words.length > 1) idx = 1;
  const token = words[idx];
  if (!token) return { matched: false, score: 0 };
  if (target === "supreme") {
    const next = words[idx + 1];
    if (next === "court" || next === "reader") return { matched: false, score: 0 };
    const score = firstPart(token, sensitivity);
    return score > 0 ? { matched: true, score } : { matched: false, score: 0 };
  }
  if (target === "supreme leader") {
    const scored = matchWake(transcript, "Supreme Leader", sensitivity);
    return { matched: scored.matched, score: scored.score };
  }
  const hit = phraseAt(words.slice(idx), name);
  if (!hit) return { matched: false, score: 0 };
  return { matched: true, score: hit.score };
}

export function matchWake(
  transcript: string,
  phrase: string,
  sensitivity: WakeSensitivity = "loose",
): WakeScore {
  const phraseNorm = normalizeSpeech(phrase);
  if (phraseNorm !== "supreme leader") {
    const threshold = sensitivity === "strict" ? 0.9 : sensitivity === "normal" ? 0.8 : 0.7;
    return scoreWakePhrase(transcript, phrase, threshold);
  }
  const words = collapseSplits(normalizeSpeech(transcript).split(" ").filter(Boolean));
  const empty: WakeScore = { score: 0, matched: false, remainder: words.join(" "), startWord: -1, endWord: -1 };
  let best: Span = { score: 0, start: -1, end: -1 };
  for (let i = 0; i < words.length; i++) {
    let idx = i;
    if (FILLERS.has(words[idx]!) && idx + 1 < words.length) idx += 1;
    const first = words[idx];
    const second = words[idx + 1];
    if (!first || !second) continue;
    const a = firstPart(first, sensitivity);
    const b = secondPart(second, sensitivity);
    if (a <= 0 || b <= 0) continue;
    const start = idx;
    const end = idx + 2;
    const inTail = start >= words.length - 3;
    const early = start <= 2;
    if (!inTail && !early) continue;
    const score = (a + b) / 2;
    if (score > best.score) best = { score, start, end };
  }
  if (best.start < 0) return empty;
  return {
    score: best.score,
    matched: true,
    remainder: words.slice(best.end).join(" "),
    startWord: best.start,
    endWord: best.end,
  };
}
