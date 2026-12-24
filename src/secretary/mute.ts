import type { GrokMuteState } from "./call-signals";

export type MuteCommand = "mute" | "unmute";
export type MutePress = "toggle" | MuteCommand;

/** Kept so older imports of ToggleRead still compile. */
export type ToggleRead = GrokMuteState;

function lineOf(transcript: string): string {
  return transcript.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Spoken phrases that press unmute. Checked before MUTE_PATTERNS. */
const UNMUTE_PATTERNS: readonly RegExp[] = [
  /\bunmute yourself\b/,
  /\bunmute (?:the )?(?:mic|microphone|popp ?bot|pop ?bot)\b/,
  /^(?:(?:hey|ok|okay)\s+)?(?:popp ?bot\s+|pop ?bot\s+)?(?:please\s+)?(?:can you\s+|could you\s+)?unmute(?:\s+(?:me|now|please|mic|the mic|microphone))?$/,
  /\bturn (?:the )?mic(?:rophone)? (?:back )?on\b/,
];

/** Spoken phrases that press mute. */
const MUTE_PATTERNS: readonly RegExp[] = [
  /\bmute yourself\b/,
  /\bmute (?:the )?(?:mic|microphone|popp ?bot|pop ?bot)\b/,
  /^(?:(?:hey|ok|okay)\s+)?(?:popp ?bot\s+|pop ?bot\s+)?(?:please\s+)?(?:can you\s+|could you\s+)?mute(?:\s+(?:me|now|please|mic|the mic|microphone))?$/,
  /\bgo on mute\b/,
  /\bturn (?:the )?mic(?:rophone)? off\b/,
];

/**
 * The spoken control for the on-screen mute button.
 * Unmute is checked first so "unmute" and "unmute yourself" can never press mute.
 */
export function selfMuteCommand(transcript: string): MuteCommand | null {
  const line = lineOf(transcript);
  if (!line) return null;
  if (UNMUTE_PATTERNS.some((re) => re.test(line))) return "unmute";
  if (MUTE_PATTERNS.some((re) => re.test(line))) return "mute";
  return null;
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
