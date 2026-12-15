import type { ScanConfig, ScanItem } from "../../core/scan-types";
import type { EventDraft } from "../dedupe";
import { dailyCron, morningCron } from "../cron";
import type { ScanContext, ScanModule, ScanRunResult } from "../module";
import { redactText } from "../redact";
import { APP_USER_AGENT } from "../presets";
import { findPublixFlyer, parsePublixItems, type FlippFlyer, type FlippItem } from "./parse";

const FLYER_LIST = "https://backflipp.wishabi.com/flipp/flyers";

export function createPublixModule(): ScanModule {
  return {
    id: "publix",
    name: "Publix BOGO",
    kind: "publix",
    schedule(config: ScanConfig) {
      const expressions = [dailyCron(config.publix.daily || "08:00"), morningCron(config.publix.thursday || "08:00", 4)];
      if (config.publix.saturdayRecheck) expressions.push(morningCron(config.publix.saturday || "08:00", 6));
      return { kind: "cron", everyMs: 0, expressions };
    },
    run: runPublix,
  };
}

async function runPublix(ctx: ScanContext): Promise<ScanRunResult> {
  const codes = ctx.config.publix.postalCodes.map((code) => code.trim()).filter(Boolean);
  if (!codes.length) return { ok: true, skipped: "not_configured", items: [], events: [], notice: "Add a postal code.", apiCalls: 0 };
  const items: ScanItem[] = [];
  const events: EventDraft[] = [];
  const seen = new Set<string>();
  let calls = 0;
  const errors: string[] = [];
  let found = 0;
  for (const postal of codes) {
    try {
      const listUrl = `${FLYER_LIST}?locale=en-us&postal_code=${encodeURIComponent(postal)}`;
      const list = await getJson<{ flyers?: FlippFlyer[] }>(listUrl, ctx.fetch);
      calls += 1;
      const flyer = findPublixFlyer(list.flyers ?? [], ctx.now);
      if (!flyer?.id) continue;
      found += 1;
      const detail = await getJson<{ items?: FlippItem[] }>(`${FLYER_LIST}/${flyer.id}`, ctx.fetch);
      calls += 1;
      const parsed = parsePublixItems({ flyer, items: detail.items ?? [], favorites: ctx.config.publix.favorites, now: ctx.now, postalCode: postal });
      for (const item of parsed.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      for (const event of parsed.events) {
        if (seen.has(`event:${event.id}`)) continue;
        seen.add(`event:${event.id}`);
        events.push(event);
      }
      ctx.log(`publix ${postal} flyer ${flyer.id} favorites ${parsed.items.length}`);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "Publix flyer request failed");
    }
  }
  if (!found && errors.length === codes.length) {
    return { ok: false, items: [], events: [], error: errors[0]?.slice(0, 180), apiCalls: calls };
  }
  const notice = found ? (errors.length ? "One postal code failed. The other flyer was saved." : "") : `No Publix flyer for ${codes.join(", ")}`;
  return { ok: found > 0 || errors.length === 0, items, events, notice, apiCalls: calls, error: found > 0 ? undefined : errors[0]?.slice(0, 180) };
}

async function getJson<T>(url: string, fetchImpl: typeof fetch): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: { accept: "application/json", "user-agent": APP_USER_AGENT },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Flyer request failed";
    throw new Error(redactText(message, []));
  }
  if (!response.ok) throw new Error(`Flyer request returned ${response.status}`);
  return (await response.json()) as T;
}
