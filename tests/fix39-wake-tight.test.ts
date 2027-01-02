import { describe, expect, it } from "vitest";
import { IDLE_WAKE_MIN_SCORE, idlePoppWake, scorePoppWake } from "../src/bots/popp-wake";

const CLEAR = [
  "Popp Bot",
  "Pop bot",
  "Hey Popp Bot",
  "hey there pop bot",
  "popbot",
  "poppbot",
  "popbott",
  "poppbott",
  "popabot",
  "poppabot",
  "poppod",
  "pop pod",
  "pop bod",
  "pop a bot",
];

const DROPPED = [
  "hey popp",
  "hello pop",
  "hi poppy",
  "ok popp",
  "oh bot",
  "up bot",
  "ohbot",
  "obot",
  "pop pop",
  "pop on",
  "pop but",
  "pop pot",
  "hot pot",
  "top spot",
  "hotpot",
  "topspot",
  "top bot",
  "hot bot",
  "hop bot",
  "bob bot",
  "bop bot",
  "pup bot",
  "pub bot",
  "pa bot",
  "papa bot",
  "pop flop",
  "pop flap",
];

describe("idlePoppWake tight name", () => {
  it("exports the idle floor", () => {
    expect(IDLE_WAKE_MIN_SCORE).toBe(0.9);
  });

  it.each(CLEAR)("wakes on %s", (line) => {
    const hit = idlePoppWake(line);
    expect(hit.matched).toBe(true);
    expect(hit.score).toBeGreaterThanOrEqual(IDLE_WAKE_MIN_SCORE);
  });

  it("keeps the command after the name", () => {
    expect(idlePoppWake("Popp Bot what time is it").remainder).toBe("what time is it");
    expect(idlePoppWake("hey there pop bot turn on the lights").remainder).toBe("turn on the lights");
  });

  it.each(DROPPED)("does not wake on %s", (line) => {
    expect(idlePoppWake(line).matched).toBe(false);
  });

  it("treats threshold 0, null and NaN as unset", () => {
    for (const threshold of [0, null, Number.NaN]) {
      const tune = { threshold: threshold as number };
      expect(idlePoppWake("Popp Bot", tune).matched).toBe(true);
      expect(idlePoppWake("pop pod", tune).matched).toBe(true);
      for (const line of DROPPED) expect(idlePoppWake(line, tune).matched).toBe(false);
    }
  });

  it("raises the floor with a higher threshold but never lowers it", () => {
    expect(idlePoppWake("pop pod", { threshold: 0.5 }).matched).toBe(true);
    expect(idlePoppWake("pop pod", { threshold: 0.95 }).matched).toBe(false);
    expect(idlePoppWake("Popp Bot", { threshold: 0.95 }).matched).toBe(true);
  });

  it("still matches learned variants", () => {
    const tune = { variants: ["poppy box"] };
    expect(idlePoppWake("poppy box what time is it", tune).matched).toBe(true);
    expect(idlePoppWake("hey poppy box", tune).matched).toBe(true);
    expect(idlePoppWake("poppy box", { threshold: 0, variants: tune.variants }).score).toBe(0.95);
  });

  it("leaves scorePoppWake loose for other callers", () => {
    expect(scorePoppWake("hey popp").matched).toBe(true);
    expect(scorePoppWake("oh bot").matched).toBe(true);
  });
});
