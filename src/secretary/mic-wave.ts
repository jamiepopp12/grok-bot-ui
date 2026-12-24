/** Sixteen dots, a short wave. More sensitive than the old five-bar meter. Not a ring and not a line under the feet. */
export const MIC_BAR_COUNT = 16;
const MIN_PX = 3;
const MAX_PX = 22;
const TALK_FLOOR = 0.08;

/** Per-frame (16 ms) smoothing coefficients for smoothMicLevel. */
const FRAME_MS = 16;
const ATTACK_PER_FRAME = 0.55;
const RELEASE_PER_FRAME = 0.18;
const SMOOTH_SILENCE = 0.005;

/** Fill fraction of the meter right at the gate floor; normal talking lands between this and ~0.9. */
const FILL_AT_FLOOR = 0.5;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Smooth a raw mic level toward a target: fast attack so speech onsets show immediately,
 * slower release so the bars fall gently instead of flickering.
 * Coefficients are per 16 ms frame and are rescaled for other frame times.
 * Returns 0 for non-finite results or anything below 0.005.
 */
export function smoothMicLevel(current: number, target: number, dtMs = FRAME_MS): number {
  const from = clamp01(current);
  const to = clamp01(target);
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : FRAME_MS;
  const base = to > from ? ATTACK_PER_FRAME : RELEASE_PER_FRAME;
  const coef = 1 - Math.pow(1 - base, dt / FRAME_MS);
  const next = from + (to - from) * coef;
  if (!Number.isFinite(next)) return 0;
  const clamped = Math.max(0, Math.min(1, next));
  return clamped < SMOOTH_SILENCE ? 0 : clamped;
}

/** Perceptual loudness: blend of a log curve and a power curve, both 0..1 over amp 0..1. */
function perceptual(amp: number): number {
  const logPart = Math.log1p(amp * 18) / Math.log1p(18);
  const powPart = Math.pow(amp, 0.55);
  return 0.6 * logPart + 0.4 * powPart;
}

/**
 * How full the meter is (0..1) for a gated amplitude at or above TALK_FLOOR.
 * Starts at FILL_AT_FLOOR (50%) at the gate, reaches roughly 85% around level 0.25,
 * and reaches 100% at full scale.
 */
function meterFill(amp: number): number {
  const lo = perceptual(TALK_FLOOR);
  const hi = perceptual(1);
  const norm = Math.max(0, Math.min(1, (perceptual(amp) - lo) / (hi - lo)));
  return FILL_AT_FLOOR + (1 - FILL_AT_FLOOR) * Math.pow(norm, 0.35);
}

/**
 * Bar heights for the microphone wave.
 * Below the talk floor (or when not talking) every bar rests at MIN_PX.
 * Above it, a perceptual curve sets the overall fill and a multi-harmonic wave with
 * center emphasis shapes the row so it moves with the voice instead of sitting as a staircase.
 */
export function micBarHeights(level: number, timeMs: number, talking: boolean): number[] {
  const amp = talking ? clamp01(level) : 0;
  const heights: number[] = [];

  if (!talking || amp < TALK_FLOOR) {
    for (let bar = 0; bar < MIC_BAR_COUNT; bar += 1) heights.push(MIN_PX);
    return heights;
  }

  const t = Number.isFinite(timeMs) ? timeMs : 0;
  const fill = meterFill(amp);
  const center = (MIC_BAR_COUNT - 1) / 2;
  const span = MAX_PX - MIN_PX;

  for (let bar = 0; bar < MIC_BAR_COUNT; bar += 1) {
    // Center emphasis: middle bars reach full fill, edge bars about 55%.
    const pos = (bar - center) / center;
    const envelope = 1 - 0.45 * pos * pos;

    // Three harmonics at different speeds and spatial frequencies, summed to -1..1.
    const wave =
      0.5 * Math.sin(t / 140 + bar * 0.72) +
      0.3 * Math.sin(t / 90 - bar * 1.13) +
      0.2 * Math.sin(t / 57 + bar * 1.9);
    const wave01 = 0.5 + 0.5 * wave;
    const modulation = 0.65 + 0.35 * wave01;

    const px = MIN_PX + span * fill * envelope * modulation;
    heights.push(Math.max(MIN_PX, Math.min(MAX_PX, px)));
  }
  return heights;
}
