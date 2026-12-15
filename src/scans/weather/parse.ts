export function floridaText(text: string): boolean {
  return /florida|orlando|tampa|osceola|polk|seminole|lake county|central florida/i.test(text);
}

export function alertImportant(event: string, severity: string): boolean {
  const name = `${event} ${severity}`.toLowerCase();
  if (/advisory/.test(name) && !/warning|watch/.test(name)) return false;
  return /warning|watch|hurricane|tornado|flood|extreme|severe/.test(name);
}

export interface StormRow {
  id: string;
  name: string;
  text: string;
}

export function stormsFromJson(body: unknown): StormRow[] {
  const rows = (body as { activeStorms?: { id?: string; name?: string; classification?: string; basin?: string }[] })?.activeStorms ?? [];
  return rows.map((row) => ({
    id: String(row.id || row.name || "storm"),
    name: row.name || "Storm",
    text: `${row.name || ""} ${row.classification || ""} ${row.basin || ""} ${row.id || ""}`,
  }));
}

export interface AlertRow {
  id: string;
  event: string;
  severity: string;
  headline: string;
}

export function alertsFromJson(body: unknown): AlertRow[] {
  const features = (body as { features?: { id?: string; properties?: { event?: string; severity?: string; headline?: string } }[] })?.features ?? [];
  return features.map((row) => ({
    id: String(row.id || row.properties?.headline || "alert"),
    event: row.properties?.event || "Alert",
    severity: row.properties?.severity || "",
    headline: row.properties?.headline || row.properties?.event || "Alert",
  }));
}

export interface HourPop {
  start: string;
  pop: number | null;
}

export function hourlyPop(body: unknown): HourPop[] {
  const periods = (body as { properties?: { periods?: { startTime?: string; probabilityOfPrecipitation?: { value?: number | null } }[] } })?.properties?.periods ?? [];
  return periods.map((row) => ({
    start: row.startTime || "",
    pop: row.probabilityOfPrecipitation?.value ?? null,
  }));
}

export function rainSoon(periods: HourPop[], now: Date): { important: boolean; pop: number } {
  const end = now.getTime() + 2 * 60 * 60 * 1000;
  const pops = periods
    .filter((row) => {
      const time = Date.parse(row.start);
      return Number.isFinite(time) && time >= now.getTime() - 30 * 60 * 1000 && time <= end;
    })
    .map((row) => row.pop ?? 0);
  const pop = pops.length ? Math.max(...pops) : 0;
  return { important: pop >= 50, pop };
}
