import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseEmoteManifest, pickFunEmote, resolveClip, resolveClipById } from "../src/renderer/emotes/manifest";
import { createEmoteRegistry } from "../src/secretary/emote-registry";

const raw: unknown = JSON.parse(
  readFileSync(fileURLToPath(new URL("../assets/popbot/manifest.json", import.meta.url)), "utf8"),
);
const manifest = parseEmoteManifest(raw);
// Stand-in for the Vite glob index: every clip src maps to a fake URL.
const urls = new Map<string, string>(manifest.clips.map((clip) => [clip.src, `app://${clip.src}`]));
const clipIds = new Set(manifest.clips.map((clip) => clip.id));

const NEW_IDS = ["run-left", "run-right", "drink", "drink-coffee"] as const;

function sweep(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i / count);
}

describe("fix27 new clips: manifest", () => {
  it("resolves every new clip with a non-empty src", () => {
    for (const id of NEW_IDS) {
      const byId = resolveClipById(manifest, id, urls);
      expect(byId.src, id).toBeTruthy();
      expect((byId.src ?? "").length, id).toBeGreaterThan(0);
      const byState = resolveClip(manifest, id, urls);
      expect(byState.src, id).toBeTruthy();
    }
  });

  it("keeps the travel and idle-fun categories", () => {
    for (const id of ["run-left", "run-right"]) {
      expect(manifest.clips.find((clip) => clip.id === id)?.category).toBe("travel");
    }
    for (const id of ["drink", "drink-coffee"]) {
      expect(manifest.clips.find((clip) => clip.id === id)?.category).toBe("idle-fun");
    }
  });

  it("does not treat travel clips as core states", () => {
    const core = manifest.clips.filter((clip) => clip.category === "core").map((clip) => clip.id);
    expect(core).not.toContain("run-left");
    expect(core).not.toContain("run-right");
  });

  it("pickFunEmote never returns a travel clip", () => {
    for (const r of sweep(300)) {
      const pick = pickFunEmote(manifest.clips, () => r);
      expect(pick?.category).not.toBe("travel");
    }
  });
});

describe("fix27 new clips: idle registry", () => {
  it("registers drink and drink-coffee with the requested weights", () => {
    const registry = createEmoteRegistry();
    expect(registry.slots.find((s) => s.id === "drink")?.weight).toBe(0.8);
    expect(registry.slots.find((s) => s.id === "drink-coffee")?.weight).toBe(0.6);
    const available = registry.resolveAvailable(clipIds).map((s) => s.id);
    expect(available).toContain("drink");
    expect(available).toContain("drink-coffee");
  });

  it("never lists or picks run-left / run-right, and can pick the drinks", () => {
    const registry = createEmoteRegistry();
    expect(registry.slots.some((s) => s.id === "run-left" || s.id === "run-right")).toBe(false);
    const picked = new Set<string>();
    for (const r of sweep(400)) {
      const slot = registry.pickRandom(clipIds, () => r, null);
      if (slot) picked.add(slot.id);
    }
    expect(picked.has("run-left")).toBe(false);
    expect(picked.has("run-right")).toBe(false);
    expect(picked.has("drink")).toBe(true);
    expect(picked.has("drink-coffee")).toBe(true);
  });

  it("isPickable rejects run clips even if someone registers them", () => {
    const registry = createEmoteRegistry();
    registry.register({ id: "run-left", label: "Run L", category: "idle-fun", weight: 50, durationMs: 4000 });
    registry.register({ id: "x-run", label: "Run R", category: "idle-fun", clipFile: "run-right.webm", weight: 50, durationMs: 4000 });
    const picked = new Set<string>();
    for (const r of sweep(400)) {
      const slot = registry.pickRandom(clipIds, () => r, null);
      if (slot) picked.add(slot.id);
    }
    expect(picked.has("run-left")).toBe(false);
    expect(picked.has("x-run")).toBe(false);
  });
});
