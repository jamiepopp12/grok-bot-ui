import { speechWords } from "../core/fuzzy";

export type PersonalityIntensity = "low" | "medium" | "high";

export interface LearnedPhrase {
  text: string;
  addedAt: number;
  usedAt: number;
}

export interface PhraseBook {
  phrases: LearnedPhrase[];
}

export type PhraseCommand =
  | { type: "add"; phrase: string }
  | { type: "remove"; phrase: string }
  | { type: "remove-latest" }
  | { type: "list" }
  | { type: "train" };

const MAX_PHRASES = 24;
const MAX_PHRASE = 80;

/** A brand-new profile. Nothing is pre-seeded. */
export function freshPhraseBook(): PhraseBook {
  return { phrases: [] };
}

export function parsePhraseBook(raw: unknown): PhraseBook {
  if (!raw || typeof raw !== "object") return freshPhraseBook();
  const phrases = (raw as { phrases?: unknown }).phrases;
  if (!Array.isArray(phrases)) return freshPhraseBook();
  const book = freshPhraseBook();
  for (const item of phrases) {
    if (typeof item === "string") {
      book.phrases = addPhrase(book, item, 0).phrases;
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const text = cleanPhrase(String((item as { text?: unknown }).text ?? ""));
    if (!text) continue;
    const addedAt = numberOr((item as { addedAt?: unknown }).addedAt, 0);
    const usedAt = numberOr((item as { usedAt?: unknown }).usedAt, addedAt);
    if (book.phrases.some((phrase) => samePhrase(phrase.text, text))) continue;
    book.phrases.push({ text, addedAt, usedAt });
  }
  return book;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function cleanPhrase(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_PHRASE);
}

function samePhrase(a: string, b: string): boolean {
  return speechWords(a).join(" ") === speechWords(b).join(" ");
}

function addressed(transcript: string): string {
  return transcript
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:hello |hey |hi |hiya |yo |ok |okay )?(?:popp bot|pop bot|popbot) /, "")
    .trim();
}

/** The whole utterance is the command. A phrase buried in a sentence is not. */
export function parsePhraseCommand(transcript: string): PhraseCommand | null {
  const line = addressed(transcript);
  if (!line) return null;
  if (line === "what phrases do you know") return { type: "list" };
  if (line === "train my voice") return { type: "train" };
  if (line === "stop saying that") return { type: "remove-latest" };
  const stop = line.match(/^stop saying (.+)$/);
  if (stop) {
    const phrase = cleanPhrase(stop[1] ?? "");
    if (!phrase || phrase === "that") return phrase === "that" ? { type: "remove-latest" } : null;
    return { type: "remove", phrase };
  }
  const add = line.match(/^(?:start saying |learn the phrase )(.+)$/);
  if (!add) return null;
  const phrase = cleanPhrase(add[1] ?? "");
  if (!phrase) return null;
  return { type: "add", phrase };
}

export function addPhrase(book: PhraseBook, text: string, now: number): PhraseBook {
  const phrase = cleanPhrase(text);
  if (!phrase) return book;
  const rest = book.phrases.filter((item) => !samePhrase(item.text, phrase));
  const next = [...rest, { text: phrase, addedAt: now, usedAt: now }];
  return { phrases: next.slice(-MAX_PHRASES) };
}

export function removePhrase(book: PhraseBook, text: string): { book: PhraseBook; removed: string | null } {
  const hit = book.phrases.find((item) => samePhrase(item.text, text));
  if (!hit) return { book, removed: null };
  return { book: { phrases: book.phrases.filter((item) => item !== hit) }, removed: hit.text };
}

export function mostRecentPhrase(book: PhraseBook): LearnedPhrase | null {
  let best: LearnedPhrase | null = null;
  for (const phrase of book.phrases) {
    const stamp = Math.max(phrase.addedAt, phrase.usedAt);
    if (!best || stamp >= Math.max(best.addedAt, best.usedAt)) best = phrase;
  }
  return best;
}

export function removeLatestPhrase(book: PhraseBook): { book: PhraseBook; removed: string | null } {
  const latest = mostRecentPhrase(book);
  if (!latest) return { book, removed: null };
  return removePhrase(book, latest.text);
}

/** When a reply actually uses a phrase, that phrase becomes the one "stop saying that" drops. */
export function notePhraseUse(book: PhraseBook, reply: string, now: number): PhraseBook {
  const heard = speechWords(reply).join(" ");
  if (!heard) return book;
  return {
    phrases: book.phrases.map((phrase) => {
      const key = speechWords(phrase.text).join(" ");
      if (!key || !heard.includes(key)) return phrase;
      return { ...phrase, usedAt: now };
    }),
  };
}

export function phraseConfirm(command: PhraseCommand, book: PhraseBook, removed: string | null): string {
  if (command.type === "train") return "Alright. We'll train your voice. Read the line I give you.";
  if (command.type === "list") {
    if (!book.phrases.length) return "I don't have any learned phrases yet.";
    return `I know ${book.phrases.map((phrase) => phrase.text).join(", ")}.`;
  }
  if (command.type === "add") return `I'll start saying ${command.phrase}.`;
  if (!removed) return "I wasn't saying that.";
  return `I won't say ${removed} anymore.`;
}

export function personalityLayer(intensity: PersonalityIntensity, phrases: string[]): string {
  const heat =
    intensity === "low"
      ? "Keep the wit light. Mostly straight answers, with a dry aside only when it earns it."
      : intensity === "high"
        ? "Be drier and a little more snarky, still friendly, still short, and never mean."
        : "Be witty, dry, casual, and snarky-but-friendly. Sound like a person, not a butler and not a script.";
  const learned = phrases.length
    ? `Jamie taught you these expressions: ${phrases.join("; ")}. Use at most one of them in a reply, and not in every reply. Skip them when they do not fit.`
    : "Jamie has not taught any expressions. Do not invent a catchphrase.";
  return [
    "Personality layer, used only while personality is on. It overrides the butler tone above. It does not override the safety rules, the transfer rules, or the short-reply rule.",
    heat,
    "Never insult Jamie. Never insult anyone else. No slurs, no cruelty, no jokes at a real person's expense.",
    "Spoken replies stay short: one or two sentences unless he asks for more.",
    learned,
  ].join(" ");
}

export function composePersona(
  base: string,
  input: { enabled: boolean; intensity: PersonalityIntensity; phrases: string[] },
): string {
  if (!input.enabled) return base;
  return `${base.trim()}\n\n${personalityLayer(input.intensity, input.phrases)}`;
}

const INSULT =
  /\b(idiot|stupid|dumbass|moron|shut up|hate you|worthless|pathetic|loser)\b/i;

export function insultRubric(reply: string): { pass: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (INSULT.test(reply)) reasons.push("insult");
  const sentences = reply.split(/[.!?]+/).map((part) => part.trim()).filter(Boolean);
  if (sentences.length > 3) reasons.push("too long");
  if (!reply.trim()) reasons.push("empty");
  return { pass: reasons.length === 0, reasons };
}

/** Hand-written samples. They are not model output. None of them use a learned phrase. */
export const SAMPLE_REPLIES = [
  "Yeah, I heard you, Jamie. The listen window is a minute.",
  "That's a bold plan. Want me to transfer you, or are we just talking?",
  "I don't know that one. I can take a guess if you want.",
];

export const SAMPLE_INSULT = "You're an idiot, Jamie.";
