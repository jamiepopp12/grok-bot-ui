import type { EventDraft } from "./dedupe";
import { eventIdFor } from "./dedupe";
import { redactText } from "./redact";
import { formatEtIso } from "./time";

export interface WakeTarget {
  url: string;
  bearer: string;
  bot: string;
}

export interface WakeResult {
  httpStatus: number;
  woke: { bot: string; at: string; http_status: number } | null;
  error: string | null;
}

export function wakeBody(source: string, detectedAt: string, events: EventDraft[]): string {
  return JSON.stringify({
    source,
    detected_at: detectedAt,
    events: events.map((event) => ({
      event_id: eventIdFor(event),
      shop: event.shop,
      type: event.type,
      title: event.title,
      important: event.important,
      reason: event.reason,
    })),
  });
}

export async function postWake(input: {
  target: WakeTarget;
  source: string;
  detectedAt: Date;
  events: EventDraft[];
  fetchImpl: typeof fetch;
}): Promise<WakeResult> {
  const at = formatEtIso(input.detectedAt);
  if (!input.events.length) return { httpStatus: 0, woke: null, error: null };
  try {
    const response = await input.fetchImpl(input.target.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${input.target.bearer}`,
      },
      body: wakeBody(input.source, at, input.events),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status >= 200 && response.status < 300) {
      return { httpStatus: response.status, woke: { bot: input.target.bot || input.source, at, http_status: response.status }, error: null };
    }
    return { httpStatus: response.status, woke: null, error: `Wake webhook returned ${response.status}` };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Wake webhook failed";
    return { httpStatus: 0, woke: null, error: redactText(message, [input.target.url, input.target.bearer]) };
  }
}

export function notificationBody(name: string, events: EventDraft[]): string {
  const titles = events.map((event) => event.title).filter(Boolean).slice(0, 3);
  const extra = events.length > titles.length ? ` +${events.length - titles.length}` : "";
  return `${name}: ${events.length} important. ${titles.join("; ")}${extra}`.slice(0, 180);
}
