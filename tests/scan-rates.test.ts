import { describe, expect, it } from "vitest";
import { isBigRelease, tenYearYield, yieldMove } from "../src/scans/rates/parse";

const csv = `Date,1 Mo,2 Yr,10 Yr,30 Yr
12/14/2026,4.1,4.0,4.30,4.6
12/11/2026,4.1,4.0,4.10,4.6
`;

describe("rate alerts", () => {
  it("reads the 10-year and alerts on a tenth of a point", () => {
    expect(tenYearYield(csv)).toBe(4.3);
    expect(yieldMove(null, 4.3).important).toBe(false);
    expect(yieldMove(4.2, 4.3)).toMatchObject({ important: true, delta: 0.1 });
    expect(yieldMove(4.2, 4.25).important).toBe(false);
    expect(isBigRelease("CPI, Consumer Price Index")).toBe(true);
    expect(isBigRelease("Mortgage rates ease")).toBe(false);
  });
});
