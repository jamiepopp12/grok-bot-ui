import { speechWords } from "../core/fuzzy";
import { WAKE_SCORE, scorePoppWake, type WakeTune } from "./popp-wake";

/**
 * Speaker check uses SpeechBrain's ECAPA-TDNN recipe when that package is installed.
 * It is not installed with this app. Until it is, the gate stays open.
 * Docs: https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb
 * and https://speechbrain.readthedocs.io/en/latest/API/speechbrain.inference.speaker.html
 * The library's verify_batch default cosine threshold is 0.25. That number is from the
 * SpeechBrain source for SpeakerRecognition.verify_batch; this build did not re-download the model.
 */
export const SPEAKER_THRESHOLD = 0.25;

export const SPEAKER_NEEDS_INSTALL =
  "Speaker check needs SpeechBrain (speechbrain, torch, torchaudio) and the ECAPA model speechbrain/spkrec-ecapa-voxceleb. It is not installed. Wake tuning from your takes still works. Sizes were not measured here; do not install until you approve it.";

export const TRAINING_PHRASES = [
  "Popp Bot",
  "Hey Popp Bot",
  "Hello Popp Bot",
  "What time is it",
  "Transfer me to Homer",
  "That's all",
  "Tell me something useful",
  "I'm heading out",
];

/** Enrolled wake line. Lower than the default so his own misses start to hit. "hop on the bus" stays below it. */
export const ENROLLED_WAKE_THRESHOLD = 0.74;

export type SpeakerDecision = "jamie" | "stranger" | "open";

export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  if (aa === 0 || bb === 0) return 0;
  return dot / Math.sqrt(aa * bb);
}

export function speakerDecision(input: { enrolled: boolean; similarity: number | null; threshold?: number }): SpeakerDecision {
  if (!input.enrolled || input.similarity === null) return "open";
  return input.similarity >= (input.threshold ?? SPEAKER_THRESHOLD) ? "jamie" : "stranger";
}

export function audioQuality(pcm: Float32Array): "ok" | "quiet" | "noisy" {
  if (!pcm.length) return "quiet";
  let sum = 0;
  let clipped = 0;
  for (const sample of pcm) {
    const value = sample ?? 0;
    sum += value * value;
    if (Math.abs(value) >= 0.98) clipped += 1;
  }
  const rms = Math.sqrt(sum / pcm.length);
  if (rms < 0.012) return "quiet";
  if (clipped / pcm.length > 0.02) return "noisy";
  return "ok";
}

/**
 * Takes he actually read. A matched wake is stored as a personal variant and the
 * threshold drops so the next "up bot" style miss is more likely to hit.
 * A fresh profile has no variants and keeps the default threshold.
 */
export function tuneWakeFromTakes(transcripts: string[]): WakeTune & { trained: boolean } {
  const variants: string[] = [];
  for (const line of transcripts) {
    const scored = scorePoppWake(line);
    if (!scored.matched) continue;
    const words = speechWords(line);
    const phrase = words.slice(0, Math.min(4, words.length)).join(" ");
    if (!phrase || variants.includes(phrase)) continue;
    variants.push(phrase);
  }
  if (!variants.length) return { threshold: WAKE_SCORE, variants: [], trained: false };
  return { threshold: ENROLLED_WAKE_THRESHOLD, variants, trained: true };
}

export function jamieAck(decision: SpeakerDecision): string | null {
  if (decision === "jamie") return "Sure, Jamie";
  if (decision === "stranger") return "Who's this?";
  return null;
}
