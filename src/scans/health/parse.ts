export interface PressurePoint {
  time: number;
  hpa: number;
}

export interface PressureAlert {
  kind: "drop-3h" | "drop-24h" | "front" | null;
  drop: number;
}

function nearest(series: PressurePoint[], target: number): PressurePoint | null {
  let best: PressurePoint | null = null;
  let gap = Infinity;
  for (const point of series) {
    const next = Math.abs(point.time - target);
    if (next < gap) {
      gap = next;
      best = point;
    }
  }
  return best;
}

/** Pressure drop is earlier minus later, so a falling barometer is positive. */
export function pressureAlert(series: PressurePoint[], now: number): PressureAlert {
  const current = nearest(series, now);
  const back3 = nearest(series, now - 3 * 60 * 60 * 1000);
  const back18 = nearest(series, now - 18 * 60 * 60 * 1000);
  const ahead = nearest(series, now + 30 * 60 * 60 * 1000);
  if (!current || !back3 || !back18 || !ahead) return { kind: null, drop: 0 };
  const drop3 = back3.hpa - current.hpa;
  const drop18 = back18.hpa - current.hpa;
  const aheadDrop = current.hpa - ahead.hpa;
  if (drop3 >= 3) return { kind: "drop-3h", drop: round(drop3) };
  if (drop18 >= 6) return { kind: "drop-24h", drop: round(drop18) };
  if (aheadDrop >= 6) return { kind: "front", drop: round(aheadDrop) };
  return { kind: null, drop: round(Math.max(drop3, drop18, aheadDrop)) };
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

export function pollenIndex(body: unknown): number | null {
  const rows = collectIndexes(body);
  if (!rows.length) return null;
  return Math.max(...rows);
}

export function pollenImportant(index: number | null): boolean {
  return index != null && index >= 7.3;
}

function collectIndexes(body: unknown): number[] {
  const found: number[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry);
      return;
    }
    const record = node as Record<string, unknown>;
    for (const [key, value] of Object.entries(record)) {
      if (/^index$/i.test(key) || /^pollen[_-]?index$/i.test(key)) {
        const number = Number(value);
        if (Number.isFinite(number)) found.push(number);
      } else walk(value);
    }
  };
  walk(body);
  return found;
}

export function aqiValue(body: unknown): number | null {
  if (!body || typeof body !== "object") return null;
  const current = (body as { current?: { us_aqi?: number } }).current;
  const value = Number(current?.us_aqi);
  return Number.isFinite(value) ? value : null;
}

export function aqiImportant(aqi: number | null): boolean {
  return aqi != null && aqi >= 101;
}

export function pressureSeries(body: unknown): PressurePoint[] {
  const times = (body as { properties?: { timeseries?: { time?: string; data?: { instant?: { details?: { air_pressure_at_sea_level?: number } } } }[] } })?.properties?.timeseries ?? [];
  const points: PressurePoint[] = [];
  for (const row of times) {
    const time = Date.parse(row.time || "");
    const hpa = Number(row.data?.instant?.details?.air_pressure_at_sea_level);
    if (Number.isFinite(time) && Number.isFinite(hpa)) points.push({ time, hpa });
  }
  return points;
}
