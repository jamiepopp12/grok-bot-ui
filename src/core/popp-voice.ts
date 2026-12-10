/**
 * Popp Bot's spoken voice. JARVIS-like: calm, crisp, refined male, with a
 * light sheen. This is a style, not a copy of any actor.
 *
 * When an xAI key is saved, speech uses Leo. xAI documents Leo as the
 * authoritative British male voice. Altair is more "refined" on paper, but
 * the docs do not call it male or British. Leo at a slower speed is the
 * closest butler delivery. Otherwise the first installed voice in this order:
 * 1. Guy Online, Christopher Online, or Ryan Online, English (United States)
 * 2. Microsoft David
 * 3. Any other en-US male voice
 * 4. The Windows default
 *
 * The English (United Kingdom) pack is not required and is not preferred.
 * Speech is synthesized to audio and played through Web Audio. The sheen
 * stays under -1 dBFS.
 */

export const POPP_XAI_VOICE = "leo";
/** Slower than conversation so the British delivery stays measured. */
export const POPP_XAI_SPEED = 0.88;

export const POPP_VOICE_CHAIN = [
  "Microsoft Guy Online (Natural) - English (United States)",
  "Microsoft Christopher Online (Natural) - English (United States)",
  "Microsoft Ryan Online (Natural) - English (United States)",
  "Microsoft David",
] as const;

/** A touch under conversational speed, so the line stays measured. */
export const POPP_RATE = 0.92;
/** Slightly below the engine default. Refined, not a cartoon drop. */
export const POPP_PITCH = 0.9;
/** Wet mix for a short room. Not a vocoder. */
export const POPP_ROBOT_DEFAULT = 0.16;
export const POPP_ROBOT_MAX = 0.3;
/** Peak limiter. -1 dBFS. */
export const POPP_LIMIT = 10 ** (-1 / 20);
/**
 * App volume after the clip is normalized to the limiter.
 * 1 is full clean level. This does not change the Windows master volume.
 */
export const VOICE_VOLUME_DEFAULT = 1;
export const VOICE_VOLUME_MIN = 0;
export const VOICE_VOLUME_MAX = 1;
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
 * A short room, not a vocoder. Four quiet delays, then a -1 dBFS limiter.
 * `amount` 0 leaves the samples unchanged.
 */
export function applyRoboticEffect(input: Float32Array, sampleRate: number, amount: number): Float32Array {
  const mix = Math.max(0, Math.min(POPP_ROBOT_MAX, amount));
  if (mix <= 0.0001 || input.length === 0 || sampleRate <= 0) return input;
  const out = new Float32Array(input.length);
  const taps = [0.013, 0.021, 0.029, 0.037].map((seconds, index) => ({
    at: 0,
    gain: [0.34, 0.22, 0.14, 0.08][index] ?? 0.1,
    buf: new Float32Array(Math.max(1, Math.round(sampleRate * seconds))),
  }));
  for (let i = 0; i < input.length; i++) {
    const dry = input[i] ?? 0;
    let wet = 0;
    for (const delay of taps) {
      const echo = delay.buf[delay.at] ?? 0;
      wet += echo * delay.gain;
      delay.buf[delay.at] = dry + echo * 0.2;
      delay.at = (delay.at + 1) % delay.buf.length;
    }
    out[i] = dry * (1 - mix * 0.22) + wet * mix;
  }
  let peak = 0;
  for (const sample of out) peak = Math.max(peak, Math.abs(sample));
  if (peak > POPP_LIMIT) {
    const gain = POPP_LIMIT / peak;
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * gain;
  }
  return out;
}

/** Soft ceiling at -1 dBFS. Quiet samples pass through unchanged. */
export function shapeSample(sample: number): number {
  const abs = Math.abs(sample);
  const knee = POPP_LIMIT * 0.9;
  if (abs <= knee) return sample;
  const over = (abs - knee) / Math.max(0.0001, 1 - knee);
  return Math.sign(sample) * Math.min(POPP_LIMIT, knee + (POPP_LIMIT - knee) * Math.tanh(over));
}

export interface AudioLevels {
  peak: number;
  rms: number;
}

export function audioLevels(input: Float32Array): AudioLevels {
  let peak = 0;
  let sum = 0;
  const count = Math.max(1, input.length);
  for (let i = 0; i < input.length; i++) {
    const sample = input[i] ?? 0;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
    sum += sample * sample;
  }
  return { peak, rms: Math.sqrt(sum / count) };
}

/**
 * Bring the peak up to the limiter, then apply the app volume.
 * Volume 1 is as loud as the ceiling allows. It does not multiply past that.
 */
export function renderPlayback(input: Float32Array, volume: number): { samples: Float32Array; before: AudioLevels; after: AudioLevels } {
  const before = audioLevels(input);
  const vol = Number.isFinite(volume) ? Math.min(VOICE_VOLUME_MAX, Math.max(VOICE_VOLUME_MIN, volume)) : VOICE_VOLUME_DEFAULT;
  const makeup = before.peak > 0.00001 ? POPP_LIMIT / before.peak : 1;
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = shapeSample((input[i] ?? 0) * makeup * vol);
  return { samples: out, before, after: audioLevels(out) };
}

/** Saved copies used a 0.5–3 slider whose default was 2. That default becomes full clean level. */
export function migrateVoiceVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return VOICE_VOLUME_DEFAULT;
  if (value > 1) {
    if (Math.abs(value - 2) < 0.001) return 1;
    return Math.min(1, Math.max(0, value / 3));
  }
  return Math.min(1, Math.max(0, value));
}

/** Normalize, then apply volume, then the ceiling. */
export function applyPlaybackGain(input: Float32Array, gain: number): Float32Array {
  return renderPlayback(input, migrateVoiceVolume(gain)).samples;
}

/** "default" is not a real output device. Empty means the system speakers. */
export function playbackSink(deviceId: string | undefined): string {
  const id = (deviceId ?? "").trim();
  if (!id || id === "default" || id === "communications") return "";
  return id;
}
