import { describe, expect, it } from "vitest";
import { dedupeEvents, eventIdFor, wakeBatch, type EventDraft } from "../src/scans/dedupe";

function draft(id: string, important = true): EventDraft {
  return { id, source: "etsy", shop: "Popp Custom Creations", type: "order", title: `Order ${id}`, important, reason: "New order" };
}

describe("scan de-duplication", () => {
  it("keeps one copy of an event inside a cycle and across cycles", () => {
    const first = dedupeEvents([draft("1"), draft("1"), draft("2")], new Set());
    expect(first.map((event) => event.id)).toEqual(["1", "2"]);
    const seen = new Set(first.map((event) => eventIdFor(event)));
    expect(dedupeEvents([draft("1"), draft("3")], seen).map((event) => event.id)).toEqual(["3"]);
  });

  it("wakes once per important event and retries only what has not woken", () => {
    const events = [draft("1"), draft("1"), draft("2", false)];
    const batch = wakeBatch(events, new Set());
    expect(batch.map((event) => event.id)).toEqual(["1"]);
    const woken = new Set([eventIdFor(draft("1"))]);
    expect(wakeBatch([draft("1"), draft("3")], woken).map((event) => event.id)).toEqual(["3"]);
  });
});
