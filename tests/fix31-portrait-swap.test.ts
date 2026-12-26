// @vitest-environment node
//
// fix31: portrait swap and the End Call button. Source/CSS checks only: the files are located by name
// under src/ so a folder move does not break the test.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function findSource(fileName: string, dir: string = join(ROOT, "src")): string | null {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      const hit = findSource(fileName, full);
      if (hit) return hit;
    } else if (entry === fileName) {
      return full;
    }
  }
  return null;
}

function readSource(fileName: string): string {
  const path = findSource(fileName);
  if (!path) throw new Error(`${fileName} not found under src/`);
  return readFileSync(path, "utf8");
}

describe("fix31: portrait-swap.css", () => {
  const css = readSource("portrait-swap.css");

  it("shows the whole portrait with object-fit: contain", () => {
    expect(css).toMatch(/object-fit:\s*contain/);
  });

  it("crossfades in 150 ms", () => {
    expect(css).toMatch(/\b150ms\b|\b0?\.15s\b/);
    expect(css).toMatch(/opacity|animation|transition/);
  });
});

describe("fix31: SecretaryOverlay", () => {
  const overlay = readSource("SecretaryOverlay.tsx");

  it("uses usePortraitSwap", () => {
    expect(overlay).toMatch(/usePortraitSwap\s*\(/);
  });

  it("keys the portrait img by its src so a new portrait remounts and crossfades", () => {
    expect(overlay).toMatch(/<img\b[\s\S]*?\bkey=\{[^}]*\bsrc\b[^}]*\}/);
  });

  it('has an End Call button with data-testid="end-call"', () => {
    expect(overlay).toMatch(/data-testid=["']end-call["']/);
  });

  it('renders End Call only when desk.status !== "idle"', () => {
    expect(overlay).toMatch(/const showEndCall = desk\.status !== "idle";/);
    expect(overlay).toMatch(/\{showEndCall \? \([\s\S]{0,400}?data-testid="end-call"/);
    // The testid appears once: there is no unconditional second copy.
    expect(overlay.match(/data-testid=["']end-call["']/g)?.length).toBe(1);
  });
});
