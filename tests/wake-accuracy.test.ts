import { describe, expect, it } from "vitest";
import {
  AVG_LOGPROB_MIN,
  NAME_WINDOW,
  NEAR_MISS_MS,
  NEAR_SCORE,
  NO_SPEECH_MAX,
  WAKE_SCORE,
  createWakeStabilizer,
  isSilenceHallucination,
  scorePoppWake,
} from "../src/bots/popp-wake";

const POSITIVE: string[] = [
  // canonical
  "Popp Bot",
  "pop bot",
  "PopBot",
  "Hey Popp Bot",
  "Hello Pop bot.",
  "OK Popp Bot",
  // hyphenated
  "pop-bot",
  "popp-bot",
  "Hello, pop-a-bot.",
  // glued
  "poppbot",
  "popbott",
  "poppbott",
  "popabot",
  "hopbot",
  "topbot",
  "hotbot",
  "pupbot",
  "pubbot",
  "bobbot",
  // justified mis-transcriptions (spaced)
  "poppa bot",
  "pappa bot",
  "papa bot",
  "bob bot",
  "bop bot",
  "pub bot",
  "pup bot",
  "a pop-flop, are you alive?",
  // greetings
  "hello pop",
  "hey popp",
  // clipped onset
  "pa bot",
  "hop bot",
  "top bot",
  "Oh, bot, are you there?",
  "Hello, up, bot.",
  "roof, so that sucks. Hello PopBot.",
  // weak pairs at the start / after a greeting or "you"
  "hot pot, are you there?",
  "top spot. Hello.",
  "You pop on, you can hear me.",
  "pop on",
  "pop but",
  "pop pot",
  "topspot",
  "a pop-pop. Transfer me to Comic Book Diet.",
];

const NEGATIVE: string[] = [
  "cop got",
  "mop not",
  "top bit",
  "top boat",
  "hot box",
  "pup bit",
  "hop not",
  "pop out",
  "pop up",
  "pop art",
  "pop bottle",
  "pop star",
  "pop music",
  "pop off",
  "pop over",
  "pop in",
  "pop on the lights",
  "pop on my jacket",
  "a pop but not today",
  "we went to a hot pot place",
  "find a top spot for dinner",
  "grab a top spot for dinner",
  "hop on the bus",
  "laptop",
  "hotspot",
  "popcorn",
  "robot",
  "bottom",
  "bottle",
  "popbottle",
  // silence hallucinations and plain speech from the existing suites
  "",
  "You",
  "Thank you.",
  "Thanks for watching",
  "Yeah",
  "Hahaha!",
  "pop, pop, pop",
  "Popp",
  "pop",
  "hello",
  "hey homer",
  "So you can hear me.",
  "Why aren't you talking?",
];

describe("wake accuracy tables", () => {
  it("tables meet the minimum size", () => {
    expect(POSITIVE.length).toBeGreaterThanOrEqual(20);
    expect(NEGATIVE.length).toBeGreaterThanOrEqual(25);
  });

  it.each(POSITIVE)("wakes on %s", (phrase) => {
    const result = scorePoppWake(phrase);
    expect(result.matched).toBe(true);
    expect(result.score).toBeGreaterThanOrEqual(WAKE_SCORE);
  });

  it.each(NEGATIVE)("does not wake on %s", (phrase) => {
    expect(scorePoppWake(phrase).matched).toBe(false);
  });

  it("keeps the command after the name", () => {
    expect(scorePoppWake("Popp bot what time is it").remainder).toBe("what time is it");
    expect(scorePoppWake("hello popbot set a timer").remainder).toBe("set a timer");
  });

  it("honors a raised per-person threshold", () => {
    expect(scorePoppWake("pop on", NAME_WINDOW, { threshold: 0.9 }).matched).toBe(false);
    expect(scorePoppWake("pop bot", NAME_WINDOW, { threshold: 0.9 }).matched).toBe(true);
  });

  it("flags silence hallucinations", () => {
    for (const phrase of ["", "You", "Thank you.", "Thanks for watching", "Yeah", "Hahaha!"]) {
      expect(isSilenceHallucination(phrase)).toBe(true);
    }
  });

  it("keeps the tuning constants", () => {
    expect(NAME_WINDOW).toBe(12);
    expect(WAKE_SCORE).toBe(0.82);
    expect(NEAR_SCORE).toBe(0.45);
    expect(NEAR_MISS_MS).toBe(12_000);
    expect(NO_SPEECH_MAX).toBe(0.6);
    expect(AVG_LOGPROB_MIN).toBe(-1);
  });
});

describe("createWakeStabilizer", () => {
  it("holds a single low-confidence partial", () => {
    const stabilizer = createWakeStabilizer();
    const out = stabilizer.feed("partial", "hop bot", 1000);
    expect(out.score.matched).toBe(true);
    expect(out.score.score).toBeLessThan(0.95);
    expect(out.wake).toBe(false);
    expect(out.stableCount).toBe(1);
  });

  it("commits on the second matching partial", () => {
    const stabilizer = createWakeStabilizer();
    expect(stabilizer.feed("partial", "hop bot", 1000).wake).toBe(false);
    const second = stabilizer.feed("partial", "hop bot what time", 1600);
    expect(second.wake).toBe(true);
    expect(second.stableCount).toBe(2);
  });

  it("counts a second partial exactly at the window edge", () => {
    const stabilizer = createWakeStabilizer({ windowMs: 2500 });
    stabilizer.feed("partial", "hop bot", 0);
    expect(stabilizer.feed("partial", "hop bot", 2500).wake).toBe(true);
  });

  it("commits a high-confidence partial at once", () => {
    for (const phrase of ["popp bot", "pop bot", "popbot"]) {
      const out = createWakeStabilizer().feed("partial", phrase, 0);
      expect(out.wake).toBe(true);
      expect(out.score.score).toBeGreaterThanOrEqual(0.95);
    }
  });

  it("commits a matching final immediately and ignores a non-matching one", () => {
    const stabilizer = createWakeStabilizer();
    expect(stabilizer.feed("final", "hop bot", 0).wake).toBe(true);
    expect(stabilizer.feed("final", "hop on the bus", 10).wake).toBe(false);
  });

  it("does not wake on non-matching partials", () => {
    const stabilizer = createWakeStabilizer();
    expect(stabilizer.feed("partial", "pop on the lights", 0).wake).toBe(false);
    expect(stabilizer.feed("partial", "pop on the lights", 100).wake).toBe(false);
    expect(stabilizer.feed("partial", "pop on the lights", 200).stableCount).toBe(0);
  });

  it("resets a stale partial after a gap longer than the window", () => {
    const stabilizer = createWakeStabilizer({ windowMs: 2500 });
    expect(stabilizer.feed("partial", "hop bot", 0).wake).toBe(false);
    const late = stabilizer.feed("partial", "hop bot", 3000);
    expect(late.wake).toBe(false);
    expect(late.stableCount).toBe(1);
    expect(stabilizer.feed("partial", "hop bot", 3500).wake).toBe(true);
  });

  it("resets after a wake and on reset()", () => {
    const stabilizer = createWakeStabilizer();
    stabilizer.feed("partial", "hop bot", 0);
    expect(stabilizer.feed("partial", "hop bot", 100).wake).toBe(true);
    expect(stabilizer.feed("partial", "hop bot", 200).stableCount).toBe(1);
    stabilizer.reset();
    const out = stabilizer.feed("partial", "hop bot", 300);
    expect(out.wake).toBe(false);
    expect(out.stableCount).toBe(1);
  });

  it("respects a custom minPartials", () => {
    const stabilizer = createWakeStabilizer({ minPartials: 3 });
    expect(stabilizer.feed("partial", "top bot", 0).wake).toBe(false);
    expect(stabilizer.feed("partial", "top bot", 100).wake).toBe(false);
    expect(stabilizer.feed("partial", "top bot", 200).wake).toBe(true);
  });
});
