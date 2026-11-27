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

function wordScore(heard: string, target: string): number | null {
  const raw = similarity(heard, target);
  const heardBones = skeleton(heard);
  const targetBones = skeleton(target);
  const sameBones = heardBones.length >= 2 && heardBones === targetBones;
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
