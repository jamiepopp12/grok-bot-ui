import { describe, expect, it } from "vitest";
import { WAKE_SPELLINGS, recordWakeStat, scorePoppWake, unmatchedWakeLog, wakeStatsLine, type WakeStats } from "../src/bots/popp-wake";
import { planUtterance } from "../src/bots/turn-route";

const SPELLINGS = ["Hey Popp Bot", "Hello Popp Bot", "Pop-Pot", "Pop Bot", "PopBot", "Pop!Bot", "Pop bought", "Popp Bot"];

describe("1.0.18 wake spellings", () => {
  it("wakes on the Grok spellings and keeps the rest of the line", () => {
    for (const line of SPELLINGS) {
      const scored = scorePoppWake(line);
      expect(scored.matched, line).toBe(true);
      expect(scored.remainder, line).toBe("");
      expect(planUtterance(line, { onCall: false, asleep: true }).type, line).toBe("ack");
    }
    const question = scorePoppWake("Hello Popp Bot what time is it");
    expect(question.matched).toBe(true);
    expect(question.remainder).toBe("what time is it");
    expect(planUtterance("Hey Popp Bot what time is it", { onCall: false, asleep: true }).type).toBe("talk");
    expect(planUtterance("Pop bought are you there", { onCall: false, asleep: false }).type).toBe("talk");
  });

  it("stays quiet on a call and does not wake on ordinary speech", () => {
    expect(planUtterance("Hey, Pop Bot, are you there?", { onCall: true, asleep: false }).type).toBe("ignore");
    expect(scorePoppWake("hop on the bus").matched).toBe(false);
    expect(scorePoppWake("hey homer").matched).toBe(false);
    expect(scorePoppWake("Pop bought").score).toBeGreaterThanOrEqual(0.9);
  });

  it("counts a miss only when a near wake fails", () => {
    const stats: WakeStats = { heard: 0, hit: 0, miss: 0, other: 0 };
    recordWakeStat(stats, 0.98, true);
    recordWakeStat(stats, 0.5, false);
    recordWakeStat(stats, 0, false);
    recordWakeStat(stats, 0.1, false);
    expect(stats).toEqual({ heard: 4, hit: 1, miss: 1, other: 2 });
    expect(wakeStatsLine(stats)).toContain("attempts=2");
    expect(wakeStatsLine(stats)).toContain("rate=0.50");
    expect(wakeStatsLine(stats)).not.toContain("rate=0.25");
  });

  it("rejects ordinary phrases and still wakes on the real spellings", () => {
    const quiet = [
      "It's hot, but I think we should go",
      "hey top, what are you doing",
      "hi pa how are you",
      "that's a top pot",
      "what's up bot",
      "hey hot",
      "hey pop",
      "the model finished its answer and then said Popp Bot",
    ];
    for (const line of quiet) expect(scorePoppWake(line).matched, line).toBe(false);
    const keep = [
      "Hey Popp Bot",
      "Hello Popp Bot",
      "Hey Pop Bot, are you there?",
      "Hello pop-a-bot",
      "Oh, bot, are you there?",
      "Hello, up, bot",
    ];
    for (const line of keep) expect(scorePoppWake(line).matched, line).toBe(true);
    for (const words of WAKE_SPELLINGS) {
      const line = words.join(" ");
      expect(scorePoppWake(line).matched, line).toBe(true);
    }
    const asleep: WakeStats = { heard: 0, hit: 0, miss: 0, other: 0 };
    const text = "It's hot, but I think we should go and then keep talking past eighty characters easily";
    recordWakeStat(asleep, 0.9, false, true);
    expect(asleep.unmatched).toBe(1);
    expect(asleep.miss).toBe(0);
    const logged = unmatchedWakeLog(text);
    expect(logged.startsWith("desk wake unmatched ")).toBe(true);
    expect(JSON.parse(logged.slice("desk wake unmatched ".length)).length).toBe(80);
  });
});
