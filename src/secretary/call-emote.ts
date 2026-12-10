/**
 * What Popp Bot can see during a Grok Bot call:
 * - UI Automation: Hang up / End call means the call is live, Start voice chat means it is idle,
 *   and a Connecting progress bar means the call is still coming up.
 * - Speaker meter: the Windows session named "Grok Bot", or the default render meter when that
 *   session is missing. That is the bot talking, not the microphone.
 * - Microphone level: Jamie talking. It keeps running through a transfer and through sleep.
 * - Words: Grok Bot does not expose its own transcript. Reactions use the line Popp Bot heard.
 */
export type CallFace =
  | "idle"
  | "listening"
  | "talking"
  | "thinking"
  | "laugh"
  | "surprised"
  | "confused"
  | "excited"
  | "happy"
  | "wave"
  | "sleep";

export function reactionFromLine(line: string): CallFace | null {
  const text = line.toLowerCase();
  if (!text.trim()) return null;
  if (/\b(haha|lol|funny|laughing|laugh)\b/.test(text)) return "laugh";
  if (/\b(wow|whoa|oh my|surprised|no way)\b/.test(text)) return "surprised";
  if (/\b(confused|don't get it|do not get it|huh)\b/.test(text)) return "confused";
  if (/\b(excited|awesome|let's go|lets go|yes)\b/.test(text)) return "excited";
  if (/\b(happy|great|love it)\b/.test(text)) return "happy";
  return null;
}

export function faceForCall(input: {
  phase: string;
  connecting: boolean;
  grokTalking: boolean;
  micTalking: boolean;
  line: string;
  dozing: boolean;
}): CallFace {
  if (input.dozing && input.phase === "idle") return "sleep";
  const reaction = reactionFromLine(input.line);
  if (reaction && (input.phase === "calling" || input.phase === "idle")) return reaction;
  if (input.phase === "waking" || input.phase === "transferring" || input.connecting) return "thinking";
  if (input.phase === "calling" || input.phase === "hanging-up") {
    if (input.grokTalking) return "talking";
    return "listening";
  }
  if (input.micTalking) return "listening";
  return "idle";
}
