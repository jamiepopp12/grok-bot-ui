import type { ScanConfig } from "../../core/scan-types";
import type { ScanContext, ScanModule, ScanRunResult } from "../module";
import { ebayConfigured } from "../secrets";

/** Documented Sell and Post-Order reads. The module does not call them until keys exist and the client is finished. */
export const EBAY_ENDPOINTS = {
  orders: "https://api.ebay.com/sell/fulfillment/v1/order",
  conversations: "https://api.ebay.com/commerce/message/v1/conversation",
  inquiries: "https://api.ebay.com/post-order/v2/inquiry/search",
  cases: "https://api.ebay.com/post-order/v2/casemanagement/search",
  returns: "https://api.ebay.com/post-order/v2/return/search",
} as const;

export function ebayRequestPlan(): { method: "GET"; url: string }[] {
  return Object.values(EBAY_ENDPOINTS).map((url) => ({ method: "GET" as const, url }));
}

export function createEbayModule(): ScanModule {
  return {
    id: "ebay",
    name: "eBay",
    kind: "ebay",
    schedule(config: ScanConfig) {
      return { kind: "interval", everyMs: config.ebay.everyMinutes * 60_000, expressions: [] };
    },
    async run(ctx: ScanContext): Promise<ScanRunResult> {
      if (!ebayConfigured(ctx.secrets)) {
        return {
          ok: true,
          skipped: "not_configured",
          items: [],
          events: [],
          apiCalls: 0,
          notice: "eBay is not configured. Orders, messages, and returns stay idle until API keys are saved. Price suggestions and relists stay with Mickey.",
        };
      }
      return {
        ok: true,
        skipped: "stub",
        items: [],
        events: [],
        apiCalls: 0,
        notice: "Keys are saved. eBay calls stay off until that module is finished.",
      };
    },
  };
}
