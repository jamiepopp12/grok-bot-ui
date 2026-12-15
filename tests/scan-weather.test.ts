import { describe, expect, it } from "vitest";
import { alertImportant, alertsFromJson, floridaText, hourlyPop, rainSoon, stormsFromJson } from "../src/scans/weather/parse";

describe("hurricane and rain rules", () => {
  it("wakes on a Florida outlook, a warning, and a 50% rain chance", () => {
    expect(floridaText("Tropical storm watch for the Florida peninsula")).toBe(true);
    expect(floridaText("Storm well east of Bermuda")).toBe(false);
    expect(alertImportant("Tornado Warning", "Extreme")).toBe(true);
    expect(alertImportant("Frost Advisory", "Minor")).toBe(false);
    const storms = stormsFromJson({ activeStorms: [{ id: "al01", name: "Ava", classification: "TS" }] });
    expect(storms[0]?.name).toBe("Ava");
    const alerts = alertsFromJson({ features: [{ id: "nws-1", properties: { event: "Severe Thunderstorm Warning", severity: "Severe", headline: "Osceola" } }] });
    expect(alertImportant(alerts[0]?.event ?? "", alerts[0]?.severity ?? "")).toBe(true);
    const now = new Date("2026-12-14T15:00:00.000Z");
    const periods = hourlyPop({
      properties: {
        periods: [
          { startTime: "2026-12-14T15:00:00Z", probabilityOfPrecipitation: { value: 20 } },
          { startTime: "2026-12-14T16:00:00Z", probabilityOfPrecipitation: { value: 60 } },
          { startTime: "2026-12-14T20:00:00Z", probabilityOfPrecipitation: { value: 90 } },
        ],
      },
    });
    expect(rainSoon(periods, now)).toEqual({ important: true, pop: 60 });
    expect(rainSoon([{ start: "2026-12-14T15:00:00Z", pop: 40 }], now).important).toBe(false);
  });
});
