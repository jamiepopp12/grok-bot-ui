import { speechWords } from "../core/fuzzy";

export const DEFAULT_TRANSFER_PHRASES = [
  "transfer me back to",
  "transfer back to",
  "transfer me to",
  "transfer to",
  "transfer",
  "connect me to",
  "connect me with",
  "connect to",
  "connect",
  "switch to",
  "send me to",
  "talk to",
  "call",
  "go to",
  "get me",
  "put me through to",
];

export const PREVIOUS_HANGUP_PHRASES = ["end call", "hang up", "end the call", "goodbye", "that's all"];

export const DEFAULT_HANGUP_PHRASES = [
  "end call",
  "end the call",
  "go idle",
  "hang up",
  "hangup",
  "bye",
  "goodbye",
  "good bye",
  "bye bye",
  "that's all",
  "thats all",
  "that is all",
  "later",
  "see ya",
  "see yah",
  "see you",
  "cya",
  "see ya later",
  "see yah later",
  "see you later",
  "peace",
  "peace out",
  "i'm out",
  "im out",
  "i am out",
  "gotta go",
  "got to go",
  "gota go",
  "catch you later",
  "catch ya later",
  "talk to you later",
  "talk to ya later",
  "later gator",
  "i'm done",
  "im done",
  "i am done",
  "that's it",
  "thats it",
  "that is it",
  "thanks bye",
  "thank you bye",
  "alright bye",
  "okay bye",
];

const HANGUP_NORMALIZED = DEFAULT_HANGUP_PHRASES.map((phrase) => speechWords(phrase).join(" "));

/** Optional words Jamie can put in front of a hang-up without making it a sentence. */
function hangupCore(transcript: string): string {
  const words = speechWords(transcript);
  let i = 0;
  if (words[i] === "okay" || words[i] === "ok" || words[i] === "alright") i += 1;
  if (words[i] === "all" && words[i + 1] === "right") i += 2;
  if (words[i] === "hey" || words[i] === "hello" || words[i] === "hi") i += 1;
  if ((words[i] === "popp" || words[i] === "pop") && words[i + 1] === "bot") i += 2;
  else if (words[i] === "popbot" || words[i] === "poppbot") i += 1;
  return words.slice(i).join(" ");
}

/** The whole utterance is a hang-up, aside from okay/alright and Popp Bot in front. */
export function isStandaloneHangup(transcript: string, extra: string[] = []): boolean {
  const core = hangupCore(transcript);
  if (!core) return false;
  if (HANGUP_NORMALIZED.includes(core)) return true;
  return extra.some((phrase) => speechWords(phrase).join(" ") === core);
}

/** Add any built-in transfer line that an older settings file never saved. */
export function mergeSavedTransferPhrases(value: unknown): { text: string; changed: boolean } {
  const current = typeof value === "string" ? value.split("\n").map((line) => line.trim()).filter(Boolean) : [];
  const have = new Set(current.map((line) => line.toLowerCase()));
  const next = [...current];
  let changed = false;
  for (const phrase of DEFAULT_TRANSFER_PHRASES) {
    if (have.has(phrase.toLowerCase())) continue;
    next.push(phrase);
    have.add(phrase.toLowerCase());
    changed = true;
  }
  return { text: next.join("\n"), changed };
}

export function phraseLines(value: string, fallback: string[]): string[] {
  const lines = value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length ? lines : fallback;
}
