import { cronFiredBetween, nextCronRun } from "./cron";
import { startOfEtDay } from "./time";

export interface Schedule {
  kind: "interval" | "cron";
  everyMs: number;
  expressions: string[];
}

export interface ScanClock {
  id: string;
  enabled: boolean;
  schedule: Schedule;
  nextRunAt: number | null;
  failStreak: number;
}

const MIN_INTERVAL_MS = 60_000;
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_CAP_MS = 30 * 60_000;

export function nextTime(schedule: Schedule, now: number): number {
  if (schedule.kind === "cron" && schedule.expressions.length) {
    return nextCronRun(schedule.expressions, new Date(now)).getTime();
  }
  return now + Math.max(MIN_INTERVAL_MS, schedule.everyMs || MIN_INTERVAL_MS);
}

export function startupPlan(clock: ScanClock, lastRunAt: number | null, now: number): { runNow: boolean; nextRunAt: number | null } {
  if (!clock.enabled) return { runNow: false, nextRunAt: null };
  if (clock.nextRunAt != null && clock.nextRunAt > now) return { runNow: false, nextRunAt: clock.nextRunAt };
  if (clock.schedule.kind === "cron") {
    const after = lastRunAt == null ? startOfEtDay(new Date(now)).getTime() - 1 : lastRunAt;
    const missed = cronFiredBetween(clock.schedule.expressions, after, now);
    return missed
      ? { runNow: true, nextRunAt: now }
      : { runNow: false, nextRunAt: nextTime(clock.schedule, now) };
  }
  if (lastRunAt == null || now - lastRunAt >= Math.max(MIN_INTERVAL_MS, clock.schedule.everyMs || MIN_INTERVAL_MS)) {
    return { runNow: true, nextRunAt: now };
  }
  return { runNow: false, nextRunAt: lastRunAt + Math.max(MIN_INTERVAL_MS, clock.schedule.everyMs) };
}

export function dueIds(clocks: ScanClock[], now: number): string[] {
  return clocks.filter((clock) => clock.enabled && clock.nextRunAt != null && clock.nextRunAt <= now).map((clock) => clock.id);
}

export function afterSuccess(clock: ScanClock, now: number): ScanClock {
  if (!clock.enabled) return { ...clock, failStreak: 0, nextRunAt: null };
  return { ...clock, failStreak: 0, nextRunAt: nextTime(clock.schedule, now) };
}

export function afterFailure(clock: ScanClock, now: number): ScanClock {
  const failStreak = clock.failStreak + 1;
  const backoff = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (failStreak - 1));
  if (!clock.enabled) return { ...clock, failStreak, nextRunAt: null };
  return { ...clock, failStreak, nextRunAt: now + backoff };
}
