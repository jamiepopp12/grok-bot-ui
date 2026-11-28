export const DEFAULT_TRANSFER_PHRASES = [
  "transfer me to",
  "transfer to",
  "transfer",
  "connect me to",
  "connect me with",
  "connect to",
  "connect",
  "switch to",
  "talk to",
  "call",
  "go to",
  "get me",
  "put me through to",
];

export const PREVIOUS_HANGUP_PHRASES = ["end call", "hang up", "end the call", "goodbye", "that's all"];

export const DEFAULT_HANGUP_PHRASES = ["end call", "hang up", "end the call", "bye", "goodbye", "that's all"];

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
