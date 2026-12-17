export type MuteCommand = "mute" | "unmute";
export type MutePress = "toggle" | MuteCommand;

function lineOf(transcript: string): string {
  return transcript.toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
}

/** The spoken control for the on-screen mute button. "Mute yourself" presses mute. */
export function selfMuteCommand(transcript: string): MuteCommand | null {
  const line = lineOf(transcript);
  if (!line) return null;
  if (/\bunmute yourself\b/.test(line)) return "unmute";
  if (/\bmute yourself\b/.test(line)) return "mute";
  return null;
}

/** One control. The button toggles. The spoken phrase sets mute or unmute. */
export function nextMute(muted: boolean, press: MutePress): boolean {
  if (press === "toggle") return !muted;
  return press === "mute";
}

export type ToggleRead = "on" | "off" | "indeterminate";

/**
 * Grok Bot's Mute button is TogglePattern only. On means muted.
 * Return "already" when the button is already in the requested state so a second phrase does not flip it.
 */
export function muteTogglePlan(current: ToggleRead, wantMuted: boolean): "already" | "toggle" {
  if (current === "indeterminate") return "toggle";
  if ((current === "on") === wantMuted) return "already";
  return "toggle";
}
