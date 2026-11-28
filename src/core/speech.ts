const LONG_FORM =
  /\b(list|lists|steps|step by step|detail|details|explain|longer|in full|everything|essay|walk me through|break it down|more|thorough)\b/i;

export function userWantsLongForm(text: string): boolean {
  return LONG_FORM.test(text);
}

export function splitSentences(text: string): string[] {
  const matches = text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [];
  return matches.map((part) => part.trim()).filter(Boolean);
}

export function stripMarkup(text: string): string {
  return text
    .replace(/\[\s*quip\s*:\s*(?:laugh|salute|shrug|thumb)\s*\]/gi, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/[*_~#>]/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Words that can be spoken before the reply is finished.
 * A closed sentence wins. Otherwise the first clause, once it is long enough to say.
 */
export function earlySpeech(text: string): string {
  const clean = stripMarkup(text);
  if (!clean) return "";
  const finished = completeSentences(clean, false);
  if (finished[0]) return finished[0];
  const comma = clean.indexOf(",");
  if (comma >= 16) return clean.slice(0, comma).trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 8) return words.slice(0, 8).join(" ");
  return "";
}

/** Sentences finished so far. The last one is held back until `final` if it has no closing punctuation. */
export function completeSentences(text: string, final: boolean): string[] {
  const clean = stripMarkup(text);
  if (!clean) return [];
  const sentences = splitSentences(clean);
  if (final || /[.!?]["']?$/.test(clean)) return sentences;
  return sentences.slice(0, -1);
}

export function prepareSpokenText(
  reply: string,
  options: { maxSentences: number; userAskedForMore: boolean },
): string {
  const clean = stripMarkup(reply);
  if (!clean) return "";
  if (options.userAskedForMore) return clean;
  const sentences = splitSentences(clean);
  if (sentences.length <= options.maxSentences) return clean;
  return sentences.slice(0, options.maxSentences).join(" ");
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Shapes a line for the built-in xAI voice. Tags are the documented
 * inline tags only, and they are never applied to the offline voice,
 * which would speak the brackets out loud.
 */
export function applyVoicePerformance(
  text: string,
  useSpeechTags: boolean,
  provider: string,
): string {
  const clean = text.trim();
  if (!clean || provider !== "xai" || !useSpeechTags) return clean;
  if (/^\s*\[/.test(clean)) return clean;
  const bucket = hashString(clean) % 10;
  if (bucket < 3) return `[tsk] ${clean}`;
  if (bucket < 5) return `[sigh] ${clean}`;
  return clean;
}
