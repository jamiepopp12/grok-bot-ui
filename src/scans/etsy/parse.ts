import type { ScanItem } from "../../core/scan-types";
import type { EventDraft } from "../dedupe";
import { combineImportance, listingImportance, openOrderItem, orderImportance, reviewImportance } from "../importance";
import { etDateKey, formatEtIso } from "../time";

export interface EtsyMoney {
  amount?: number;
  divisor?: number;
  currency_code?: string;
}

export interface EtsyTransaction {
  transaction_id?: number;
  title?: string;
  expected_ship_date?: number | null;
  listing_id?: number;
}

export interface EtsyReceipt {
  receipt_id?: number;
  buyer_user_id?: number;
  name?: string;
  created_timestamp?: number;
  is_shipped?: boolean;
  grandtotal?: EtsyMoney;
  transactions?: EtsyTransaction[];
}

export interface EtsyReview {
  listing_id?: number;
  transaction_id?: number;
  buyer_user_id?: number;
  rating?: number;
  review?: string;
  created_timestamp?: number;
  create_timestamp?: number;
}

export interface EtsyListing {
  listing_id?: number;
  title?: string;
  state?: string;
  updated_timestamp?: number;
}

export interface EtsyList<T> {
  count?: number;
  results?: T[];
}

function unixMs(seconds: number | null | undefined): number | null {
  if (!seconds || !Number.isFinite(seconds)) return null;
  return seconds * 1000;
}

function money(value: EtsyMoney | undefined): string {
  if (!value || typeof value.amount !== "number") return "";
  const divisor = value.divisor || 100;
  const amount = (value.amount / divisor).toFixed(2);
  return `${value.currency_code || "USD"} ${amount}`;
}

function dueToday(receipt: EtsyReceipt, now: Date): boolean {
  const today = etDateKey(now);
  return (receipt.transactions ?? []).some((row) => {
    const ms = unixMs(row.expected_ship_date);
    return ms != null && etDateKey(new Date(ms)) === today;
  });
}

export function parseEtsyPoll(input: {
  shopName: string;
  shopId: string;
  now: Date;
  seen: ReadonlySet<string>;
  sinceMs: number | null;
  listingsBootstrapped: boolean;
  receipts: EtsyReceipt[];
  reviews: EtsyReview[];
  inactive: EtsyListing[];
  soldOut: EtsyListing[];
  includeListings: boolean;
}): { items: ScanItem[]; events: EventDraft[]; seenAdd: string[] } {
  const items: ScanItem[] = [];
  const events: EventDraft[] = [];
  const seenAdd: string[] = [];
  const floor = input.sinceMs ?? input.now.getTime() - 24 * 60 * 60 * 1000;
  const shop = input.shopName;

  const openByBuyer = new Map<string, EtsyReceipt[]>();
  for (const receipt of input.receipts) {
    if (receipt.is_shipped || receipt.receipt_id == null) continue;
    const buyer = String(receipt.buyer_user_id ?? receipt.name ?? "buyer");
    const group = openByBuyer.get(buyer) ?? [];
    group.push(receipt);
    openByBuyer.set(buyer, group);

    const created = unixMs(receipt.created_timestamp) ?? input.now.getTime();
    const receiptKey = `receipt:${input.shopId}:${receipt.receipt_id}`;
    const dueId = `due:${input.shopId}:${receipt.receipt_id}:${etDateKey(input.now)}`;
    const isNew = !input.seen.has(`etsy:order:${receiptKey}`) && created >= floor;
    const due = dueToday(receipt, input.now) && !input.seen.has(`etsy:due_to_ship:${dueId}`);
    const rule = orderImportance({ isNew, dueToday: due });
    const open = openOrderItem();
    const type = rule?.type ?? "order";
    const important = rule?.important ?? open.important;
    const reason = rule?.reason ?? open.reason;
    const total = money(receipt.grandtotal);
    const title = `Order ${receipt.receipt_id}${receipt.name ? ` · ${receipt.name}` : ""}${total ? ` · ${total}` : ""}`;
    const itemId = type === "due_to_ship" ? dueId : receiptKey;
    if (isNew && dueToday(receipt, input.now)) seenAdd.push(`etsy:due_to_ship:${dueId}`);
    items.push({
      id: itemId,
      shop,
      type,
      title,
      at: formatEtIso(new Date(created)),
      important,
      reason,
    });
    if (rule) {
      events.push({ id: itemId, source: "etsy", shop, type, title, important: rule.important, reason });
    }
  }

  for (const [buyer, group] of openByBuyer) {
    const rule = combineImportance(group.length);
    if (!rule) continue;
    const names = group[0]?.name || `Buyer ${buyer}`;
    const title = `${names} has ${group.length} open orders`;
    const id = `combine:${input.shopId}:${buyer}`;
    items.push({ id, shop, type: "combine_ship", title, at: formatEtIso(input.now), important: rule.important, reason: rule.reason });
    events.push({ id, source: "etsy", shop, type: "combine_ship", title, important: rule.important, reason: rule.reason });
  }

  for (const review of input.reviews) {
    const createdSec = review.created_timestamp || review.create_timestamp || 0;
    const created = unixMs(createdSec) ?? input.now.getTime();
    const id = `review:${input.shopId}:${review.transaction_id || review.listing_id || createdSec}`;
    if (created < floor && input.seen.has(`etsy:review:${id}`)) continue;
    const rating = Number(review.rating ?? 0);
    const rule = reviewImportance(rating);
    const snippet = (review.review || "").trim().slice(0, 80);
    const title = `${rating || "?"} star review${snippet ? `: ${snippet}` : ""}`;
    items.push({ id, shop, type: "review", title, at: formatEtIso(new Date(created)), important: rule.important, reason: rule.reason });
    if (created >= floor) {
      events.push({ id, source: "etsy", shop, type: "review", title, important: rule.important, reason: rule.reason });
    }
  }

  if (input.includeListings) {
    for (const listing of [...input.inactive, ...input.soldOut]) {
      if (listing.listing_id == null) continue;
      const rule = listingImportance(listing.state || "inactive");
      if (!rule) continue;
      const id = `listing:${input.shopId}:${listing.listing_id}:${listing.state || "inactive"}`;
      const title = listing.title || `Listing ${listing.listing_id}`;
      const at = formatEtIso(new Date(unixMs(listing.updated_timestamp) ?? input.now.getTime()));
      items.push({ id, shop, type: rule.type, title, at, important: rule.important, reason: rule.reason });
      if (input.listingsBootstrapped) {
        events.push({ id, source: "etsy", shop, type: rule.type, title, important: rule.important, reason: rule.reason });
      } else {
        seenAdd.push(`etsy:${rule.type}:${id}`);
      }
    }
  }

  return { items, events, seenAdd };
}
