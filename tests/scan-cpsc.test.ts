import { describe, expect, it } from "vitest";
import { retainSeenIds } from "../src/scans/dedupe";
import { httpFeedPlan } from "../src/scans/http/feed";

function catalog(count: number, recallWord = true): { id: string; title: string }[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(index + 1),
    title: recallWord || index % 27 !== 0 ? `Product ${index} Recalls a hazard` : `Product ${index} safety notice`,
  }));
}

describe("CPSC catalog memory", () => {
  it("does not report a partly remembered catalog as new", () => {
    const entries = catalog(10126);
    const keys = entries.map((entry) => `http:wiggum-cpsc:feed:${entry.id}`);
    const kept = new Set(keys.slice(-5000));
    const first = httpFeedPlan({ watchId: "wiggum-cpsc", keyword: "recall", ready: true, seen: kept, entries });
    expect(first.rebaseline).toBe(true);
    expect(first.events).toEqual([]);
    expect(first.seenKeep).toHaveLength(10126);
    const remembered = retainSeenIds([...kept], first.seenKeep);
    expect(remembered).toHaveLength(10126);
    const second = httpFeedPlan({
      watchId: "wiggum-cpsc",
      keyword: "recall",
      ready: true,
      seen: new Set(remembered),
      entries,
    });
    expect(second.rebaseline).toBe(false);
    expect(second.events).toEqual([]);
  });

  it("still alerts when one new recall is added to a complete catalog", () => {
    const entries = catalog(1200);
    const seen = new Set(entries.map((entry) => `http:wiggum-cpsc:feed:${entry.id}`));
    const next = [...entries, { id: "1201", title: "New toy Recalls a battery hazard" }];
    const plan = httpFeedPlan({ watchId: "wiggum-cpsc", keyword: "recall", ready: true, seen, entries: next });
    expect(plan.rebaseline).toBe(false);
    expect(plan.events.map((event) => event.id)).toEqual(["1201"]);
  });

  it("keeps the whole catalog when the old cap would have dropped it", () => {
    const ids = Array.from({ length: 10126 }, (_, index) => `id-${index}`);
    const kept = retainSeenIds(ids.slice(0, 5000), ids);
    expect(kept).toHaveLength(10126);
    expect(new Set(kept)).toEqual(new Set(ids));
  });
});
