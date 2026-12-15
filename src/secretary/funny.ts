/** Cheap laugh detector. No network. */
export function funnyFromLine(text: string): boolean {
  const line = text.toLowerCase();
  if (/😂|🤣|😆/.test(text)) return true;
  return /\b(ha(ha)+|he(he)+|lol+|lmao+|rofl|that'?s funny|that is funny)\b/.test(line);
}

/** Ask grok-4.3 only when the line mentions a joke and the cheap detector stayed quiet. */
export function needsFunnyJudgment(text: string): boolean {
  if (funnyFromLine(text)) return false;
  return /\b(joke|funny|hilarious)\b/i.test(text);
}
