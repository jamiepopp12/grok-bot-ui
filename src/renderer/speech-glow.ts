/**
 * Smooth attack/release envelope for Popp Bot's talking glow.
 * Keeps the rim glow organic, audio-reactive, and completely free of flicker.
 * Pure module: no DOM or React dependencies.
 */

export const GLOW_ATTACK_MS = 70;
export const GLOW_RELEASE_MS = 220;
export const GLOW_DEADZONE = 0.04;
export const GLOW_TALK_FLOOR = 0.34;
export const GLOW_TALK_CEIL = 1.0;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/**
 * Compute target glow intensity in [0, 1] from talking state and raw audio level.
 * Only glows when talking is true; when talking is false, target is strictly 0.
 * When talking is true and audio level is below deadzone (e.g. between syllables or
 * before speaker meter reports), holds a soft, steady cadence floor without flickering.
 */
export function targetSpeechGlow(rawLevel: number, talking: boolean, elapsedMs = 0): number {
  if (!talking) return 0;
  const level = clamp01(rawLevel);
  if (level <= GLOW_DEADZONE) {
    // Gentle organic vocal cadence floor so glow never flickers to zero mid-sentence.
    const t = Number.isFinite(elapsedMs) ? elapsedMs * 0.0045 : 0;
    const wave = 0.5 + 0.5 * Math.sin(t) * Math.cos(t * 0.63);
    return GLOW_TALK_FLOOR + wave * 0.14;
  }
  const norm = (level - GLOW_DEADZONE) / (1 - GLOW_DEADZONE);
  // Subtle ease-out curve so normal speech sits nicely in the 0.55..0.92 sweet spot.
  const shaped = 1 - Math.pow(1 - clamp01(norm), 1.65);
  return clamp01(GLOW_TALK_FLOOR + shaped * (GLOW_TALK_CEIL - GLOW_TALK_FLOOR));
}

/**
 * Advance smoothed glow toward target using exponential attack/release smoothing.
 */
export function stepSpeechGlow(
  current: number,
  rawLevel: number,
  talking: boolean,
  dtMs: number,
  elapsedMs = 0,
): number {
  const cur = clamp01(current);
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? Math.min(dtMs, 100) : 16;
  const target = targetSpeechGlow(rawLevel, talking, elapsedMs);
  const tau = target >= cur ? GLOW_ATTACK_MS : GLOW_RELEASE_MS;
  const alpha = 1 - Math.exp(-dt / tau);
  const next = cur + (target - cur) * alpha;
  if (!talking && next < 0.004) return 0;
  return clamp01(next);
}
