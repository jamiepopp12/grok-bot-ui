import { etParts } from "./time";

interface CronField {
  any: boolean;
  values: Set<number> | null;
}

export interface CronExpr {
  minute: CronField;
  hour: CronField;
  dom: CronField;
  month: CronField;
  dow: CronField;
}

function parseField(expr: string, min: number, max: number): CronField {
  if (expr === "*") return { any: true, values: null };
  const values = new Set<number>();
  for (const piece of expr.split(",")) {
    const stepMatch = /^(.+)\/(\d+)$/.exec(piece);
    const step = stepMatch ? Number(stepMatch[2]) : 1;
    const base = stepMatch ? stepMatch[1] : piece;
    if (!Number.isInteger(step) || step < 1) throw new Error(`Bad cron step in ${expr}`);
    let start = min;
    let end = max;
    if (base !== "*") {
      if (base.includes("-")) {
        const [left, right] = base.split("-");
        start = Number(left);
        end = Number(right);
      } else {
        start = Number(base);
        end = start;
      }
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start < min || end > max) {
      throw new Error(`Bad cron field ${expr}`);
    }
    for (let n = start; n <= end; n += step) values.add(n);
  }
  return { any: false, values };
}

export function parseCron(raw: string): CronExpr {
  const bits = raw.trim().split(/\s+/);
  if (bits.length !== 5) throw new Error(`Cron needs 5 fields: ${raw}`);
  return {
    minute: parseField(bits[0] ?? "", 0, 59),
    hour: parseField(bits[1] ?? "", 0, 23),
    dom: parseField(bits[2] ?? "", 1, 31),
    month: parseField(bits[3] ?? "", 1, 12),
    dow: parseField(bits[4] ?? "", 0, 7),
  };
}

function has(field: CronField, value: number, alt?: number): boolean {
  if (field.any) return true;
  if (field.values?.has(value)) return true;
  return alt !== undefined && (field.values?.has(alt) ?? false);
}

function dayMatches(cron: CronExpr, parts: ReturnType<typeof etParts>): boolean {
  if (!has(cron.month, parts.month)) return false;
  const dow = parts.weekday === 0 ? 7 : parts.weekday;
  const dowOk = has(cron.dow, parts.weekday, dow);
  const domOk = has(cron.dom, parts.day);
  return cron.dom.any ? dowOk : cron.dow.any ? domOk : domOk || dowOk;
}

function partsMatch(cron: CronExpr, parts: ReturnType<typeof etParts>): boolean {
  return dayMatches(cron, parts) && has(cron.hour, parts.hour) && has(cron.minute, parts.minute);
}

export function cronMatches(cron: CronExpr, date: Date): boolean {
  return partsMatch(cron, etParts(date));
}

/** Advance cursor past non-matching days or hours in O(days+hours) instead of stepping every minute. */
function stepPastMismatch(crons: CronExpr[], cursorMs: number, parts: ReturnType<typeof etParts>): number {
  if (!crons.some((c) => dayMatches(c, parts))) {
    // Jump near the start of the next ET day (leave 65 min safety margin for spring-forward DST).
    const minsLeftToday = (23 - parts.hour) * 60 + (60 - parts.minute);
    const jumpMins = Math.max(1, minsLeftToday > 65 ? minsLeftToday - 65 : 1);
    return cursorMs + jumpMins * 60_000;
  }
  if (!crons.some((c) => dayMatches(c, parts) && has(c.hour, parts.hour))) {
    const minsLeftHour = Math.max(1, 60 - parts.minute);
    return cursorMs + minsLeftHour * 60_000;
  }
  return cursorMs + 60_000;
}

/** The next minute in America/New_York that matches any expression, strictly after `after`. */
export function nextCronRun(expressions: string[], after: Date): Date {
  const crons = expressions.map(parseCron);
  let cursorMs = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  const limitMs = cursorMs + 8 * 24 * 60 * 60_000;
  while (cursorMs < limitMs) {
    const parts = etParts(new Date(cursorMs));
    if (crons.some((cron) => partsMatch(cron, parts))) return new Date(cursorMs);
    cursorMs = stepPastMismatch(crons, cursorMs, parts);
  }
  throw new Error("No cron match in the next 8 days");
}

export function cronFiredBetween(expressions: string[], afterMs: number, nowMs: number): boolean {
  if (!expressions.length || nowMs <= afterMs) return false;
  const crons = expressions.map(parseCron);
  let cursorMs = Math.floor(afterMs / 60_000) * 60_000 + 60_000;
  const limitMs = Math.min(nowMs, afterMs + 8 * 24 * 60 * 60_000);
  while (cursorMs <= limitMs) {
    const parts = etParts(new Date(cursorMs));
    if (crons.some((cron) => partsMatch(cron, parts))) return true;
    cursorMs = stepPastMismatch(crons, cursorMs, parts);
  }
  return false;
}

/** "08:00" every day becomes `0 8 * * *`. */
export function dailyCron(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  const hour = match ? Number(match[1]) : 8;
  const minute = match ? Number(match[2]) : 0;
  const safeHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 8;
  const safeMinute = Number.isInteger(minute) && minute >= 0 && minute <= 59 ? minute : 0;
  return `${safeMinute} ${safeHour} * * *`;
}

function fieldHits(field: CronField, span: number): number {
  if (field.any || !field.values) return span;
  return field.values.size;
}

/** Approximate runs in 30 days. A cron line wins over the interval. */
export function runsPerMonth(expressions: string[], everyMinutes = 60): number {
  const rows = expressions.filter(Boolean);
  if (!rows.length) return Math.round((30 * 24 * 60) / Math.max(1, everyMinutes));
  let total = 0;
  for (const expr of rows) {
    const cron = parseCron(expr);
    const perHour = fieldHits(cron.minute, 60);
    const hours = fieldHits(cron.hour, 24);
    const monthShare = cron.month.any || !cron.month.values ? 1 : cron.month.values.size / 12;
    const domRestricted = !cron.dom.any;
    const dowRestricted = !cron.dow.any;
    let days = 30;
    if (domRestricted && dowRestricted) days = Math.min(fieldHits(cron.dom, 31), 30) * (fieldHits(cron.dow, 7) / 7);
    else if (domRestricted) days = Math.min(fieldHits(cron.dom, 31), 30);
    else if (dowRestricted) days = 30 * (fieldHits(cron.dow, 7) / 7);
    total += perHour * hours * days * monthShare;
  }
  return Math.round(total);
}

/** "08:00" and Thursday (4) becomes `0 8 * * 4`. */
export function morningCron(hhmm: string, weekday: number): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  const hour = match ? Number(match[1]) : 8;
  const minute = match ? Number(match[2]) : 0;
  const safeHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 8;
  const safeMinute = Number.isInteger(minute) && minute >= 0 && minute <= 59 ? minute : 0;
  const day = weekday >= 0 && weekday <= 6 ? weekday : 4;
  return `${safeMinute} ${safeHour} * * ${day}`;
}
