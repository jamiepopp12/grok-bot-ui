/** Silence that closes a turn. Jamie asked for about 800 ms, inside 700–900. */
export const TURN_GAP_MS = 800;
export const TURN_GAP_MIN_MS = 700;
export const TURN_GAP_MAX_MS = 900;
/** Extra quiet when the transcript is still a clause, not a finished sentence. */
export const MID_CLAUSE_EXTRA_MS = 300;
/** Longest audio kept in one turn before it is forced closed. */
export const TURN_MAX_MS = 25_000;

const MID_CLAUSE = new Set(["and", "but", "so", "um", "uh", "or", "because", "like"]);

export function clampTurnGap(ms: number): number {
  if (!Number.isFinite(ms)) return TURN_GAP_MS;
  return Math.min(TURN_GAP_MAX_MS, Math.max(TURN_GAP_MIN_MS, Math.round(ms)));
}

export function endsMidClause(transcript: string): boolean {
  const words = transcript
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return false;
  if (/[.!?]["']?\s*$/.test(transcript.trim())) return false;
  return MID_CLAUSE.has(words[words.length - 1] ?? "");
}

export function gapForTranscript(transcript: string, gapMs = TURN_GAP_MS): number {
  const gap = clampTurnGap(gapMs);
  return endsMidClause(transcript) ? gap + MID_CLAUSE_EXTRA_MS : gap;
}

export function mergeTranscripts(parts: string[]): string {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * One user turn. Segments that arrive before the gap are one utterance.
 * A 900 ms quiet closes the turn. A trailing and/but/so/um waits another 300 ms.
 * Speech before the reply audio has started is merged, not answered.
 */
export interface TurnPiece {
  at: number;
  text: string;
}

export interface TurnClose {
  closed: boolean;
  merged: number;
  gapMs: number;
  text: string;
  reason: "gap" | "max" | "open";
}

export function closeTurn(pieces: TurnPiece[], now: number, opts?: { gapMs?: number; maxMs?: number }): TurnClose {
  const text = mergeTranscripts(pieces.map((piece) => piece.text));
  const gapMs = gapForTranscript(text, opts?.gapMs ?? TURN_GAP_MS);
  if (!pieces.length) return { closed: false, merged: 0, gapMs, text: "", reason: "open" };
  const started = pieces[0]?.at ?? now;
  const last = pieces[pieces.length - 1]?.at ?? now;
  if (now - started >= (opts?.maxMs ?? TURN_MAX_MS)) {
    return { closed: true, merged: pieces.length, gapMs, text, reason: "max" };
  }
  if (now - last >= gapMs) return { closed: true, merged: pieces.length, gapMs, text, reason: "gap" };
  return { closed: false, merged: pieces.length, gapMs, text, reason: "open" };
}

/** Before playback starts, new speech cancels the reply and stays in this turn. */
export function bargeBeforeAudio(input: { replyStarted: boolean; userSpeaking: boolean }): "merge" | "barge" | "ignore" {
  if (!input.userSpeaking) return "ignore";
  if (!input.replyStarted) return "merge";
  return "barge";
}
