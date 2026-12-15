import type { ScanItem } from "../../core/scan-types";
import type { EventDraft } from "../dedupe";
import { publixImportance } from "../importance";
import { etDateKey, formatEtIso } from "../time";
import { favoriteRulesFromLines, isBogo, matchFavorite } from "./favorites";

export interface FlippFlyer {
  id?: number;
  merchant?: string;
  name?: string;
  valid_from?: string;
  valid_to?: string;
}

export interface FlippItem {
  id?: number;
  name?: string | null;
  brand?: string | null;
  price?: string | null;
  sale_story?: string | null;
  pre_price_text?: string | null;
  post_price_text?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
}

function dayLabel(value: string | null | undefined, now: Date): string {
  const ms = Date.parse(value || "");
  return Number.isFinite(ms) ? etDateKey(new Date(ms)) : etDateKey(now);
}

export function rangeCovers(from: string | null | undefined, to: string | null | undefined, now: Date): boolean {
  if (!from || !to) return false;
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  return now.getTime() >= start && now.getTime() <= end;
}

export function findPublixFlyer(flyers: FlippFlyer[], now: Date): FlippFlyer | null {
  const publix = flyers.filter((flyer) => (flyer.merchant || "").trim().toLowerCase() === "publix" && flyer.id);
  const weekly = publix.filter((flyer) => /weekly ad/i.test(flyer.name || "") && !/español|espanol|spanish/i.test(flyer.name || ""));
  const pool = weekly.length ? weekly : publix;
  const covering = pool.filter((flyer) => rangeCovers(flyer.valid_from, flyer.valid_to, now));
  const ranked = (covering.length ? covering : pool).slice().sort((a, b) => Date.parse(b.valid_from || "") - Date.parse(a.valid_from || ""));
  return ranked[0] ?? null;
}

export function parsePublixItems(input: {
  flyer: FlippFlyer;
  items: FlippItem[];
  favorites: string[];
  now: Date;
  postalCode: string;
}): { items: ScanItem[]; events: EventDraft[] } {
  const rules = favoriteRulesFromLines(input.favorites);
  const covers = rangeCovers(input.flyer.valid_from, input.flyer.valid_to, input.now);
  const week = `${input.flyer.name || "Publix"} ${dayLabel(input.flyer.valid_from, input.now)}–${dayLabel(input.flyer.valid_to, input.now)}`;
  const items: ScanItem[] = [];
  const events: EventDraft[] = [];
  const seen = new Set<number>();
  for (const row of input.items) {
    if (row.id == null || seen.has(row.id)) continue;
    const favorite = matchFavorite(row.name || "", row.brand || "", rules);
    if (!favorite) continue;
    seen.add(row.id);
    const bogo = isBogo(row);
    const itemCovers = covers && (row.valid_from && row.valid_to ? rangeCovers(row.valid_from, row.valid_to, input.now) : true);
    const rule = publixImportance({ favorite: true, bogo, covers: itemCovers });
    if (!rule) continue;
    const title = row.name || favorite.label;
    const reason = itemCovers && bogo ? `${rule.reason}. ${week}. ${input.postalCode}` : rule.reason;
    const id = `flyer:${input.flyer.id}:${row.id}`;
    const item: ScanItem = {
      id,
      shop: "Publix",
      type: "bogo",
      title,
      at: formatEtIso(input.now),
      important: rule.important,
      reason,
    };
    items.push(item);
    events.push({ id, source: "publix", shop: "Publix", type: "bogo", title, important: rule.important, reason });
  }
  return { items, events };
}
