import { describe, expect, it } from "vitest";
import { deferToDigest, digestDue, digestTitle, holdsForDigest, queueDigest } from "../src/scans/digest";
import type { EventDraft } from "../src/scans/dedupe";
import { etWallTimeToUtc } from "../src/scans/time";

const item: EventDraft = { id: "1", source: "reaper-deadline", shop: "", type: "feed", title: "Actor dies at 80", important: true, reason: "Keyword match" };

describe("daily digest", () => {
  it("waits until 7 PM ET and sends once that day", () => {
    const afternoon = etWallTimeToUtc(2026, 12, 14, 16, 0, 0);
    const evening = etWallTimeToUtc(2026, 12, 14, 19, 0, 0);
    expect(digestDue(afternoon, undefined)).toBe(false);
    expect(digestDue(evening, undefined)).toBe(true);
    expect(digestDue(evening, "2026-12-14")).toBe(false);
    expect(digestDue(etWallTimeToUtc(2026, 12, 15, 19, 5, 0), "2026-12-14")).toBe(true);
  });

  it("uses the digest only when the model switch is on and the key cannot run", () => {
    expect(deferToDigest(true, false)).toBe(true);
    expect(deferToDigest(true, true)).toBe(false);
    expect(deferToDigest(false, false)).toBe(false);
  });

  it("holds obituary and keyword feeds, and leaves rule scans immediate", () => {
    expect(holdsForDigest({ xaiMode: "us-famous", module: "http" })).toBe(true);
    expect(holdsForDigest({ xaiMode: "summary", module: "http" })).toBe(true);
    expect(holdsForDigest({ xaiMode: "summary", module: "health" })).toBe(false);
    expect(holdsForDigest({ xaiMode: "summary", module: "rates" })).toBe(false);
    expect(holdsForDigest({ xaiMode: "off", module: "weather" })).toBe(false);
  });

  it("keeps a held item out of the wake until the digest title", () => {
    const held = queueDigest([item], {});
    expect(held.events[0]?.important).toBe(false);
    expect(held.events[0]?.reason).toBe("Held for the 7 PM digest");
    expect(held.cursor.digestQueue).toEqual([{ id: "1", title: "Actor dies at 80", reason: "Keyword match", shop: "", type: "feed" }]);
    expect(digestTitle(3)).toBe("3 items in the daily digest");
  });
});
