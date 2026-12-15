import type { ScanItem } from "../../core/scan-types";
import { cacheBag, pullCached } from "../conditional";
import type { EventDraft } from "../dedupe";
import type { ScanContext, ScanModule, ScanRunResult } from "../module";
import { APP_USER_AGENT, scheduleFromWatch } from "../presets";
import { etDateKey, formatEtIso } from "../time";
import { aqiImportant, aqiValue, pollenImportant, pollenIndex, pressureAlert, pressureSeries } from "./parse";

const POINT = "28.20, -81.63";
const LAT = 28.2;
const LON = -81.63;

export function createHealthModule(): ScanModule {
  return {
    id: "hibbert",
    name: "Health weather",
    kind: "health",
    schedule(config) {
      return scheduleFromWatch(config.watches.find((row) => row.id === "hibbert"), 1440);
    },
    run: runHealth,
  };
}

async function runHealth(ctx: ScanContext): Promise<ScanRunResult> {
  const day = etDateKey(ctx.now);
  const at = formatEtIso(ctx.now);
  let calls = 0;
  const items: ScanItem[] = [];
  const events: EventDraft[] = [];
  const errors: string[] = [];

  const pressureUrl = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${LAT}&lon=${LON}`;
  const aqiUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${LAT}&longitude=${LON}&current=us_aqi`;
  const pollenUrl = "https://www.pollen.com/api/forecast/current/pollen/34747";
  const bag = cacheBag(ctx.state.cursor);

  const pressureBody = await pullCached({
    fetchImpl: ctx.fetch,
    now: ctx.now.getTime(),
    bag,
    key: "met",
    url: pressureUrl,
    headers: { accept: "application/json", "user-agent": APP_USER_AGENT },
    keepBody: true,
  });
  calls += pressureBody.calls;
  if (pressureBody.ok && pressureBody.json) {
    const alert = pressureAlert(pressureSeries(pressureBody.json), ctx.now.getTime());
    const title = alert.kind ? `Pressure ${alert.kind.replace("-", " ")} ${alert.drop} hPa` : `Pressure steady (${alert.drop} hPa)`;
    const important = alert.kind != null;
    items.push({ id: `pressure:${day}`, shop: POINT, type: "pressure", title, at, important, reason: important ? pressureReason(alert.kind) : "No pressure alert" });
    if (important) events.push({ id: `pressure:${alert.kind}:${day}`, source: "hibbert", shop: POINT, type: "pressure", title, important: true, reason: pressureReason(alert.kind) });
  } else if (!pressureBody.ok) errors.push(pressureBody.error);

  const aqiBody = await pullCached({
    fetchImpl: ctx.fetch,
    now: ctx.now.getTime(),
    bag,
    key: "aqi",
    url: aqiUrl,
    headers: { accept: "application/json", "user-agent": APP_USER_AGENT },
    keepBody: true,
  });
  calls += aqiBody.calls;
  if (aqiBody.ok) {
    const aqi = aqiValue(aqiBody.json);
    const important = aqiImportant(aqi);
    const title = aqi == null ? "AQI unavailable" : `US AQI ${aqi}`;
    items.push({ id: `aqi:${day}`, shop: "34747", type: "aqi", title, at, important, reason: important ? "US AQI at or above 101" : "US AQI under 101" });
    if (important) events.push({ id: `aqi:${day}`, source: "hibbert", shop: "34747", type: "aqi", title, important: true, reason: "US AQI at or above 101" });
  } else errors.push(aqiBody.error);

  const pollenBody = await pullCached({
    fetchImpl: ctx.fetch,
    now: ctx.now.getTime(),
    bag,
    key: "pollen",
    url: pollenUrl,
    headers: { accept: "application/json", "user-agent": "Mozilla/5.0", referer: "https://www.pollen.com/" },
    keepBody: true,
  });
  calls += pollenBody.calls;
  if (pollenBody.ok) {
    const index = pollenIndex(pollenBody.json);
    const important = pollenImportant(index);
    const title = index == null ? "Pollen unavailable" : `Pollen index ${index}`;
    items.push({ id: `pollen:${day}`, shop: "34747", type: "pollen", title, at, important, reason: important ? "Pollen index at or above 7.3" : "Pollen index under 7.3" });
    if (important) events.push({ id: `pollen:${day}`, source: "hibbert", shop: "34747", type: "pollen", title, important: true, reason: "Pollen index at or above 7.3" });
  } else errors.push(pollenBody.error);

  return { ok: errors.length < 3, items, events, apiCalls: calls, cursor: { httpCache: bag }, error: errors[0], notice: errors.length ? errors[0] : "ChampionsGate pressure, pollen, and AQI" };
}

function pressureReason(kind: string | null): string {
  if (kind === "drop-3h") return "Pressure drop of at least 3 hPa in 3 hours";
  if (kind === "drop-24h") return "Pressure drop of at least 6 hPa in 12 to 24 hours";
  if (kind === "front") return "A front-sized pressure drop is in the next 24 to 36 hours";
  return "Pressure";
}

