import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_FAVORITES } from "../src/scans/config";
import { isBogo, matchFavorite, favoriteRulesFromLines } from "../src/scans/publix/favorites";
import { findPublixFlyer, parsePublixItems, type FlippFlyer, type FlippItem } from "../src/scans/publix/parse";

const now = new Date("2026-12-14T17:00:00.000Z");
const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`fixtures/publix/${name}`, import.meta.url), "utf8")) as T;

describe("Publix parser", () => {
  const list = load<{ flyers: FlippFlyer[] }>("flyers-34747.json");
  const detail = load<{ items: FlippItem[] }>("flyer-8256781.json");

  it("picks the English Publix weekly ad that covers today", () => {
    const flyer = findPublixFlyer(list.flyers, now);
    expect(flyer?.id).toBe(8256781);
    expect(flyer?.name).toBe("Weekly Ad");
  });

  it("keeps favorite BOGO items and drops pods, K-Cups, and other brands", () => {
    const flyer = findPublixFlyer(list.flyers, now)!;
    const parsed = parsePublixItems({ flyer, items: detail.items, favorites: DEFAULT_FAVORITES, now, postalCode: "34747" });
    const important = parsed.items.filter((item) => item.important).map((item) => item.title).sort();
    expect(important).toEqual([
      "General Mills Chex Cereal BOGO*",
      "Gevalia Ground Coffee BOGO*",
      "International Delight Coffee Creamer BOGO*",
      "Pop-Tarts Toaster Pastries BOGO*",
    ]);
    expect(parsed.items.some((item) => /k-cup/i.test(item.title))).toBe(false);
    expect(parsed.items.some((item) => /apples/i.test(item.title))).toBe(false);
    const valley = parsed.items.find((item) => /nature valley/i.test(item.title));
    expect(valley?.important).toBe(false);
    expect(valley?.reason).toMatch(/not BOGO/);
  });

  it("does not alert when the flyer dates are over", () => {
    const flyer = { ...findPublixFlyer(list.flyers, now)!, valid_from: "2026-11-01T00:00:00-04:00", valid_to: "2026-11-07T23:59:59-05:00" };
    const parsed = parsePublixItems({ flyer, items: detail.items, favorites: DEFAULT_FAVORITES, now, postalCode: "34747" });
    expect(parsed.items.some((item) => item.important)).toBe(false);
    expect(parsed.items[0]?.reason).toMatch(/do not cover today/);
  });

  it("recognizes BOGO in the name or the sale story and keeps the coffee exception", () => {
    expect(isBogo({ name: "Gevalia Ground Coffee BOGO*" })).toBe(true);
    expect(isBogo({ name: "Creamer", sale_story: "Buy One Get One Free" })).toBe(true);
    expect(isBogo({ name: "Dunkin' Ground Coffee" })).toBe(false);
    const rules = favoriteRulesFromLines(DEFAULT_FAVORITES);
    expect(matchFavorite("Donut Shop K-Cup Coffee BOGO*", "Donut Shop", rules)).toBeNull();
    expect(matchFavorite("International Delight Coffee Creamer BOGO*", "International Delight", rules)?.label).toBe("creamer");
  });
});
