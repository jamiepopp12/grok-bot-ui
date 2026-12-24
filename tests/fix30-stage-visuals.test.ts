import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_EMOTE_SLOTS, NON_IDLE_EMOTE_IDS, createEmoteRegistry } from "../src/secretary/emote-registry";
import {
  BALL_PLAY_CLIPS,
  CAT_BAT_BACK_CHANCE,
  CLIP_FADE_MS,
  SOFT_SHADOW_BG,
  SOFT_SHADOW_BLUR_PX,
  SOFT_SHADOW_OPACITY,
  ballReleaseDelayMs,
  catBatBack,
  catBaselineY,
  catZIndex,
  isBallPlayClip,
  playableSequence,
  transitionSequence,
} from "../src/secretary/stage-visuals";

function source(rel: string): string {
  return readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
}

const NEW_CLIPS = ["get-up", "lie-down", "pickup-and-throw", "kick", "stroll-drink", "patrol-wave"] as const;

function alphas(css: string): number[] {
  return [...css.matchAll(/rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)/g)].map((m) => Number(m[1]));
}

describe("fix30 soft contact shadow", () => {
  it("SOFT_SHADOW_BG is soft: every alpha <= 0.5, no 0.92/0.98 core", () => {
    const list = alphas(SOFT_SHADOW_BG);
    expect(list.length).toBeGreaterThan(0);
    for (const a of list) expect(a).toBeLessThanOrEqual(0.5);
    expect(SOFT_SHADOW_BG).not.toMatch(/0\.9[28]/);
    expect(SOFT_SHADOW_BG.startsWith("radial-gradient(")).toBe(true);
  });

  it("shadow opacity / blur constants are soft", () => {
    expect(SOFT_SHADOW_OPACITY).toBeLessThanOrEqual(0.5);
    expect(SOFT_SHADOW_BLUR_PX).toBe(3);
  });

  it("RoomProps SHADOW_BG uses the shared soft shadow", () => {
    const src = source("src/renderer/components/RoomProps.tsx");
    const m = src.match(/\bSHADOW_BG\s*=\s*([^;]+);/);
    expect(m).not.toBeNull();
    expect(m![1].trim()).toBe("SOFT_SHADOW_BG");
  });

  it("no .living-shadow / --shadow-opacity above 0.5 in LivingActor or CSS", () => {
    const files = [
      "src/renderer/components/LivingActor.tsx",
      "src/renderer/room-stage.css",
      "src/renderer/styles.css",
    ];
    for (const rel of files) {
      const src = source(rel);
      expect(src, rel).not.toMatch(/--shadow-opacity:\s*0\.92/);
      for (const m of src.matchAll(/--shadow-opacity:\s*([\d.]+)/g)) {
        expect(Number(m[1]), rel).toBeLessThanOrEqual(0.5);
      }
    }
  });
});

describe("fix30 cat is always behind the actor", () => {
  it("catZIndex is strictly below actor z for any requested z", () => {
    for (const actorZ of [3, 5, 12, 50, 400]) {
      for (const requested of [undefined, -1, 0, 1, actorZ - 3, actorZ - 2, actorZ, actorZ + 1, actorZ + 100]) {
        const z = requested === undefined ? catZIndex(actorZ) : catZIndex(actorZ, requested);
        expect(z).toBeLessThan(actorZ);
      }
    }
  });

  it("catBaselineY never passes the actor baseline (no front-crossing)", () => {
    const actorY = 500;
    for (const wanted of [-50, 0, 300, 499, 500, 501, 520, 900]) {
      expect(catBaselineY(actorY, wanted)).toBeLessThanOrEqual(actorY);
    }
    expect(catBaselineY(actorY, 300)).toBe(300);
  });

  it("RoomProps no longer has a front-crossing path", () => {
    const src = source("src/renderer/components/RoomProps.tsx");
    expect(src).not.toContain("CAT_CROSS_OFFSET_Y");
    expect(src).toContain("catZIndex");
  });
});

describe("fix30 new clips are registered", () => {
  it("all 6 new clips exist in DEFAULT_EMOTE_SLOTS with a matching clipFile", () => {
    for (const id of NEW_CLIPS) {
      const slot = DEFAULT_EMOTE_SLOTS.find((s) => s.id === id);
      expect(slot, id).toBeDefined();
      expect(slot!.clipFile).toBe(`${id}.webm`);
    }
  });

  it("durations match the clip lengths", () => {
    const dur = (id: string) => DEFAULT_EMOTE_SLOTS.find((s) => s.id === id)!.durationMs;
    expect(dur("get-up")).toBe(4000);
    expect(dur("lie-down")).toBe(4000);
    expect(dur("pickup-and-throw")).toBe(4000);
    expect(dur("kick")).toBe(4000);
    expect(dur("stroll-drink")).toBe(5250);
    expect(dur("patrol-wave")).toBe(8000);
  });

  it("resolve from the manifest by id", () => {
    const registry = createEmoteRegistry();
    const available = registry.resolveAvailable(new Set(NEW_CLIPS)).map((s) => s.id);
    for (const id of NEW_CLIPS) expect(available).toContain(id);
  });

  it("get-up / lie-down are sequence-only; stroll-drink / patrol-wave / ball clips join the idle pool", () => {
    expect(NON_IDLE_EMOTE_IDS.has("get-up")).toBe(true);
    expect(NON_IDLE_EMOTE_IDS.has("lie-down")).toBe(true);
    const registry = createEmoteRegistry();
    const manifest = new Set(NEW_CLIPS);
    const picked = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const slot = registry.pickRandom(manifest, () => i / 1000);
      if (slot) picked.add(slot.id);
    }
    expect(picked.has("get-up")).toBe(false);
    expect(picked.has("lie-down")).toBe(false);
    expect(picked.has("stroll-drink")).toBe(true);
    expect(picked.has("patrol-wave")).toBe(true);
    expect(picked.has("pickup-and-throw")).toBe(true);
    expect(picked.has("kick")).toBe(true);
  });
});

describe("fix30 sleep / wake / mute sequences", () => {
  it("unmute -> [get-up, thumbsup]", () => {
    expect(transitionSequence("unmute")).toEqual(["get-up", "thumbsup"]);
  });

  it("wake -> [get-up, wave]", () => {
    expect(transitionSequence("wake")).toEqual(["get-up", "wave"]);
  });

  it("mute -> [salute, lie-down, sleep]", () => {
    expect(transitionSequence("mute")).toEqual(["salute", "lie-down", "sleep"]);
  });

  it("returns fresh arrays (callers cannot mutate the shared sequence)", () => {
    const a = transitionSequence("mute");
    a.push("x");
    expect(transitionSequence("mute")).toEqual(["salute", "lie-down", "sleep"]);
  });

  it("playableSequence drops missing clips but keeps order", () => {
    expect(playableSequence(transitionSequence("unmute"), new Set(["thumbsup"]))).toEqual(["thumbsup"]);
    expect(playableSequence(transitionSequence("mute"), new Set(["sleep", "salute"]))).toEqual(["salute", "sleep"]);
    expect(playableSequence(transitionSequence("wake"), new Set())).toEqual([]);
  });

  it("SecretaryOverlay uses the sequencer helpers", () => {
    const src = source("src/renderer/components/SecretaryOverlay.tsx");
    expect(src).toContain("transitionSequence");
    expect(src).toContain("playableSequence");
  });
});

describe("fix30 sleep framing has no size override", () => {
  it('no height 48% / min(82%, 88vh) rule on [data-clip="sleep"]', () => {
    for (const rel of ["src/renderer/room-stage.css", "src/renderer/styles.css"]) {
      const css = source(rel);
      for (const rule of css.matchAll(/[^{}]*data-clip=["']?sleep["']?[^{}]*\{([^}]*)\}/g)) {
        expect(rule[1], rel).not.toMatch(/height:\s*48%/);
        expect(rule[1], rel).not.toMatch(/min\(\s*82%\s*,\s*88vh\s*\)/);
      }
    }
  });
});

describe("fix30 crossfade", () => {
  it("CLIP_FADE_MS is ~4.5 frames at 60fps", () => {
    expect(CLIP_FADE_MS).toBe(75);
    expect(CLIP_FADE_MS).toBeGreaterThanOrEqual(3 * (1000 / 60));
    expect(CLIP_FADE_MS).toBeLessThanOrEqual(5 * (1000 / 60));
  });

  it("LivingActor does not define a different CLIP_FADE_MS", () => {
    const src = source("src/renderer/components/LivingActor.tsx");
    const m = src.match(/\bCLIP_FADE_MS\s*=\s*(\d+)/);
    if (m) expect(Number(m[1])).toBe(75);
  });
});

describe("fix30 ball play timing", () => {
  it("release fractions match the clips", () => {
    expect(BALL_PLAY_CLIPS["pickup-and-throw"].releaseAt).toBe(0.67);
    expect(BALL_PLAY_CLIPS.kick.releaseAt).toBe(0.5);
  });

  it("release times in ms match the contact frames (2.67s / 2.00s)", () => {
    expect(BALL_PLAY_CLIPS["pickup-and-throw"].releaseAtMs).toBe(2670);
    expect(BALL_PLAY_CLIPS.kick.releaseAtMs).toBe(2000);
    // fraction and ms agree within one 60fps frame
    for (const clip of Object.values(BALL_PLAY_CLIPS)) {
      expect(Math.abs(clip.releaseAt * clip.durationMs - clip.releaseAtMs)).toBeLessThanOrEqual(1000 / 60);
    }
  });

  it("ballReleaseDelayMs subtracts elapsed time and ignores non-ball clips", () => {
    expect(ballReleaseDelayMs("kick")).toBe(2000);
    expect(ballReleaseDelayMs("kick", 500)).toBe(1500);
    expect(ballReleaseDelayMs("kick", 9999)).toBe(0);
    expect(ballReleaseDelayMs("pickup-and-throw")).toBe(2670);
    expect(ballReleaseDelayMs("wave")).toBeNull();
    expect(isBallPlayClip("kick")).toBe(true);
    expect(isBallPlayClip("toString")).toBe(false);
  });

  it("cat bat-back sends the ball toward Popp Bot's x", () => {
    // Actor to the left of the ball: ball must move left (negative vx), even if it was moving right.
    const left = catBatBack({ ballX: 400, ballVx: 120, actorX: 100 }, () => 0);
    expect(left.batted).toBe(true);
    expect(left.vx).toBeLessThan(0);
    // Actor to the right: ball must move right, even if it was moving left.
    const right = catBatBack({ ballX: 100, ballVx: -120, actorX: 400 }, () => 0);
    expect(right.batted).toBe(true);
    expect(right.vx).toBeGreaterThan(0);
  });

  it("cat only bats back sometimes, and leaves velocity alone otherwise", () => {
    const skip = catBatBack({ ballX: 400, ballVx: 120, actorX: 100 }, () => CAT_BAT_BACK_CHANCE);
    expect(skip).toEqual({ batted: false, vx: 120 });
    const rolled = catBatBack({ ballX: 400, ballVx: 120, actorX: 100 }, () => 0.99);
    expect(rolled.batted).toBe(false);
  });

  it("a nearly stopped ball still gets a real bat-back speed", () => {
    const r = catBatBack({ ballX: 400, ballVx: 0, actorX: 100 }, () => 0);
    expect(r.batted).toBe(true);
    expect(r.vx).toBeLessThan(0);
  });
});
