import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

function read(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

describe("fix27: Popp Bot never produces speech", () => {
  it("secretary chrome sets speaks: false", () => {
    const src = read("src/secretary/chrome.ts");
    expect(src).toMatch(/speaks:\s*false/);
  });

  it("main.ts speak handler guards on secretaryChrome().speaks before any TTS call", () => {
    const src = read("src/main/main.ts");
    const guard = src.indexOf("if (!secretaryChrome().speaks)");
    const tts = src.indexOf("speakJobs.set");
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(tts).toBeGreaterThanOrEqual(0);
    expect(guard).toBeLessThan(tts);
  });

  describe("secretary renderer path never calls speech", () => {
    const files = [
      "src/renderer/useSecretary.ts",
      "src/renderer/components/SecretaryOverlay.tsx",
      "src/renderer/components/LivingActor.tsx",
      "src/renderer/components/RoomProps.tsx",
    ];
    const banned = /\bbridge\.speak\b|\bspeakBrowser\b|speechSynthesis|sapi-speak|\.speak\(/;
    for (const rel of files) {
      it(`${rel} has no speech calls`, () => {
        expect(read(rel)).not.toMatch(banned);
      });
    }
  });

  it("only useDesk.ts and audio/mic.ts under src/renderer reference speakBrowser", () => {
    const rendererDir = path.join(root, "src/renderer");
    const allowed = new Set(["useDesk.ts", "audio/mic.ts"]);
    const exts = new Set([".ts", ".tsx", ".js", ".jsx", ".mts", ".cts"]);
    const offenders: string[] = [];
    for (const file of walk(rendererDir)) {
      if (!exts.has(path.extname(file))) continue;
      const rel = path.relative(rendererDir, file).split(path.sep).join("/");
      if (allowed.has(rel)) continue;
      if (/speakBrowser/.test(readFileSync(file, "utf8"))) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("windows/sapi-speak.ps1 no longer contains MakeGenericMethod", () => {
    const src = read("windows/sapi-speak.ps1");
    expect(src).not.toContain("MakeGenericMethod");
  });
});
