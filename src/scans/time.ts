const TZ = "America/New_York";

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function etOffsetMinutes(date: Date): number {
  const name =
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset", hour: "2-digit" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? "GMT-05:00";
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!match) return -300;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

function part(parts: Intl.DateTimeFormatPart[], type: string): string {
  return parts.find((row) => row.type === type)?.value ?? "";
}

export function formatEtIso(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    fractionalSecondDigits: 3,
  }).formatToParts(date);
  let hour = part(parts, "hour");
  if (hour === "24") hour = "00";
  const offset = etOffsetMinutes(date);
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  const fraction = part(parts, "fractionalSecond").padEnd(3, "0").slice(0, 3) || "000";
  return `${part(parts, "year")}-${part(parts, "month")}-${part(parts, "day")}T${hour}:${part(parts, "minute")}:${part(parts, "second")}.${fraction}${sign}${hh}:${mm}`;
}

export function etDateKey(date: Date): string {
  return formatEtIso(date).slice(0, 10);
}

export interface EtParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

export function etParts(date: Date): EtParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(date);
  let hour = Number(part(parts, "hour"));
  if (hour === 24) hour = 0;
  return {
    year: Number(part(parts, "year")),
    month: Number(part(parts, "month")),
    day: Number(part(parts, "day")),
    hour,
    minute: Number(part(parts, "minute")),
    second: Number(part(parts, "second")),
    weekday: WEEKDAY[part(parts, "weekday")] ?? 0,
  };
}

/** Wall-clock time in America/New_York as a UTC instant. */
export function etWallTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, second = 0): Date {
  let utc = Date.UTC(year, month - 1, day, hour, minute, second);
  for (let pass = 0; pass < 4; pass += 1) {
    const offset = etOffsetMinutes(new Date(utc));
    const next = Date.UTC(year, month - 1, day, hour, minute, second) - offset * 60_000;
    if (next === utc) break;
    utc = next;
  }
  return new Date(utc);
}

export function startOfEtDay(date: Date): Date {
  const parts = etParts(date);
  return etWallTimeToUtc(parts.year, parts.month, parts.day, 0, 0, 0);
}

export function parseIso(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
