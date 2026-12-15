import { OFFICE_TIME_ZONE } from "./types";

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function zonedParts(date: Date, timeZone = OFFICE_TIME_ZONE): ZonedParts {
  const bag: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  let hour = Number(bag.hour ?? "0");
  if (hour === 24) hour = 0;
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour,
    minute: Number(bag.minute ?? "0"),
    second: Number(bag.second ?? "0"),
  };
}

function zoneOffsetMinutes(date: Date, timeZone: string): number {
  const parts = zonedParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - date.getTime()) / 60_000);
}

export function zonedTime(
  parts: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone = OFFICE_TIME_ZONE,
): Date {
  const utcGuess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0);
  const first = new Date(utcGuess - zoneOffsetMinutes(new Date(utcGuess), timeZone) * 60_000);
  return new Date(utcGuess - zoneOffsetMinutes(first, timeZone) * 60_000);
}

export function dayWindow(now: Date, timeZone = OFFICE_TIME_ZONE): { start: Date; end: Date } {
  const parts = zonedParts(now, timeZone);
  const start = zonedTime({ ...parts, hour: 0, minute: 0 }, timeZone);
  const end = zonedTime({ year: parts.year, month: parts.month, day: parts.day + 1, hour: 0, minute: 0 }, timeZone);
  return { start, end };
}

export function formatWhen(date: Date, timeZone = OFFICE_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function formatDayTime(date: Date, timeZone = OFFICE_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/** "at 3" during the workday means 3 PM. An explicit am or pm is kept. */
export function parseWhen(phrase: string, now: Date, timeZone = OFFICE_TIME_ZONE): Date | null {
  const text = phrase.toLowerCase().replace(/[’']/g, "").replace(/\./g, "").trim();
  const relative = text.match(/^(?:in\s+)?(\d+)\s+(minute|minutes|min|mins|hour|hours)$/);
  if (relative) {
    const amount = Number(relative[1]);
    const ms = /hour/.test(relative[2] ?? "") ? amount * 60 * 60_000 : amount * 60_000;
    if (!amount || ms <= 0) return null;
    return new Date(now.getTime() + ms);
  }
  if (text === "noon") return nextClock(12, 0, false, now, timeZone);
  if (text === "midnight") return nextClock(0, 0, true, now, timeZone);
  const clock = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!clock) return null;
  let hour = Number(clock[1]);
  const minute = Number(clock[2] ?? "0");
  const mer = clock[3];
  if (minute > 59 || hour > 23) return null;
  if (mer) {
    if (hour > 12 || hour === 0) return null;
    if (mer === "pm" && hour < 12) hour += 12;
    if (mer === "am" && hour === 12) hour = 0;
    return nextClock(hour, minute, true, now, timeZone);
  }
  if (hour >= 13) return nextClock(hour, minute, true, now, timeZone);
  if (hour === 0) return nextClock(0, minute, true, now, timeZone);
  if (hour >= 1 && hour <= 7) return nextClock(hour + 12, minute, false, now, timeZone);
  return nextClock(hour, minute, false, now, timeZone);
}

function nextClock(hour: number, minute: number, exact: boolean, now: Date, timeZone: string): Date {
  const today = zonedParts(now, timeZone);
  const candidate = (day: number, h: number) => zonedTime({ year: today.year, month: today.month, day, hour: h, minute }, timeZone);
  const soon = (date: Date) => date.getTime() > now.getTime() + 30_000;
  if (exact || hour >= 12) {
    const todayAt = candidate(today.day, hour);
    if (soon(todayAt)) return todayAt;
    return candidate(today.day + 1, hour);
  }
  const morning = candidate(today.day, hour);
  const evening = candidate(today.day, hour + 12);
  if (soon(morning)) return morning;
  if (soon(evening)) return evening;
  return candidate(today.day + 1, hour);
}
