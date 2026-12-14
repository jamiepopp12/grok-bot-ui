import { describe, expect, it } from "vitest";
import { morningCron } from "../src/scans/cron";
import { afterFailure, afterSuccess, dueIds, startupPlan, type ScanClock } from "../src/scans/schedule";
import { etWallTimeToUtc, formatEtIso } from "../src/scans/time";

const monday = etWallTimeToUtc(2026, 12, 14, 10, 0, 0);
const thursdayMorning = etWallTimeToUtc(2026, 12, 17, 8, 0, 0);
const thursdayLate = etWallTimeToUtc(2026, 12, 17, 10, 0, 0);

function clock(partial: Partial<ScanClock> = {}): ScanClock {
  return {
    id: "etsy",
    enabled: true,
    schedule: { kind: "interval", everyMs: 10 * 60_000, expressions: [] },
    nextRunAt: null,
    failStreak: 0,
    ...partial,
  };
}

describe("scan scheduler", () => {
  it("formats America/New_York with the daylight-saving offset", () => {
    expect(formatEtIso(new Date("2026-12-14T17:00:00.000Z"))).toBe("2026-12-14T12:00:00.000-05:00");
    expect(formatEtIso(new Date("2026-07-14T16:00:00.000Z"))).toBe("2026-07-14T12:00:00.000-04:00");
  });

  it("runs an interval scan on startup and then on its interval", () => {
    const now = monday.getTime();
    const first = startupPlan(clock(), null, now);
    expect(first.runNow).toBe(true);
    const ran = afterSuccess(clock({ nextRunAt: now }), now);
    expect(dueIds([ran], now + 9 * 60_000)).toEqual([]);
    expect(dueIds([ran], now + 10 * 60_000)).toEqual(["etsy"]);
  });

  it("does not run a disabled scan", () => {
    const plan = startupPlan(clock({ enabled: false }), null, monday.getTime());
    expect(plan).toEqual({ runNow: false, nextRunAt: null });
    expect(dueIds([clock({ enabled: false, nextRunAt: monday.getTime() })], monday.getTime())).toEqual([]);
  });

  it("backs off after errors and returns to the interval after success", () => {
    const now = monday.getTime();
    const once = afterFailure(clock(), now);
    expect(once.failStreak).toBe(1);
    expect(once.nextRunAt).toBe(now + 60_000);
    const twice = afterFailure(once, now + 60_000);
    expect(twice.nextRunAt).toBe(now + 60_000 + 120_000);
    const healed = afterSuccess(twice, now + 180_000);
    expect(healed.failStreak).toBe(0);
    expect(healed.nextRunAt).toBe(now + 180_000 + 10 * 60_000);
  });

  it("catches up a Thursday morning cron that was missed and waits on Monday", () => {
    const publix = clock({
      id: "publix",
      schedule: { kind: "cron", everyMs: 0, expressions: [morningCron("08:00", 4), morningCron("08:00", 6)] },
    });
    expect(startupPlan(publix, null, monday.getTime()).runNow).toBe(false);
    expect(startupPlan(publix, null, monday.getTime()).nextRunAt).toBe(thursdayMorning.getTime());
    expect(startupPlan(publix, null, thursdayLate.getTime()).runNow).toBe(true);
    const afterThursday = afterSuccess(publix, thursdayMorning.getTime());
    expect(afterThursday.nextRunAt).toBe(etWallTimeToUtc(2026, 12, 19, 8, 0, 0).getTime());
  });
});
