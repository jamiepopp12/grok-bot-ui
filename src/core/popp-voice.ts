/**
 * Popp bot's spoken voice.
 *
 * Engine chain, first installed voice wins:
 * 1. WinRT / OneCore natural voices (Ryan, Thomas) via Windows.Media.SpeechSynthesis
 * 2. OneCore/SAPI desktop voices (George, Hazel) via System.Speech
 * 3. Any other en-GB voice from either engine
 * 4. The Windows default SAPI voice
 *
 * Speech is always synthesized to a WAV buffer. The renderer plays that buffer
 * through Web Audio so the robotic chain can run. Direct SAPI playback is not used.
 */

export const POPP_VOICE_CHAIN = [
  "Microsoft Ryan Online (Natural) - English (United Kingdom)",
  "Microsoft Thomas Online (Natural)",
  "Microsoft George - English (United Kingdom)",
  "Microsoft Hazel",
] as const;

export const POPP_RATE = 1.05;
export const POPP_PITCH = 0.9;
/** Default ring-mod mix. Subtle, inside the 10–15% range. */
export const POPP_ROBOT_DEFAULT = 0.12;
export const POPP_ROBOT_MAX = 0.3;
/** Peak limiter. -1 dBFS. */
export const POPP_LIMIT = 10 ** (-1 / 20);
export const POPP_TEST_LINE = "Good morning, Jamie. All systems are online, and your bots stand ready.";

export interface InstalledVoice {
  name: string;
  culture?: string;
  engine?: "winrt" | "sapi";
}

export interface VoicePick {
  /** Empty name means the engine default. */
  name: string;
  via: "pinned" | "listed" | "en-gb" | "default";
  engine: "winrt" | "sapi" | "default";
  /** Which preference line matched, or "en-GB" / "default". */
  matched: string;
}

function norm(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function sameVoice(installed: string, wanted: string): boolean {
  const left = norm(installed);
  const right = norm(wanted);
  if (!left || !right) return false;
  return left === right || left.startsWith(right) || right.startsWith(left);
}

export function isEnGbVoice(voice: InstalledVoice): boolean {
  const culture = (voice.culture ?? "").toLowerCase();
  if (culture === "en-gb" || culture.startsWith("en-gb")) return true;
  const name = voice.name.toLowerCase();
  return name.includes("united kingdom") || name.includes("en-gb") || name.includes("english (united kingdom)");
}

function findNamed(installed: InstalledVoice[], wanted: string): InstalledVoice | undefined {
  return installed.find((voice) => sameVoice(voice.name, wanted));
}

/**
 * Pick Popp bot's Windows voice. A pinned dropdown choice wins when that
 * voice is installed. Otherwise the preference list, then any en-GB voice,
 * then the engine default.
 */
export function selectPoppVoice(installed: InstalledVoice[], pinned = ""): VoicePick {
  const pin = pinned.trim();
  if (pin) {
    const chosen = findNamed(installed, pin);
    if (chosen) {
      return { name: chosen.name, via: "pinned", engine: chosen.engine ?? "sapi", matched: pin };
    }
  }
  for (const wanted of POPP_VOICE_CHAIN) {
    const chosen = findNamed(installed, wanted);
    if (chosen) {
      return { name: chosen.name, via: "listed", engine: chosen.engine ?? "sapi", matched: wanted };
    }
  }
  const british = installed.find((voice) => isEnGbVoice(voice));
  if (british) {
    return { name: british.name, via: "en-gb", engine: british.engine ?? "sapi", matched: "en-GB" };
  }
  return { name: "", via: "default", engine: "default", matched: "default" };
}

export function poppVoiceHints(pinned = ""): string[] {
  const pin = pinned.trim();
  const hints = pin ? [pin, ...POPP_VOICE_CHAIN] : [...POPP_VOICE_CHAIN];
  const seen = new Set<string>();
  return hints.filter((hint) => {
    const key = norm(hint);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Subtle Jarvis undertone. Ring modulation near 40 Hz, a short 8 ms metallic
 * delay, a gentle band pass, light compression, then a -1 dBFS peak limiter.
 * `amount` is the wet mix. 0 leaves the samples unchanged. The default 0.12
 * is a light touch.
 */
export function applyRoboticEffect(input: Float32Array, sampleRate: number, amount: number): Float32Array {
  const mix = Math.max(0, Math.min(POPP_ROBOT_MAX, amount));
  if (mix <= 0.0001 || input.length === 0 || sampleRate <= 0) return input;
  const out = new Float32Array(input.length);
  const ringHz = 40;
  const delaySamples = Math.max(1, Math.round(sampleRate * 0.008));
  const delay = new Float32Array(delaySamples);
  let cursor = 0;
  const hpCoeff = Math.exp((-2 * Math.PI * 180) / sampleRate);
  const lpCoeff = Math.exp((-2 * Math.PI * 3400) / sampleRate);
  let hp = 0;
  let previous = 0;
  let lp = 0;
  const ringMix = Math.min(0.15, 0.1 + (mix / POPP_ROBOT_MAX) * 0.05);
  for (let i = 0; i < input.length; i++) {
    const dry = input[i] ?? 0;
    const high = hpCoeff * (hp + dry - previous);
    hp = high;
    previous = dry;
    lp = lp + (1 - lpCoeff) * (high - lp);
    const carrier = Math.sin((2 * Math.PI * ringHz * i) / sampleRate);
    const ringed = lp * (1 - ringMix) + lp * carrier * ringMix;
    const echo = delay[cursor] ?? 0;
    const metallic = ringed * 0.9 + echo * 0.2;
    delay[cursor] = ringed * 0.5;
    cursor = (cursor + 1) % delaySamples;
    const abs = Math.abs(metallic);
    out[i] = abs < 0.45 ? metallic : Math.sign(metallic) * (0.45 + (abs - 0.45) * 0.35);
  }
  let peak = 0;
  for (const sample of out) peak = Math.max(peak, Math.abs(sample));
  if (peak > POPP_LIMIT) {
    const gain = POPP_LIMIT / peak;
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * gain;
  }
  return out;
}
