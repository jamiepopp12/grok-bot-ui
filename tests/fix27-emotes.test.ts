import { describe, expect, it } from "vitest";
import {
  createEmoteRegistry,
  nextIdleDelayMs,
  DEFAULT_EMOTE_SLOTS,
  NON_IDLE_EMOTE_IDS,
} from "../src/secretary/emote-registry";
import manifest from "../assets/popbot/manifest.json";

const manifestNames: string[] = (manifest as Array<{ name: string }>).map((c) => c.name);
const manifestIds = new Set<string>(manifestNames);

const BANNED = ["talking", "listening", "thinking", "sleep", "idle"];
/** Manifest aliases that point at laugh.webm / wave.webm; they are not separate registry slots. */
const ALIASES = ["laughing", "waving"];
const MUST_PICK = [
  "hero-landing",
  "hero-blast",
  "hero-powerup",
  "salute",
  "laugh",
  "excited",
  "happy",
  "surprised",
  "confused",
  "arm-swing",
];

/** Deterministic seeded rng (mulberry32), returns [0, 1). */
function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("fix27 emote registry", () => {
  it("NON_IDLE_EMOTE_IDS covers the core state clips", () => {
    for (const id of BANNED) expect(NON_IDLE_EMOTE_IDS.has(id)).toBe(true);
  });

  it("resolveAvailable contains every manifest clip except core state clips", () => {
    const registry = createEmoteRegistry(DEFAULT_EMOTE_SLOTS);
    const resolvedIds = new Set(registry.resolveAvailable(manifestIds).map((s) => s.id));
    const expected = manifestNames.filter((n) => !BANNED.includes(n) && !ALIASES.includes(n) && n !== "run-left" && n !== "run-right");
    expect(expected.length).toBeGreaterThan(0);
    const missing = expected.filter((n) => !resolvedIds.has(n));
    expect(missing).toEqual([]);
  });

  it("pickRandom never returns core state clips and eventually picks every new emote", () => {
    const registry = createEmoteRegistry(DEFAULT_EMOTE_SLOTS);
    const rng = seededRng(27);
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const slot = registry.pickRandom(manifestIds, rng, null);
      expect(slot).not.toBeNull();
      expect(BANNED).not.toContain(slot!.id);
      seen.add(slot!.id);
    }
    const notPicked = MUST_PICK.filter((id) => !seen.has(id));
    expect(notPicked).toEqual([]);
  });

  it("nextIdleDelayMs stays within 8000..18000", () => {
    const rng = seededRng(1827);
    for (let i = 0; i < 1000; i++) {
      const d = nextIdleDelayMs(rng);
      expect(d).toBeGreaterThanOrEqual(8000);
      expect(d).toBeLessThanOrEqual(18000);
    }
  });

  it("pickRandom never returns lastId when more than one slot is available", () => {
    const registry = createEmoteRegistry(DEFAULT_EMOTE_SLOTS);
    expect(registry.resolveAvailable(manifestIds).length).toBeGreaterThan(1);
    const rng = seededRng(4242);
    let last: string | null = null;
    for (let i = 0; i < 1000; i++) {
      const slot = registry.pickRandom(manifestIds, rng, last);
      expect(slot).not.toBeNull();
      if (last !== null) expect(slot!.id).not.toBe(last);
      last = slot!.id;
    }
  });
});
