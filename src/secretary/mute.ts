import type { GrokMuteState } from "./call-signals";

export type MuteCommand = "mute" | "unmute";
export type MutePress = "toggle" | MuteCommand;

/** Kept so older imports of ToggleRead still compile. */
export type ToggleRead = GrokMuteState;

function lineOf(transcript: string): string {
  return transcript.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Leading/trailing filler and an optional "Popp" address are ignored. */
const LEAD_FILLER = /^(?:(?:hey|hi|ok|okay|please|can you|could you|would you|go ahead and|just)\s+)+/;
const LEAD_ADDRESS = /^(?:poppy|popp ?bot|pop ?bot|bob ?bot|popp|pop)\s+/;
const TRAIL_FILLER = /\s+(?:please|now|thanks|thank you)(?:\s+(?:please|now|thanks|thank you))*$/;
const TRAIL_ADDRESS = /\s+(?:poppy|popp ?bot|pop ?bot|bob ?bot|popp|pop)$/;

/** Strips filler and optional "Popp" address on either end. What is left must be the whole command. */
function commandCore(line: string): string {
  let s = line;
  for (let i = 0; i < 4; i++) {
    const next = s
      .replace(LEAD_FILLER, "")
      .replace(LEAD_ADDRESS, "")
      .replace(TRAIL_FILLER, "")
      .replace(TRAIL_ADDRESS, "")
      .trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

/** What a mute command may be aimed at: me, the mic, or Popp. */
const TARGET = "(?:\\s+(?:me|myself|yourself|it|(?:the )?(?:mic|mike|microphone|poppy|popp ?bot|pop ?bot|popp|pop)))?";

/** "mute" and the ways speech-to-text mishears it. */
const MUTE_WORD = "(?:mute|muted|moot|mood|mewt)";

/** Whole-utterance unmute commands. Checked before MUTE_CORE. */
const UNMUTE_CORE = new RegExp(`^(?:un ?${MUTE_WORD}${TARGET}|take me off mute|mic on|turn (?:the )?mic(?:rophone)? (?:back )?on)$`);

/** Whole-utterance mute commands. */
const MUTE_CORE = new RegExp(`^(?:${MUTE_WORD}${TARGET}|go on mute|go mute|put me on mute|on mute|mic off|turn (?:the )?mic(?:rophone)? off)$`);

/** Sentence-ending punctuation that separates clauses in a raw transcript. */
const CLAUSE_END = /[.!?;\u2026]+/;

/** Splits the RAW transcript (before punctuation is stripped) into normalized, non-empty clauses. */
function clausesOf(transcript: string): string[] {
  return transcript
    .split(CLAUSE_END)
    .map(lineOf)
    .filter((c) => c.length > 0);
}

/**
 * Matches one normalized clause as a complete command.
 * Unmute is checked first so "unmute" and "unmute yourself" can never press mute.
 */
function matchCommand(line: string): MuteCommand | null {
  // "mute, mute" (a partial that doubled up) is still one command.
  const deduped = line.replace(/\b(\w+)(?: \1\b)+/g, "$1");
  if (!deduped) return null;
  const core = commandCore(deduped);
  if (UNMUTE_CORE.test(core)) return "unmute";
  if (MUTE_CORE.test(core)) return "mute";
  return null;
}

/**
 * The spoken control for the on-screen mute button.
 * Accepts the command as the whole utterance, or as the standalone FINAL clause after
 * sentence-ending punctuation ("Let's test this. Mute yourself.").
 * A mention earlier in a sentence ("the mute button isn't working") never matches.
 * Unmute is checked first so "unmute" and "unmute yourself" can never press mute.
 */
export function selfMuteCommand(transcript: string): MuteCommand | null {
  const line = lineOf(transcript);
  if (!line) return null;

  // Whole utterance (existing behavior).
  const whole = matchCommand(line);
  if (whole) return whole;

  // Trailing spoken command: only the last clause counts, and it must be the entire command.
  const clauses = clausesOf(transcript);
  if (clauses.length > 1) return matchCommand(clauses[clauses.length - 1]);
  return null;
}

/**
 * One spoken utterance presses mute at most once, however many paths hear it (mic partial/final, probe partial/end).
 * Every handled utterance is remembered, so a late safety-net call can never re-press after a newer command.
 */
export function createVoiceMuteOnce(): (utteranceId: string, press: MuteCommand) => boolean {
  const seen = new Set<string>();
  return (utteranceId, press) => {
    const key = `${utteranceId}:${press}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > 64) seen.delete(seen.values().next().value as string);
    return true;
  };
}

/** One control. The button toggles. The spoken phrase sets mute or unmute. */
export function nextMute(muted: boolean, press: MutePress): boolean {
  if (press === "toggle") return !muted;
  return press === "mute";
}

/**
 * Grok Bot's Mute button is TogglePattern only. "on" means muted.
 * Do not press when the button is already in the wanted state.
 */
export function muteTogglePlan(
  current: GrokMuteState,
  wanted: "on" | "off",
): { needsToggle: boolean; reason: string } {
  if (current === wanted) return { needsToggle: false, reason: "already-" + wanted };
  return { needsToggle: true, reason: "toggle-to-" + wanted };
}

/**
 * Limits the "mute gate" log line. While muted, at most one line per cooldown window.
 * Unmuted resets the gate so the next mute logs once again.
 * Callers should not log a separate "mute held" line per partial.
 */
export function createMuteLogGate(cooldownMs = 15000): { shouldLog(now: number, muted: boolean): boolean; reset(): void } {
  let lastAt: number | null = null;
  return {
    shouldLog(now: number, muted: boolean): boolean {
      if (!muted) {
        lastAt = null;
        return false;
      }
      if (lastAt === null || now < lastAt || now - lastAt >= cooldownMs) {
        lastAt = now;
        return true;
      }
      return false;
    },
    reset(): void {
      lastAt = null;
    },
  };
}
