/** Five vertical bars. This is the desk's mic meter, not a ring and not a line under the feet. */
export const MIC_BAR_COUNT = 5;
const MIN_PX = 3;
const MAX_PX = 16;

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
    if (!talking || amp < 0.04) {
      heights.push(MIN_PX);
      continue;
    }
    const phase = 0.72 + 0.28 * Math.sin(timeMs / 160 + bar * 0.95);
    const stair = 4 + amp * 18 * ((bar + 1) / MIC_BAR_COUNT) * phase;
    heights.push(Math.max(MIN_PX, Math.min(MAX_PX, stair)));
  }
  return heights;
}
