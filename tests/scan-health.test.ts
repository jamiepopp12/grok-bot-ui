import { describe, expect, it } from "vitest";
import { aqiImportant, aqiValue, pollenImportant, pollenIndex, pressureAlert, pressureSeries } from "../src/scans/health/parse";

const hour = 60 * 60 * 1000;
const now = Date.parse("2026-12-14T12:00:00.000Z");

function series(values: [number, number][]) {
  return values.map(([offset, hpa]) => ({ time: now + offset, hpa }));
}

describe("health weather rules", () => {
  it("alerts on a 3 hPa drop in 3 hours, a 6 hPa drop over the day, or a front ahead", () => {
    expect(pressureAlert(series([[-3 * hour, 1010], [0, 1006], [-18 * hour, 1010], [30 * hour, 1006]]), now).kind).toBe("drop-3h");
    expect(pressureAlert(series([[-3 * hour, 1012], [0, 1010], [-18 * hour, 1018], [30 * hour, 1010]]), now).kind).toBe("drop-24h");
    expect(pressureAlert(series([[-3 * hour, 1016], [0, 1016], [-18 * hour, 1016], [30 * hour, 1008]]), now).kind).toBe("front");
    expect(pressureAlert(series([[-3 * hour, 1016], [0, 1015], [-18 * hour, 1016], [30 * hour, 1014]]), now).kind).toBeNull();
  });

  it("reads pollen and AQI thresholds from the inventory", () => {
    expect(pollenImportant(7.3)).toBe(true);
    expect(pollenImportant(7.2)).toBe(false);
    expect(pollenIndex({ Forecast: [{ Index: "4.1" }, { Index: 8 }] })).toBe(8);
    expect(aqiImportant(101)).toBe(true);
    expect(aqiImportant(100)).toBe(false);
    expect(aqiValue({ current: { us_aqi: 47 } })).toBe(47);
  });

  it("reads met.no sea-level pressure", () => {
    const points = pressureSeries({
      properties: { timeseries: [{ time: "2026-12-14T12:00:00Z", data: { instant: { details: { air_pressure_at_sea_level: 1013.2 } } } }] },
    });
    expect(points).toEqual([{ time: Date.parse("2026-12-14T12:00:00Z"), hpa: 1013.2 }]);
  });
});
