import type { ScanItem } from "../../core/scan-types";
import type { EventDraft } from "../dedupe";
import { parseFeed } from "../http/parse";
import type { ScanContext, ScanModule, ScanRunResult } from "../module";
import { APP_USER_AGENT, scheduleFromWatch } from "../presets";
import { etDateKey, formatEtIso } from "../time";
import { alertImportant, alertsFromJson, floridaText, hourlyPop, rainSoon, stormsFromJson } from "./parse";

const POINT = "28.20,-81.63";

export function createSevereModule(): ScanModule {
  return {
    id: "brockman-severe",
    name: "Hurricane and extreme weather",
    kind: "weather",
    schedule(config) {
      return scheduleFromWatch(config.watches.find((row) => row.id === "brockman-severe"));
    },
    run: runSevere,
  };
}

export function createRainModule(): ScanModule {
  return {
    id: "brockman-rain",
    name: "Rain heads-up",
    kind: "weather",
    schedule(config) {
      return scheduleFromWatch(config.watches.find((row) => row.id === "brockman-rain"));
    },
    run: runRain,
  };
}

async function runSevere(ctx: ScanContext): Promise<ScanRunResult> {
  const at = formatEtIso(ctx.now);
  const items: ScanItem[] = [];
  const events: EventDraft[] = [];
  let calls = 0;
  const headers = { accept: "application/json, application/xml, text/xml, */*", "user-agent": APP_USER_AGENT };
  const storms = await textGet("https://www.nhc.noaa.gov/CurrentStorms.json", headers, ctx);
  const outlook = await textGet("https://www.nhc.noaa.gov/index-at.xml", headers, ctx);
  const alerts = await textGet(`https://api.weather.gov/alerts/active?point=${POINT}`, headers, ctx);
  const spc = await textGet("https://www.spc.noaa.gov/products/spcwwrss.xml", headers, ctx);
  calls += 4;
  if (storms.ok) {
    for (const storm of stormsFromJson(storms.json)) {
      const text = `${storm.text} ${outlook.ok ? outlook.text : ""}`;
      const important = floridaText(text);
      const title = storm.name;
      items.push({ id: storm.id, type: "storm", title, at, important, reason: important ? "Atlantic storm mention includes Florida" : "Active storm, no Florida mention" });
      if (important) events.push({ id: storm.id, source: "brockman-severe", shop: "Florida", type: "storm", title, important: true, reason: "Atlantic storm mention includes Florida" });
    }
  }
  if (outlook.ok) {
    for (const entry of parseFeed(outlook.text)) {
      if (!floridaText(entry.title)) continue;
      items.push({ id: entry.id, type: "outlook", title: entry.title, at, important: true, reason: "Tropical outlook mentions Florida" });
      events.push({ id: entry.id, source: "brockman-severe", shop: "Florida", type: "outlook", title: entry.title, important: true, reason: "Tropical outlook mentions Florida" });
    }
  }
  if (alerts.ok) {
    for (const alert of alertsFromJson(alerts.json)) {
      const important = alertImportant(alert.event, alert.severity);
      items.push({ id: alert.id, type: "nws", title: alert.headline, at, important, reason: important ? alert.event : "NWS notice" });
      if (important) events.push({ id: alert.id, source: "brockman-severe", shop: POINT, type: "nws", title: alert.headline, important: true, reason: alert.event });
    }
  }
  if (spc.ok) {
    for (const entry of parseFeed(spc.text).slice(0, 5)) {
      items.push({ id: entry.id, type: "spc", title: entry.title, at, important: true, reason: "SPC watch or warning" });
      events.push({ id: entry.id, source: "brockman-severe", shop: "SPC", type: "spc", title: entry.title, important: true, reason: "SPC watch or warning" });
    }
  }
  const failed = [storms, outlook, alerts, spc].filter((row) => !row.ok).length;
  return { ok: failed < 4, items, events, apiCalls: calls, error: failed ? "One weather feed failed" : undefined, notice: "NHC, NWS, and SPC" };
}

async function runRain(ctx: ScanContext): Promise<ScanRunResult> {
  const at = formatEtIso(ctx.now);
  const day = etDateKey(ctx.now);
  const response = await textGet("https://api.weather.gov/gridpoints/TBW/102,112/forecast/hourly", { accept: "application/json", "user-agent": APP_USER_AGENT }, ctx);
  if (!response.ok) return { ok: false, items: [], events: [], apiCalls: 1, error: response.error };
  const rain = rainSoon(hourlyPop(response.json), ctx.now);
  const title = `Rain chance ${rain.pop}%`;
  const item: ScanItem = { id: `rain:${day}`, shop: "ChampionsGate", type: "rain", title, at, important: rain.important, reason: rain.important ? "At least 50% chance of rain in the next 1 to 2 hours" : "Rain chance under 50%" };
  const events: EventDraft[] = rain.important ? [{ id: `rain:${day}`, source: "brockman-rain", shop: "ChampionsGate", type: "rain", title, important: true, reason: item.reason }] : [];
  return { ok: true, items: [item], events, apiCalls: 1, notice: "One alert per rain day" };
}

async function textGet(url: string, headers: Record<string, string>, ctx: ScanContext): Promise<{ ok: true; text: string; json: unknown } | { ok: false; error: string }> {
  try {
    const response = await ctx.fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return { ok: false, error: `Weather feed returned ${response.status}` };
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: true, text, json };
  } catch {
    return { ok: false, error: "Weather feed did not answer" };
  }
}
