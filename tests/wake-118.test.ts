import { describe, expect, it } from "vitest";
import { recordWakeStat, scorePoppWake, wakeStatsLine, type WakeStats } from "../src/bots/popp-wake";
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
});
