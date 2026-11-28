export const DEFAULT_TRANSFER_PHRASES = [
  "transfer to",
  "transfer me to",
  "switch to",
  "call",
  "go to",
  "get me",
  "put me through to",
];

export const PREVIOUS_HANGUP_PHRASES = ["end call", "hang up", "end the call", "goodbye", "that's all"];

export const DEFAULT_HANGUP_PHRASES = ["end call", "hang up", "end the call", "bye", "goodbye", "that's all"];

export function phraseLines(value: string, fallback: string[]): string[] {
  const lines = value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length ? lines : fallback;
}
