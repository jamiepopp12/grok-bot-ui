import { describe, expect, it } from "vitest";
import { combineImportance, listingImportance, orderImportance, publixImportance, reviewImportance } from "../src/scans/importance";

describe("scan importance rules", () => {
  it("marks new orders, due-today orders, low reviews, dead listings, and combine-ship", () => {
    expect(orderImportance({ isNew: true, dueToday: false })).toMatchObject({ important: true, reason: "New order" });
    expect(orderImportance({ isNew: true, dueToday: true })).toMatchObject({ important: true, reason: "New order due to ship today" });
    expect(orderImportance({ isNew: false, dueToday: true })).toMatchObject({ type: "due_to_ship", important: true });
    expect(orderImportance({ isNew: false, dueToday: false })).toBeNull();
    expect(reviewImportance(1).important).toBe(true);
    expect(reviewImportance(3).important).toBe(true);
    expect(reviewImportance(4).important).toBe(false);
    expect(reviewImportance(5).important).toBe(false);
    expect(listingImportance("inactive")).toMatchObject({ important: true, reason: "Listing deactivated" });
    expect(listingImportance("sold_out")).toMatchObject({ important: true, reason: "Listing sold out" });
    expect(listingImportance("active")).toBeNull();
    expect(combineImportance(1)).toBeNull();
    expect(combineImportance(2)?.important).toBe(true);
  });

  it("marks a Publix favorite important only when it is BOGO inside the flyer dates", () => {
    expect(publixImportance({ favorite: true, bogo: true, covers: true })).toMatchObject({ important: true, reason: "Favorite on BOGO" });
    expect(publixImportance({ favorite: true, bogo: false, covers: true })?.important).toBe(false);
    expect(publixImportance({ favorite: true, bogo: true, covers: false })?.important).toBe(false);
    expect(publixImportance({ favorite: false, bogo: true, covers: true })).toBeNull();
  });
});
