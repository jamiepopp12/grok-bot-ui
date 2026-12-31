import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stepSpeechGlow, targetSpeechGlow, GLOW_TALK_FLOOR } from "../src/renderer/speech-glow";
import { BACK_SCALE, FRONT_SCALE, depthToScale, routinePoseAt, routineDurationMs } from "../src/renderer/stage-life";
import { catClipForMode, stepCatBehavior } from "../src/renderer/components/RoomProps";
import { gateReaction, matchEmoteCommand, reactionFromLine, pickWithoutRecent } from "../src/secretary/call-emote";
import { parseEmoteManifest, pickFunEmote } from "../src/renderer/emotes/manifest";

const repoRoot = new URL("../", import.meta.url);

describe("Target 1: talking glow smooth envelope and no room spill", () => {
  it("stays strictly 0 when not talking", () => {
    expect(targetSpeechGlow(0.9, false)).toBe(0);
    expect(stepSpeechGlow(0, 0.9, false, 16)).toBe(0);
  });

  it("smoothly attacks on talking start and smoothly releases on talking end without jumping", () => {
    let g = 0;
    const attackSteps: number[] = [];
    for (let i = 0; i < 12; i++) {
      g = stepSpeechGlow(g, 0.85, true, 16, i * 16);
      attackSteps.push(g);
    }
    expect(attackSteps[0]).toBeGreaterThan(0);
    expect(attackSteps[0]).toBeLessThan(0.5);
    expect(attackSteps[attackSteps.length - 1]).toBeGreaterThan(0.75);
    for (let i = 1; i < attackSteps.length; i++) {
      expect(attackSteps[i]).toBeGreaterThanOrEqual(attackSteps[i - 1] - 1e-6);
    }

    const releaseSteps: number[] = [];
    for (let i = 0; i < 30; i++) {
      g = stepSpeechGlow(g, 0, false, 32, i * 32);
      releaseSteps.push(g);
    }
    expect(releaseSteps[0]).toBeGreaterThan(0.5);
    expect(releaseSteps[releaseSteps.length - 1]).toBeLessThan(0.05);
  });

  it("holds a gentle vocal cadence floor when talking with quiet meter (no flicker to zero)", () => {
    const val = targetSpeechGlow(0, true, 500);
    expect(val).toBeGreaterThanOrEqual(GLOW_TALK_FLOOR);
    expect(val).toBeLessThanOrEqual(0.55);
  });

  it("does not pulse the room ambient overlay or stack an outer drop-shadow on .living-actor", () => {
    const css = readFileSync(new URL("src/renderer/room-stage.css", repoRoot), "utf8");
    expect(css).not.toContain("@keyframes room-talk-pulse");
    expect(css).not.toContain("var(--speech-glow) * 30px");
  });
});

describe("Target 2: offline-sealed video alpha and no clip-fade opacity flash", () => {
  it("EmotePlayer needs no runtime popp-joint-underlay hack now that video alpha holes are sealed offline", () => {
    const src = readFileSync(new URL("src/renderer/emotes/EmotePlayer.tsx", repoRoot), "utf8");
    expect(src).not.toContain('className="popp-joint-underlay"');
    expect(src).not.toContain("feMorphology");
  });

  it("LivingActor applies talking glow tightly on .emote-stage without costly feMorphology", () => {
    const src = readFileSync(new URL("src/renderer/components/LivingActor.tsx", repoRoot), "utf8");
    expect(src).not.toContain("feMorphology");
    expect(src).toContain('.living-actor[data-living-state="talk"] .emote-stage');
  });

  it("room-stage.css never dips .living-clip-fade to opacity 0 on fading", () => {
    const css = readFileSync(new URL("src/renderer/room-stage.css", repoRoot), "utf8");
    expect(css).not.toMatch(/\.living-clip-fade\[data-fading="true"\]/);
  });
});

describe("Target 3: Popp Cat natural idle behaviors and Zzz", () => {
  it("maps natural idle flavors (stretch, look, tail-flick, play, nap) to valid clips", () => {
    expect(catClipForMode("groom", false, false, "stretch")).toBe("groom");
    expect(catClipForMode("sit", false, false, "look")).toBe("sit");
    expect(catClipForMode("sit", false, false, "tail-flick")).toBe("sit");
    expect(catClipForMode("pounce", false, false, "play")).toBe("pounce");
    expect(catClipForMode("sit", false, false, "nap")).toBe("sleep");
    expect(catClipForMode("sit", false, true, "nap")).toBe("sit");
    expect(catClipForMode("pounce", true, false, "play")).toBe("sleep");
  });

  it("cycles through multiple distinct idle behaviors and flavors over time without getting stuck", () => {
    let cat: { x: number; y: number; facing: 1 | -1; mode: "sit" | "groom" | "wander" | "follow" | "trot" | "chase" | "pounce"; targetX: number; targetY: number; modeUntil: number; flavor?: string } = {
      x: 0.25, y: 0.8, facing: 1, mode: "sit", targetX: 0.25, targetY: 0.8, modeUntil: 0,
    };
    const seen = new Set<string>();
    let now = 1000;
    for (let i = 0; i < 800; i++) {
      now += 100;
      cat = stepCatBehavior(cat as Parameters<typeof stepCatBehavior>[0], 0.5, 0.75, now, 0.033, false, null);
      seen.add(cat.flavor ?? cat.mode);
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });
});

describe("Target 4: wider emote variety without close repeats and strict voice commands", () => {
  it("pickWithoutRecent avoids recently played emotes", () => {
    const pool = ["dance-groove", "dance-robot", "dance-shuffle", "dance-spin", "dance-floss"];
    const recent = ["dance-groove", "dance-robot", "dance-shuffle", "dance-spin"];
    expect(pickWithoutRecent(pool, recent, () => 0)).toBe("dance-floss");
  });

  it("pickFunEmote avoids recent emotes when alternatives exist", () => {
    const raw = JSON.parse(readFileSync(new URL("assets/popbot/manifest.json", repoRoot), "utf8"));
    const manifest = parseEmoteManifest(raw);
    const first = pickFunEmote(manifest.clips, () => 0);
    expect(first).not.toBeNull();
    const second = pickFunEmote(manifest.clips, () => 0, [first!.id]);
    expect(second).not.toBeNull();
    expect(second!.id).not.toBe(first!.id);
  });

  it("reactionFromLine respects recent history so repeated phrases cycle clips", () => {
    const r1 = reactionFromLine("let's dance", () => 0, []);
    expect(r1).not.toBeNull();
    const r2 = reactionFromLine("let's dance", () => 0, r1!.clips);
    expect(r2).not.toBeNull();
    expect(r2!.clips[0]).not.toBe(r1!.clips[0]);
  });

  it("matchEmoteCommand triggers on explicit Popp Bot voice commands", () => {
    expect(matchEmoteCommand("Popp Bot, dance", () => 0)?.clips[0]).toMatch(/^dance-/);
    expect(matchEmoteCommand("Popp Bot wave", () => 0)?.clips[0]).toMatch(/wave/);
    expect(matchEmoteCommand("Popp Bot thumbs up", () => 0)?.clips).toEqual(["thumbsup"]);
    expect(matchEmoteCommand("Hey Popp Bot do a backflip")?.clips).toEqual(["backflip"]);
    expect(matchEmoteCommand("Popp Bot salute")?.clips).toEqual(["salute"]);
    expect(matchEmoteCommand("give me a thumbs up")?.clips).toEqual(["thumbsup"]);
    expect(matchEmoteCommand("do a backflip")?.clips).toEqual(["backflip"]);
  });

  it("matchEmoteCommand rejects casual speech to avoid false triggers", () => {
    expect(matchEmoteCommand("I went to a dance last night")).toBeNull();
    expect(matchEmoteCommand("she waved at me from across the street")).toBeNull();
    expect(matchEmoteCommand("we need a new transformer for the panel")).toBeNull();
    expect(matchEmoteCommand("Popp Bot what is the weather today")).toBeNull();
  });

  it("gateReaction passes recent history through cleanly", () => {
    const g1 = gateReaction({ line: "party time", source: "jamie", intent: "none", now: 0, lastAt: null, cooldownSec: 18, random: () => 0, recent: [] });
    const g2 = gateReaction({ line: "party time", source: "jamie", intent: "none", now: 20_000, lastAt: g1.lastAt, cooldownSec: 18, random: () => 0, recent: g1.reaction?.clips });
    expect(g1.reaction?.clips[0]).not.toBe(g2.reaction?.clips[0]);
  });
});

describe("Target 5: perspective depth scaling and stage routines", () => {
  it("uses true 1/z perspective scaling from tiny BACK_SCALE to FRONT_SCALE", () => {
    expect(BACK_SCALE).toBeLessThanOrEqual(0.25);
    expect(depthToScale(0)).toBeCloseTo(FRONT_SCALE);
    expect(depthToScale(1)).toBeCloseTo(BACK_SCALE);
    // Perspective 1/z midpoint is smaller than linear midpoint (foreshortening)
    expect(depthToScale(0.5)).toBeLessThan((FRONT_SCALE + BACK_SCALE) / 2);
  });

  it("run-up starts tiny in the far background and eases smoothly to full foreground scale", () => {
    const start = routinePoseAt("run-up", 0);
    const end = routinePoseAt("run-up", routineDurationMs("run-up"));
    expect(start.depth).toBeCloseTo(1);
    expect(end.depth).toBeCloseTo(0);
    expect(end.done).toBe(true);
  });
});

describe("Target 6: UI polish & prefers-reduced-motion", () => {
  it("styles.css defines unified easing tokens and reduced-motion overrides", () => {
    const css = readFileSync(new URL("src/renderer/styles.css", repoRoot), "utf8");
    expect(css).toContain("--ease-ui-out");
    expect(css).toContain("@keyframes popbot-panel-in");
    expect(css).toContain("@keyframes popbot-menu-in");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
