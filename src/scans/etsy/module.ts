import type { ScanConfig, ScanItem } from "../../core/scan-types";
import type { EventDraft } from "../dedupe";
import { etDateKey } from "../time";
import { etsyConfigured, type ScanSecrets } from "../secrets";
import type { ScanContext, ScanModule, ScanRunResult } from "../module";
import { etsyGet, etsyHeaders, listingsUrl, receiptsUrl, refreshEtsyToken, reviewsUrl, tokenDue } from "./client";
import { parseEtsyPoll, type EtsyList, type EtsyListing, type EtsyReceipt, type EtsyReview } from "./parse";

export function createEtsyModule(): ScanModule {
  return {
    id: "etsy",
    name: "Etsy",
    kind: "etsy",
    schedule(config: ScanConfig) {
      return { kind: "interval", everyMs: config.etsy.everyMinutes * 60_000, expressions: [] };
    },
    run: runEtsy,
  };
}

async function runEtsy(ctx: ScanContext): Promise<ScanRunResult> {
  const shops = ctx.config.etsy.shops.filter((shop) => shop.enabled && shop.shopId.trim());
  if (!etsyConfigured(ctx.secrets) || !shops.length) {
    const notice = !etsyConfigured(ctx.secrets)
      ? "Etsy is not configured. Import a keystring, shared secret, access token, and refresh token."
      : "Add a shop id for Popp Custom Creations or Jesus Quest.";
    return { ok: true, skipped: "not_configured", items: [], events: [], notice, apiCalls: 0 };
  }

  const secrets = ctx.secrets;
  const secretList = [secrets.etsy.keystring, secrets.etsy.sharedSecret, secrets.etsy.accessToken, secrets.etsy.refreshToken].filter(Boolean);
  let calls = 0;
  let access = secrets.etsy.accessToken;
  let refresh = secrets.etsy.refreshToken;
  let expiresAt = secrets.etsy.expiresAt;
  if (tokenDue(expiresAt, ctx.now) || !access) {
    const next = await refreshEtsyToken({ secrets: { ...secrets.etsy, accessToken: access, refreshToken: refresh }, now: ctx.now, fetchImpl: ctx.fetch });
    calls += 1;
    access = next.accessToken;
    refresh = next.refreshToken;
    expiresAt = next.expiresAt;
    const updated: ScanSecrets = { ...secrets, etsy: { ...secrets.etsy, accessToken: access, refreshToken: refresh, expiresAt } };
    ctx.saveSecrets(updated);
  }

  const seen = new Set(ctx.state.seenIds);
  const sinceMs = typeof ctx.state.cursor.sinceMs === "number" ? ctx.state.cursor.sinceMs : null;
  const today = etDateKey(ctx.now);
  const includeListings = ctx.state.cursor.listingsOn !== today;
  const listingsBootstrapped = ctx.state.cursor.listingsBootstrapped === true;
  const minCreated = Math.floor((sinceMs ?? ctx.now.getTime() - 24 * 60 * 60 * 1000) / 1000);
  const items: ScanItem[] = [];
  const events: EventDraft[] = [];
  const seenAdd: string[] = [];
  const errors: string[] = [];

  const get = async <T>(url: string): Promise<T> => {
    try {
      calls += 1;
      return await etsyGet<T>(url, etsyHeaders(secrets.etsy.keystring, access), ctx.fetch, secretList);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Etsy request failed";
      if (!secrets.etsy.sharedSecret || !/returned 40[13]/.test(message)) throw error;
      calls += 1;
      return await etsyGet<T>(url, etsyHeaders(secrets.etsy.keystring, access, secrets.etsy.sharedSecret), ctx.fetch, secretList);
    }
  };

  for (const shop of shops) {
    try {
      const receipts = await collect<EtsyReceipt>((offset) => receiptsUrl(shop.shopId, offset), get);
      const reviews = await collect<EtsyReview>((offset) => reviewsUrl(shop.shopId, minCreated, offset), get);
      let inactive: EtsyListing[] = [];
      let soldOut: EtsyListing[] = [];
      if (includeListings) {
        inactive = await collect<EtsyListing>((offset) => listingsUrl(shop.shopId, "inactive", offset), get);
        soldOut = await collect<EtsyListing>((offset) => listingsUrl(shop.shopId, "sold_out", offset), get);
      }
      const parsed = parseEtsyPoll({
        shopName: shop.name || shop.shopId,
        shopId: shop.shopId,
        now: ctx.now,
        seen,
        sinceMs,
        listingsBootstrapped,
        receipts,
        reviews,
        inactive,
        soldOut,
        includeListings,
      });
      items.push(...parsed.items);
      events.push(...parsed.events);
      seenAdd.push(...parsed.seenAdd);
      ctx.log(`etsy ${shop.name || "shop"} receipts ${receipts.length} reviews ${reviews.length}`);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "Etsy request failed");
    }
  }

  return {
    ok: errors.length === 0,
    items,
    events,
    seenAdd,
    error: errors[0]?.slice(0, 180),
    apiCalls: calls,
    tokenExpiresAt: expiresAt,
    notice: errors.length ? "" : `${shops.length} shop${shops.length === 1 ? "" : "s"}`,
    cursor: includeListings ? { listingsOn: today, listingsBootstrapped: true } : undefined,
  };
}

async function collect<T>(urlFor: (offset: number) => string, get: <R>(url: string) => Promise<R>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < 5; page += 1) {
    const body = await get<EtsyList<T>>(urlFor(page * 100));
    const chunk = body.results ?? [];
    rows.push(...chunk);
    if (chunk.length < 100) break;
  }
  return rows;
}
