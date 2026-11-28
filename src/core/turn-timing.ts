export interface TurnMarks {
  speechEnd: number;
  transcript: number;
  firstToken: number;
  ttsRequest: number;
  firstByte: number;
  playbackStart: number;
  playbackEnd: number;
}

function gap(from?: number, to?: number): string {
  if (from === undefined || to === undefined) return "-";
  return String(Math.max(0, to - from));
}

/** One desk.log line for a turn. Missing marks stay as a dash. */
export function formatTurnTiming(marks: Partial<TurnMarks>): string {
  return [
    "desk turn",
    `speechEnd->transcript=${gap(marks.speechEnd, marks.transcript)}`,
    `transcript->token=${gap(marks.transcript, marks.firstToken)}`,
    `token->tts=${gap(marks.firstToken, marks.ttsRequest)}`,
    `tts->byte=${gap(marks.ttsRequest, marks.firstByte)}`,
    `byte->play=${gap(marks.firstByte, marks.playbackStart)}`,
    `play->end=${gap(marks.playbackStart, marks.playbackEnd)}`,
  ].join(" ");
}

/**
 * xAI returns whole MP3 frames. 36480 bytes is 95 frames at 128 kbps and 24 kHz
 * (384 bytes each, 2.28 s). Identical size means the same duration, not a cached clip,
 * unless a hash matches. This build logs a short hash so the next desk.log can tell.
 */
export function audioHash(bytes: Uint8Array): string {
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i] ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
