export function sapiRate(multiplier: number): number {
  const rate = Math.round((multiplier - 1) * 10);
  return Math.max(-10, Math.min(10, rate));
}

export function pitchPercent(pitch: number): string {
  const pct = Math.round((pitch - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

export function escapeSsml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Original offline delivery: higher pitch, a touch fast, no cloned timbre. */
export function buildSapiSsml(text: string, pitch: number, rate: number, lang = "en-US"): string {
  const spoken = escapeSsml(text.trim());
  const ratePct = Math.round((rate - 1) * 100);
  const rateAttr = `${ratePct >= 0 ? "+" : ""}${ratePct}%`;
  const voiceLang = lang === "en-GB" ? "en-GB" : "en-US";
  return `<?xml version="1.0"?><speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voiceLang}"><prosody pitch="${pitchPercent(pitch)}" rate="${rateAttr}">${spoken}</prosody></speak>`;
}
