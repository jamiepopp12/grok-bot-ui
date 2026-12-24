/** Pure recognizer lifecycle tracker (no DOM, no React). Used only for logging. */

export type RecognizerState = "started" | "stopped" | "failed" | "paused";

/**
 * Returns a log line "recognizer <state> reason=<reason>" only when the state or the reason
 * changed since the previous call. Returns null for a repeat.
 */
export function createRecognizerLog(): { change(next: RecognizerState, reason: string): string | null } {
  let lastState: RecognizerState | null = null;
  let lastReason: string | null = null;
  return {
    change(next: RecognizerState, reason: string): string | null {
      if (next === lastState && reason === lastReason) return null;
      lastState = next;
      lastReason = reason;
      return `recognizer ${next} reason=${reason}`;
    },
  };
}

/**
 * The recognizer is never stopped by call state or mute. It runs in every state: idle, asleep,
 * live call, muted (Grok or local) and mid-transfer. Speech is gated downstream (commands only),
 * not by stopping capture or transcription.
 */
export function recognizerShouldRun(_input: {
  status: "idle" | "live" | "muted";
  localMuted: boolean;
  jobRunning: boolean;
  sleeping: boolean;
}): boolean {
  return true;
}
