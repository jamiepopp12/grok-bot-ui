import { APP_USER_AGENT } from "../scans/presets";
import type { WeatherBoard } from "./types";

export const DEFAULT_PLACE = { label: "ChampionsGate / Celebration", lat: 28.29, lon: -81.58 };

const WMO: Record<number, string> = {
  0: "Clear",
  1: "Mostly clear",
  2: "Partly cloudy",
  3: "Cloudy",
  45: "Fog",
  48: "Fog",
  51: "Drizzle",
  53: "Drizzle",
  55: "Drizzle",
  61: "Rain",
  63: "Rain",
  65: "Heavy rain",
  71: "Snow",
  80: "Showers",
  81: "Showers",
  82: "Heavy showers",
  95: "Thunderstorm",
  96: "Thunderstorm",
  99: "Thunderstorm",
};

export function weatherLabel(code: number): string {
  return WMO[code] ?? "Weather";
}

export function openMeteoUrl(lat: number, lon: number): string {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", lat.toFixed(2));
  url.searchParams.set("longitude", lon.toFixed(2));
  url.searchParams.set("current", "temperature_2m,weather_code");
  url.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max");
  url.searchParams.set("temperature_unit", "fahrenheit");
  url.searchParams.set("timezone", "America/New_York");
  url.searchParams.set("forecast_days", "1");
  return url.toString();
}

export function parseOpenMeteo(body: unknown, label: string): WeatherBoard | null {
  const current = (body as { current?: { temperature_2m?: number; weather_code?: number } }).current;
  const daily = (body as { daily?: { temperature_2m_max?: number[]; temperature_2m_min?: number[]; precipitation_probability_max?: number[]; weather_code?: number[] } }).daily;
  if (typeof current?.temperature_2m !== "number") return null;
  const code = current.weather_code ?? daily?.weather_code?.[0] ?? 0;
  return {
    label,
    tempF: Math.round(current.temperature_2m),
    summary: weatherLabel(code),
    highF: typeof daily?.temperature_2m_max?.[0] === "number" ? Math.round(daily.temperature_2m_max[0]) : null,
    lowF: typeof daily?.temperature_2m_min?.[0] === "number" ? Math.round(daily.temperature_2m_min[0]) : null,
    rain: typeof daily?.precipitation_probability_max?.[0] === "number" ? daily.precipitation_probability_max[0] : null,
    error: "",
  };
}

export function parseNwsPeriod(body: unknown, label: string): WeatherBoard | null {
  const period = (body as { properties?: { periods?: { temperature?: number; shortForecast?: string; probabilityOfPrecipitation?: { value?: number } }[] } }).properties?.periods?.[0];
  if (!period || typeof period.temperature !== "number") return null;
  return {
    label,
    tempF: Math.round(period.temperature),
    summary: period.shortForecast || "Forecast",
    highF: null,
    lowF: null,
    rain: typeof period.probabilityOfPrecipitation?.value === "number" ? period.probabilityOfPrecipitation.value : null,
    error: "",
  };
}

export function weatherOffline(label: string, error: string): WeatherBoard {
  return { label, tempF: null, summary: "", highF: null, lowF: null, rain: null, error };
}

export async function loadWeather(input: { label: string; lat: number; lon: number; fetchImpl: typeof fetch }): Promise<WeatherBoard> {
  const place = input.label.trim() || DEFAULT_PLACE.label;
  try {
    const meteo = await input.fetchImpl(openMeteoUrl(input.lat, input.lon), { signal: AbortSignal.timeout(12_000) });
    if (meteo.ok) {
      const parsed = parseOpenMeteo(await meteo.json(), place);
      if (parsed) return parsed;
    }
  } catch {
    // Open-Meteo is optional. NWS is the fallback.
  }
  try {
    const point = await input.fetchImpl(`https://api.weather.gov/points/${input.lat.toFixed(2)},${input.lon.toFixed(2)}`, {
      headers: { accept: "application/geo+json", "user-agent": APP_USER_AGENT },
      signal: AbortSignal.timeout(12_000),
    });
    if (!point.ok) return weatherOffline(place, "Weather is offline.");
    const forecastUrl = (await point.json() as { properties?: { forecast?: string } }).properties?.forecast;
    if (!forecastUrl || !forecastUrl.startsWith("https://api.weather.gov/")) return weatherOffline(place, "Weather is offline.");
    const forecast = await input.fetchImpl(forecastUrl, {
      headers: { accept: "application/geo+json", "user-agent": APP_USER_AGENT },
      signal: AbortSignal.timeout(12_000),
    });
    if (!forecast.ok) return weatherOffline(place, "Weather is offline.");
    return parseNwsPeriod(await forecast.json(), place) ?? weatherOffline(place, "Weather is offline.");
  } catch {
    return weatherOffline(place, "Weather is offline.");
  }
}
