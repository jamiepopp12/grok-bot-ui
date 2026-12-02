/** Default-render peaks in the diagnostic were 0 at rest and 0.2–0.75 while the bot spoke. */
export const CALL_AUDIO_PEAK = 0.02;

export interface AudioSessionPeak {
  name: string;
  peak: number;
  pid?: number;
}

export function sessionProcessName(name: string): string {
  return name.replace(/\.exe$/i, "").trim().toLowerCase();
}

export function isGrokBotSession(name: string): boolean {
  return sessionProcessName(name) === "grok bot";
}

/**
 * Prefer the Grok Bot audio session. The diagnostic's per-session list came back empty
 * while the default render meter still showed the reply, so an empty list uses that meter.
 */
export function callAudioFromHost(input: {
  sessions?: AudioSessionPeak[];
  renderPeak?: number;
}): { peak: number; source: "session" | "render" } {
  const grok = (input.sessions ?? []).filter((session) => isGrokBotSession(session.name));
  if (grok.length) {
    return { peak: Math.max(...grok.map((session) => session.peak)), source: "session" };
  }
  return { peak: input.renderPeak ?? 0, source: "render" };
}

export function callAudioActive(peak: number): boolean {
  return peak >= CALL_AUDIO_PEAK;
}
