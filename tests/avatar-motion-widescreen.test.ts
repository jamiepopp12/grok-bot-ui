// Suggested destination: tests/avatar-motion-widescreen.test.ts (not run yet).
import { describe, expect, it } from "vitest";
import { initialMotion, stepMotion, widescreenBounds, widescreenMotionMode } from "../src/renderer/avatar-motion";

const idle = {
  roam: true,
  pinned: false,
  saver: false,
  phase: "idle",
  listening: false,
  talking: false,
  funny: false,
  waking: false,
  sleeping: false,
};

describe("widescreen Popp Bot bounds", () => {
  const W = 1920;
  const H = 1080;
  const AW = 180;
  const AH = 300;
  const opts = { widescreen: true };

  it("ping-pongs across the whole width, flips facing, and never drops below footY", () => {
    const b = widescreenBounds(W, H, AW, AH);
    expect(b.xMax - b.xMin).toBeGreaterThan(W * 0.8);
    let s = { ...initialMotion(W, H, AW, AH, opts), mode: "walk" as const };
    const faces = new Set<number>();
    let minX = Infinity;
    let maxX = -Infinity;
    for (let step = 0; step < 2000; step += 1) {
      s = stepMotion(s, step * 16, W, H, AW, AH, opts);
      faces.add(s.face);
      minX = Math.min(minX, s.x);
      maxX = Math.max(maxX, s.x);
      expect(s.x).toBeGreaterThanOrEqual(b.xMin);
      expect(s.x).toBeLessThanOrEqual(b.xMax);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y + AH).toBeLessThanOrEqual(b.footY + 1e-9);
      expect(b.footY).toBeLessThanOrEqual(H);
    }
    expect(faces).toEqual(new Set([1, -1]));
    expect(minX).toBe(b.xMin);
    expect(maxX).toBe(b.xMax);
  });

  it("freezes x and facing when the mode is not walk", () => {
    let s = { ...initialMotion(W, H, AW, AH, opts), mode: "walk" as const };
    for (let step = 0; step < 300; step += 1) s = stepMotion(s, step * 16, W, H, AW, AH, opts);
    const held = stepMotion({ ...s, mode: "settle" }, 5000, W, H, AW, AH, opts);
    expect(held.x).toBe(s.x);
    expect(held.face).toBe(s.face);
  });

  it("walks only when idle and holds still for transfers and reactions", () => {
    expect(widescreenMotionMode(idle)).toBe("walk");
    expect(widescreenMotionMode({ ...idle, phase: "transferring" })).toBe("settle");
    expect(widescreenMotionMode({ ...idle, reacting: true })).toBe("settle");
    expect(widescreenMotionMode({ ...idle, talking: true })).toBe("settle");
  });
});
