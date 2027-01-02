import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  SLEEP_LOOP_MS,
  SLEEP_ROLL_MAX_LOOPS,
  SLEEP_ROLL_MIN_LOOPS,
  loopsBeforeRoll,
  newSleepRotation,
  nextSleepVariant,
  sleepRollBlocksTransition,
  sleepRotationEnabled,
  stepSleepRotation,
} from "../src/secretary/sleep-rotation";
import {
  CAT_LOOP_MS,
  catIdleVariant,
  catYawnTimerMs,
  newCatYawnState,
  stepCatYawnDwell,
} from "../src/secretary/cat-idle";
import { NON_IDLE_EMOTE_IDS, createEmoteRegistry } from "../src/secretary/emote-registry";

type Row = { name: string; loop: boolean; durationMs: number; state: string; category: string };
const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL("../assets/popbot/manifest.json", import.meta.url)), "utf8"),
) as Row[];

describe("manifest", () => {
  it("has sleep-roll right after sleep, one-shot", () => {
    const i = manifest.findIndex((r) => r.name === "sleep-roll");
    expect(i).toBeGreaterThan(0);
    expect(manifest[i - 1].name).toBe("sleep");
    expect(manifest[i]).toMatchObject({ loop: false, durationMs: 6042, state: "sleep", category: "core" });
  });
});

describe("sleep rotation", () => {
  it("loop count is always 2..4", () => {
    for (let i = 0; i < 50; i++) {
      const n = loopsBeforeRoll(() => i / 50);
      expect(n).toBeGreaterThanOrEqual(SLEEP_ROLL_MIN_LOOPS);
      expect(n).toBeLessThanOrEqual(SLEEP_ROLL_MAX_LOOPS);
    }
    expect(loopsBeforeRoll(() => 0)).toBe(2);
    expect(loopsBeforeRoll(() => 0.999)).toBe(4);
  });

  it("nextSleepVariant switches only once the target is reached", () => {
    expect(nextSleepVariant(1, 3)).toBe("sleep");
    expect(nextSleepVariant(2, 3)).toBe("sleep");
    expect(nextSleepVariant(3, 3)).toBe("sleep-roll");
  });

  it("picks sleep-roll only after the configured loops, then returns to sleep", () => {
    let s = newSleepRotation(() => 0.999); // 4 loops
    expect(s.target).toBe(4);
    for (let i = 0; i < 3; i++) {
      s = stepSleepRotation(s, "loop");
      expect(s.variant).toBe("sleep");
    }
    s = stepSleepRotation(s, "loop");
    expect(s.variant).toBe("sleep-roll");
    // loop ticks are ignored while rolling
    expect(stepSleepRotation(s, "loop")).toBe(s);
    s = stepSleepRotation(s, "roll-ended", () => 0);
    expect(s).toEqual({ variant: "sleep", loops: 0, target: 2 });
    // roll-ended while already sleeping changes nothing
    expect(stepSleepRotation(s, "roll-ended")).toBe(s);
  });

  it("never runs when not sleeping, when sleep-roll is missing, or with reduced motion", () => {
    expect(sleepRotationEnabled({ sleeping: true, rollAvailable: true, reducedMotion: false })).toBe(true);
    expect(sleepRotationEnabled({ sleeping: false, rollAvailable: true, reducedMotion: false })).toBe(false);
    expect(sleepRotationEnabled({ sleeping: true, rollAvailable: false, reducedMotion: false })).toBe(false);
    expect(sleepRotationEnabled({ sleeping: true, rollAvailable: true, reducedMotion: true })).toBe(false);
  });

  it("a wake transition is deferred while sleep-roll plays and released when it ends", () => {
    let s = newSleepRotation(() => 0);
    expect(sleepRollBlocksTransition(s)).toBe(false);
    s = stepSleepRotation(stepSleepRotation(s, "loop"), "loop");
    expect(sleepRollBlocksTransition(s)).toBe(true);
    s = stepSleepRotation(s, "roll-ended");
    expect(sleepRollBlocksTransition(s)).toBe(false);
  });

  it("swap period is one whole sleep loop", () => {
    expect(SLEEP_LOOP_MS).toBe(6042);
  });
});

describe("emote registry", () => {
  it("never picks sleep-roll as a random idle emote", () => {
    expect(NON_IDLE_EMOTE_IDS.has("sleep-roll")).toBe(true);
    const reg = createEmoteRegistry();
    reg.register({ id: "sleep-roll", label: "Roll", category: "idle-fun", weight: 5, durationMs: 6042 });
    const ids = new Set(["sleep-roll", "wave"]);
    for (let i = 0; i < 20; i++) expect(reg.pickRandom(ids, () => i / 20)?.id).not.toBe("sleep-roll");
  });
});

describe("cat yawn", () => {
  const on = { yawning: true, yawnAvailable: true, reducedMotion: false, inCall: false };

  it("replaces sit only, never sleep", () => {
    expect(catIdleVariant("sit", on)).toBe("cat-yawn");
    expect(catIdleVariant("sleep", on)).toBe("sleep");
    for (const clip of ["walk", "trot", "groom", "pounce", "chase"]) expect(catIdleVariant(clip, on)).toBe(clip);
  });

  it("is off in a call, when missing, with reduced motion, or when not due", () => {
    expect(catIdleVariant("sit", { ...on, inCall: true })).toBe("sit");
    expect(catIdleVariant("sit", { ...on, yawnAvailable: false })).toBe("sit");
    expect(catIdleVariant("sleep", { ...on, reducedMotion: true })).toBe("sleep");
    expect(catIdleVariant("sit", { ...on, yawning: false })).toBe("sit");
  });

  it("yawns on the 3rd to 5th sit/sleep dwell, then restarts the count", () => {
    let s = newCatYawnState(() => 0); // target 3
    expect(s.target).toBe(3);
    let r = stepCatYawnDwell(s, () => 0.999);
    expect(r.yawn).toBe(false);
    r = stepCatYawnDwell(r.state, () => 0.999);
    expect(r.yawn).toBe(false);
    r = stepCatYawnDwell(r.state, () => 0.999);
    expect(r.yawn).toBe(true);
    expect(r.state).toEqual({ dwells: 0, target: 5 });
    s = newCatYawnState(() => 0.999);
    expect(s.target).toBe(5);
  });

  it("long-dwell timer is 20-40 s and a whole number of sit loops", () => {
    for (let i = 0; i < 30; i++) {
      const ms = catYawnTimerMs(() => i / 30);
      expect(ms).toBeGreaterThanOrEqual(20_000);
      expect(ms).toBeLessThanOrEqual(40_000);
      expect(ms % CAT_LOOP_MS).toBe(0);
    }
  });
});
