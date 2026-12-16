/** Sixteen dots, a short wave. More sensitive than the old five-bar meter. Not a ring and not a line under the feet. */
export const MIC_BAR_COUNT = 16;
const MIN_PX = 3;
const MAX_PX = 22;
const TALK_FLOOR = 0.015;

/**
 * Bar heights for the microphone wave.
 * Quiet bars stay at the short rest height so the meter is always visible.
 * While Jamie is talking, the same formula the desk used (`4 + level * 18 * (bar + 1) / 5`)
 * is rocked by a small phase so the row moves instead of sitting as a staircase.
 */
export function micBarHeights(level: number, timeMs: number, talking: boolean): number[] {
  const amp = talking ? Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0)) : 0;
  const heights: number[] = [];
  for (let bar = 0; bar < MIC_BAR_COUNT; bar += 1) {
    if (!talking || amp < TALK_FLOOR) {
      heights.push(MIN_PX);
      continue;
    }
    const phase = 0.45 + 0.55 * Math.sin(timeMs / 140 + bar * 0.72);
    const stair = 4 + amp * 22 * phase;
    heights.push(Math.max(MIN_PX, Math.min(MAX_PX, stair)));
  }
  return heights;
}

/** A short squiggle for speech. Jamie and the bot each get one. It is not drawn under the feet. */
export function speechSquigglePath(level: number, timeMs: number): string {
  const amp = 2 + Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0)) * 8;
  let path = "M0 14";
  for (let x = 6; x <= 72; x += 6) {
    const y = 14 + Math.sin(x / 8 + timeMs / 150) * amp;
    path += ` L${x} ${y.toFixed(1)}`;
  }
  return path;
}
