import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEtsyImport } from "../src/scans/etsy/import";
import { parseEtsyPoll, type EtsyList, type EtsyListing, type EtsyReceipt, type EtsyReview } from "../src/scans/etsy/parse";
import { receiptsUrl, reviewsUrl } from "../src/scans/etsy/client";

const now = new Date("2026-12-14T17:00:00.000Z");
const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`fixtures/etsy/${name}`, import.meta.url), "utf8")) as T;

describe("Etsy parser", () => {
  const receipts = load<EtsyList<EtsyReceipt>>("receipts.json").results ?? [];
  const reviews = load<EtsyList<EtsyReview>>("reviews.json").results ?? [];
  const listings = load<{ inactive: EtsyList<EtsyListing>; sold_out: EtsyList<EtsyListing> }>("listings.json");

  function parse(bootstrapped: boolean) {
    return parseEtsyPoll({
      shopName: "Popp Custom Creations",
      shopId: "111",
      now,
      seen: new Set(),
      sinceMs: null,
      listingsBootstrapped: bootstrapped,
      receipts,
      reviews,
      inactive: listings.inactive.results ?? [],
      soldOut: listings.sold_out.results ?? [],
      includeListings: true,
    });
  }

  it("alerts a new order, a low review, and combine-ship, and baselines listings", () => {
    const parsed = parse(false);
    const important = parsed.events.filter((event) => event.important).map((event) => event.type).sort();
    expect(important).toEqual(["combine_ship", "order", "review"]);
    expect(parsed.events.find((event) => event.type === "order")?.reason).toBe("New order due to ship today");
    expect(parsed.events.find((event) => event.type === "review")?.reason).toBe("1–3 star review");
    expect(parsed.events.some((event) => event.reason === "4–5 star review" && event.important)).toBe(false);
    expect(parsed.events.some((event) => event.type === "sold_out" || event.type === "listing_inactive")).toBe(false);
    expect(parsed.seenAdd.some((id) => id.includes("sold_out"))).toBe(true);
    expect(parsed.items.some((item) => item.id.startsWith("receipt:") && !item.important)).toBe(true);
  });

  it("alerts a listing the day after the baseline", () => {
    const parsed = parse(true);
    expect(parsed.events.some((event) => event.reason === "Listing deactivated")).toBe(true);
    expect(parsed.events.some((event) => event.reason === "Listing sold out")).toBe(true);
  });

  it("builds the receipt and review requests the poller uses", () => {
    expect(receiptsUrl("111", 0)).toContain("/v3/application/shops/111/receipts");
    expect(receiptsUrl("111", 0)).toContain("was_shipped=false");
    expect(reviewsUrl("111", 1797260000, 0)).toContain("/shops/111/reviews");
    expect(reviewsUrl("111", 1797260000, 0)).toContain("min_created=1797260000");
  });

  it("imports a keystring bundle without keeping the raw text", () => {
    const imported = parseEtsyImport(`{"keystring":"k-value","shared_secret":"s-value","access_token":"a-value","refresh_token":"r-value","shop_id":"222","shop_name":"Jesus Quest"}`);
    expect(imported.shops).toEqual([{ shopId: "222", shopName: "Jesus Quest" }]);
    expect(imported.refreshToken).toBe("r-value");
    expect(() => parseEtsyImport("hello")).toThrow(/keystring/);
  });
});
