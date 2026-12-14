/** Rules live in code. Summaries may use a model later. Importance never does. */

export function orderImportance(input: { isNew: boolean; dueToday: boolean }): { type: "order" | "due_to_ship"; important: boolean; reason: string } | null {
  if (input.isNew && input.dueToday) return { type: "order", important: true, reason: "New order due to ship today" };
  if (input.isNew) return { type: "order", important: true, reason: "New order" };
  if (input.dueToday) return { type: "due_to_ship", important: true, reason: "Order due to ship today" };
  return null;
}

export function openOrderItem(): { important: false; reason: string } {
  return { important: false, reason: "Open order" };
}

export function reviewImportance(rating: number): { important: boolean; reason: string } {
  if (rating >= 1 && rating <= 3) return { important: true, reason: "1–3 star review" };
  return { important: false, reason: "4–5 star review" };
}

export function listingImportance(state: string): { important: boolean; reason: string; type: "listing_inactive" | "sold_out" } | null {
  if (state === "sold_out") return { important: true, type: "sold_out", reason: "Listing sold out" };
  if (state === "inactive" || state === "expired" || state === "deactivated") {
    return { important: true, type: "listing_inactive", reason: "Listing deactivated" };
  }
  return null;
}

/** Several open receipts for one buyer. The poller alerts so those orders can ship together. */
export function combineImportance(openCount: number): { important: boolean; reason: string } | null {
  if (openCount < 2) return null;
  return { important: true, reason: `${openCount} open orders for the same buyer` };
}

export function publixImportance(input: { favorite: boolean; bogo: boolean; covers: boolean }): { important: boolean; reason: string } | null {
  if (!input.favorite) return null;
  if (!input.covers) return { important: false, reason: "Flyer dates do not cover today" };
  if (!input.bogo) return { important: false, reason: "Favorite is on the flyer, not BOGO" };
  return { important: true, reason: "Favorite on BOGO" };
}
