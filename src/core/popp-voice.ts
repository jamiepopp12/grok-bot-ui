/**
 * Popp Bot's spoken voice. JARVIS-like: calm, crisp, refined male, with a
 * light sheen. This is a style, not a copy of any actor.
 *
 * When an xAI key is saved, speech uses the Rex voice. Otherwise the first
 * installed voice in this order:
 * 1. Guy Online, Christopher Online, or Ryan Online, English (United States)
 * 2. Microsoft David
 * 3. Any other en-US male voice
 * 4. The Windows default
 *
 * The English (United Kingdom) pack is not required and is not preferred.
 * Speech is synthesized to audio and played through Web Audio. The sheen
 * stays under -1 dBFS.
 */

export const POPP_XAI_VOICE = "rex";
export const POPP_XAI_SPEED = 0.96;

export const POPP_VOICE_CHAIN = [
  "Microsoft Guy Online (Natural) - English (United States)",
  "Microsoft Christopher Online (Natural) - English (United States)",
  "Microsoft Ryan Online (Natural) - English (United States)",
  "Microsoft David",
] as const;

/** A touch under conversational speed, so the line stays measured. */
export const POPP_RATE = 0.96;
/** Slightly below the engine default. Refined, not a cartoon drop. */
export const POPP_PITCH = 0.94;
/** Wet mix for the sheen. Light enough to stay clean. */
export const POPP_ROBOT_DEFAULT = 0.06;
export const POPP_ROBOT_MAX = 0.3;
/** Peak limiter. -1 dBFS. */
export const POPP_LIMIT = 10 ** (-1 / 20);
export const POPP_TEST_LINE = "Good evening, Jamie. All systems are online.";

export interface InstalledVoice {
  name: string;
  culture?: string;
  engine?: "winrt" | "sapi";
}

export interface VoicePick {
  /** Empty name means the engine default. */
  name: string;
  via: "pinned" | "listed" | "male" | "default";
  engine: "winrt" | "sapi" | "default";
  matched: string;
}

const FEMALE = /zira|aria|jenny|susan|hazel|michelle|sonia|libby|heera|eva|natasha|sara/;

function norm(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function sameVoice(installed: string, wanted: string): boolean {
  const left = norm(installed);
  const right = norm(wanted);
  if (!left || !right) return false;
  return left === right || left.startsWith(right) || right.startsWith(left);
}

export function isEnUsMale(voice: InstalledVoice): boolean {
  const culture = (voice.culture ?? "").toLowerCase();
  const name = voice.name.toLowerCase();
  const states = culture.startsWith("en-us") || name.includes("united states");
  if (!states || FEMALE.test(name)) return false;
  return true;
}

function findNamed(installed: InstalledVoice[], wanted: string): InstalledVoice | undefined {
  return installed.find((voice) => sameVoice(voice.name, wanted));
}

/**
 * Pick the offline voice. A pinned dropdown choice wins when that voice is
 * installed. Otherwise the US male list, then any other en-US male, then
 * the engine default.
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
  const male = installed.find((voice) => isEnUsMale(voice));
  if (male) {
    return { name: male.name, via: "male", engine: male.engine ?? "sapi", matched: "en-US male" };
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

/** xAI Rex when a key is saved. Otherwise the offline male voice. */
export function poppTtsPreference(hasXaiKey: boolean): "xai" | "offline" {
  return hasXaiKey ? "xai" : "offline";
}

/**
 * A light metallic sheen. Short ring, a very small delay, then a -1 dBFS
 * limiter so the line cannot clip. `amount` 0 leaves the samples unchanged.
 */
export function applyRoboticEffect(input: Float32Array, sampleRate: number, amount: number): Float32Array {
  const mix = Math.max(0, Math.min(POPP_ROBOT_MAX, amount));
  if (mix <= 0.0001 || input.length === 0 || sampleRate <= 0) return input;
  const out = new Float32Array(input.length);
  const ringHz = 36;
  const delaySamples = Math.max(1, Math.round(sampleRate * 0.006));
  const delay = new Float32Array(delaySamples);
  let cursor = 0;
  const hpCoeff = Math.exp((-2 * Math.PI * 160) / sampleRate);
  const lpCoeff = Math.exp((-2 * Math.PI * 3800) / sampleRate);
  let hp = 0;
  let previous = 0;
  let lp = 0;
  const ringMix = Math.min(0.08, 0.03 + (mix / POPP_ROBOT_MAX) * 0.05);
  for (let i = 0; i < input.length; i++) {
    const dry = input[i] ?? 0;
    const high = hpCoeff * (hp + dry - previous);
    hp = high;
    previous = dry;
    lp = lp + (1 - lpCoeff) * (high - lp);
    const carrier = Math.sin((2 * Math.PI * ringHz * i) / sampleRate);
    const ringed = lp * (1 - ringMix) + lp * carrier * ringMix;
    const echo = delay[cursor] ?? 0;
    const metallic = ringed * 0.94 + echo * 0.08;
    delay[cursor] = ringed * 0.35;
    cursor = (cursor + 1) % delaySamples;
    const blended = dry * (1 - mix) + metallic * mix;
    const abs = Math.abs(blended);
    out[i] = abs < 0.7 ? blended : Math.sign(blended) * (0.7 + (abs - 0.7) * 0.25);
  }
  let peak = 0;
  for (const sample of out) peak = Math.max(peak, Math.abs(sample));
  if (peak > POPP_LIMIT) {
    const gain = POPP_LIMIT / peak;
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * gain;
  }
  return out;
}
