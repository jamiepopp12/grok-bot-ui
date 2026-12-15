import { tenYearYield } from "../scans/rates/parse";
import type { ConnectRow, OrderRow, OrderSource, RateBoard } from "./types";

const ORDER_KINDS = new Set(["etsy", "ebay", "shopify"]);
const ORDER_TYPES = new Set(["order", "due_to_ship", "receipt", "sale"]);

export const TREASURY_CSV =
  "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/all/all?type=daily_treasury_yield_curve&field_tdr_date_value=2026&page&_format=csv";

export function deskOrders(sources: OrderSource[]): { orders: OrderRow[]; connect: ConnectRow[] } {
  const orders: OrderRow[] = [];
  const connect: ConnectRow[] = [];
  for (const source of sources) {
    if (!ORDER_KINDS.has(source.kind)) continue;
    if (source.phase === "not_configured" || source.phase === "stub") {
      connect.push({ id: source.id, name: source.name, detail: "Connect in Scans" });
      continue;
    }
    if (source.phase === "disabled") {
      connect.push({ id: source.id, name: source.name, detail: "Turn it on in Scans" });
      continue;
    }
    const rows = source.items.filter((item) => ORDER_TYPES.has(item.type));
    if (source.phase === "error" && !rows.length) {
      connect.push({ id: source.id, name: source.name, detail: "Couldn't refresh" });
      continue;
    }
    for (const item of rows) {
      orders.push({ shop: item.shop || source.name, title: item.title, at: item.at, source: source.name });
    }
  }
  return { orders, connect };
}

export async function loadTenYear(fetchImpl: typeof fetch): Promise<RateBoard> {
  try {
    const response = await fetchImpl(TREASURY_CSV, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return { yield: null, error: "Treasury rates are offline." };
    const value = tenYearYield(await response.text());
    if (value == null) return { yield: null, error: "The 10-year was not in the Treasury file." };
    return { yield: value, error: "" };
  } catch {
    return { yield: null, error: "Treasury rates are offline." };
  }
}
