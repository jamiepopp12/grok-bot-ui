import type { EventDraft } from "./dedupe";
import { etDateKey, etParts } from "./time";

/** One digest wake, 7:00 PM America/New_York. */
export const DIGEST_HOUR = 19;

export interface DigestItem {
  id: string;
  title: string;
  reason: string;
  shop: string;
  type: string;
}

export function digestDue(now: Date, sentDay: string | undefined): boolean {
  if (etParts(now).hour < DIGEST_HOUR) return false;
  return sentDay !== etDateKey(now);
}

/** Feed and obituary scans can hold per-item wakes. Rule scans never do. */
export function deferToDigest(xaiOn: boolean, keyReady: boolean): boolean {
  return xaiOn && !keyReady;
}

export function holdsForDigest(watch: { xaiMode?: string; module?: string } | undefined): boolean {
  if (!watch) return false;
  if (watch.xaiMode === "us-famous") return true;
  return watch.xaiMode === "summary" && (watch.module === "http" || watch.module === undefined || watch.module === "");
}

export function readDigestQueue(cursor: Record<string, unknown>): DigestItem[] {
  const raw = cursor.digestQueue;
  if (!Array.isArray(raw)) return [];
  return raw.filter((row): row is DigestItem => Boolean(row) && typeof row === "object" && typeof (row as DigestItem).title === "string");
}

export function queueDigest(events: EventDraft[], cursor: Record<string, unknown>): { events: EventDraft[]; cursor: Record<string, unknown> } {
  const queue = readDigestQueue(cursor);
  for (const event of events) {
    if (!event.important) continue;
    queue.push({ id: event.id, title: event.title, reason: event.reason, shop: event.shop, type: event.type });
  }
  return {
    events: events.map((event) => (event.important ? { ...event, important: false, reason: "Held for the 7 PM digest" } : event)),
    cursor: { ...cursor, digestQueue: queue.slice(-200) },
  };
}

export function digestTitle(count: number): string {
  return count === 1 ? "1 item in the daily digest" : `${count} items in the daily digest`;
}
