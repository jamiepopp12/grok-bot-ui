import { dayWindow, formatDayTime } from "./time";
import type { AgendaEvent, OfficeProvider, StoredAccount } from "./types";

export function googleEventsUrl(start: Date, end: Date): string {
  const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
  url.searchParams.set("timeMin", start.toISOString());
  url.searchParams.set("timeMax", end.toISOString());
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("maxResults", "20");
  return url.toString();
}

export function graphEventsUrl(start: Date, end: Date): string {
  const url = new URL("https://graph.microsoft.com/v1.0/me/calendarView");
  url.searchParams.set("startDateTime", start.toISOString());
  url.searchParams.set("endDateTime", end.toISOString());
  url.searchParams.set("$select", "id,subject,start,end,location,isAllDay");
  url.searchParams.set("$orderby", "start/dateTime");
  url.searchParams.set("$top", "20");
  return url.toString();
}

export function parseGoogleEvents(body: unknown): AgendaEvent[] {
  const rows = (body as { items?: Record<string, unknown>[] })?.items ?? [];
  return rows.map((row) => {
    const start = row.start as { dateTime?: string; date?: string } | undefined;
    const end = row.end as { dateTime?: string; date?: string } | undefined;
    const allDay = Boolean(start?.date && !start?.dateTime);
    return {
      id: `g:${String(row.id ?? start?.dateTime ?? start?.date ?? "")}`,
      title: String(row.summary || "Busy"),
      start: start?.dateTime || (start?.date ? `${start.date}T00:00:00` : ""),
      end: end?.dateTime || (end?.date ? `${end.date}T00:00:00` : ""),
      location: String(row.location || ""),
      source: "google" as const,
      allDay,
    };
  }).filter((row) => row.start);
}

function graphInstant(value: string | undefined): string {
  if (!value) return "";
  if (/Z$|[+-]\d\d:?\d\d$/.test(value)) return value;
  return `${value.replace(/\.\d+$/, "")}Z`;
}

export function parseGraphEvents(body: unknown): AgendaEvent[] {
  const rows = (body as { value?: Record<string, unknown>[] })?.value ?? [];
  return rows.map((row) => {
    const start = row.start as { dateTime?: string } | undefined;
    const end = row.end as { dateTime?: string } | undefined;
    const location = row.location as { displayName?: string } | undefined;
    const rawStart = graphInstant(start?.dateTime);
    const rawEnd = graphInstant(end?.dateTime);
    return {
      id: `m:${String(row.id ?? rawStart)}`,
      title: String(row.subject || "Busy"),
      start: rawStart,
      end: rawEnd,
      location: location?.displayName || "",
      source: "outlook" as const,
      allDay: Boolean(row.isAllDay),
    };
  }).filter((row) => row.start);
}

export async function calendarGet(url: string, accessToken: string, fetchImpl: typeof fetch): Promise<unknown> {
  if (!url.startsWith("https://www.googleapis.com/calendar/") && !url.startsWith("https://graph.microsoft.com/v1.0/me/calendar")) {
    throw new Error("Unexpected calendar host.");
  }
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
      ...(url.includes("graph.microsoft.com") ? { Prefer: 'outlook.timezone="UTC"' } : {}),
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Calendar returned ${response.status}`);
  return response.json();
}

export function mergeAgenda(groups: AgendaEvent[][]): AgendaEvent[] {
  const seen = new Set<string>();
  const rows: AgendaEvent[] = [];
  for (const group of groups) {
    for (const event of group) {
      const key = `${event.title.toLowerCase()}|${event.start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(event);
    }
  }
  return rows.sort((a, b) => a.start.localeCompare(b.start));
}

export function upcomingHeadsUp(events: AgendaEvent[], now: Date, leadMin: number, fired: Set<string>): AgendaEvent[] {
  return events.filter((event) => {
    if (event.allDay || fired.has(event.id)) return false;
    const start = new Date(event.start).getTime();
    if (!Number.isFinite(start)) return false;
    const delta = start - now.getTime();
    return delta > 0 && delta <= leadMin * 60_000;
  });
}

export function agendaSpeech(events: AgendaEvent[]): string {
  const timed = events.filter((event) => !event.allDay);
  const allDay = events.filter((event) => event.allDay);
  if (!timed.length && !allDay.length) return "Nothing on the calendar today.";
  const parts = timed.slice(0, 8).map((event) => `${formatDayTime(new Date(event.start))}, ${event.title}`);
  const extra = allDay.length ? ` All day: ${allDay.map((event) => event.title).slice(0, 4).join(", ")}.` : "";
  return `You have ${timed.length + allDay.length} thing${timed.length + allDay.length === 1 ? "" : "s"} today. ${parts.join(". ")}${extra}`.trim();
}

export async function fetchProviderAgenda(
  provider: OfficeProvider,
  account: StoredAccount,
  now: Date,
  fetchImpl: typeof fetch,
): Promise<AgendaEvent[]> {
  const window = dayWindow(now);
  if (provider === "google") {
    const body = await calendarGet(googleEventsUrl(window.start, window.end), account.accessToken, fetchImpl);
    return parseGoogleEvents(body);
  }
  const body = await calendarGet(graphEventsUrl(window.start, window.end), account.accessToken, fetchImpl);
  return parseGraphEvents(body);
}
