import type { GrokMuteState } from "./call-signals";

export type MuteCommand = "mute" | "unmute";
export type MutePress = "toggle" | MuteCommand;

/** Kept so older imports of ToggleRead still compile. */
export type ToggleRead = GrokMuteState;

function lineOf(transcript: string): string {
  return transcript.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * The spoken control for the on-screen mute button.
 * Unmute is checked first so "unmute" and "unmute yourself" can never press mute.
 */
export function selfMuteCommand(transcript: string): MuteCommand | null {
  const line = lineOf(transcript);
  if (!line) return null;
  if (/\bunmute yourself\b/.test(line)) return "unmute";
  if (/^(?:please )?(?:can you |could you )?unmute(?: please)?$/.test(line)) return "unmute";
  if (/\bmute yourself\b/.test(line)) return "mute";
  if (/^(?:please )?(?:can you |could you )?mute(?: please)?$/.test(line)) return "mute";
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
