import { describe, expect, it } from "vitest";
import { packIco } from "../scripts/ico-pack.mjs";

describe("PopBot icon", () => {
  it("packs png frames into an ico directory", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
    const ico = packIco([
      { size: 16, png },
      { size: 256, png },
    ]);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);
    expect(ico.readUInt8(6)).toBe(16);
    expect(ico.readUInt8(6 + 16)).toBe(0);
    expect(ico.readUInt32LE(6 + 8)).toBe(png.length);
    expect(ico.subarray(6 + 32, 6 + 32 + 4).toString("hex")).toBe("89504e47");
  });
});
