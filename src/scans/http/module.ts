import type { ScanConfig, ScanItem } from "../../core/scan-types";
import type { EventDraft } from "../dedupe";
import type { ScanContext, ScanModule, ScanRunResult } from "../module";
import { redactText } from "../redact";
import { formatEtIso } from "../time";
import { cacheBag, pullCached } from "../conditional";
import { APP_USER_AGENT, scheduleFromWatch } from "../presets";
import { httpFeedPlan } from "./feed";
import { digest, looksLikeFeed, parseFeed, parseJsonItems, readJsonPath } from "./parse";

export function createHttpModule(watchId: string): ScanModule {
  return {
    id: `http:${watchId}`,
    name: "Web watch",
    kind: "http",
    schedule(config: ScanConfig) {
      return scheduleFromWatch(config.watches.find((row) => row.id === watchId));
    },
    async run(ctx: ScanContext): Promise<ScanRunResult> {
      const watch = ctx.config.watches.find((row) => row.id === watchId);
      const name = watch?.name?.trim() || "Web watch";
      if (!watch?.url.trim()) {
        return { ok: true, skipped: "not_configured", items: [], events: [], notice: "Add a URL.", apiCalls: 0 };
      }
      const bag = cacheBag(ctx.state.cursor);
      const pulled = await pullCached({
        fetchImpl: ctx.fetch,
        now: ctx.now.getTime(),
        bag,
        key: "feed",
        url: watch.url,
        headers: { accept: "application/json, application/rss+xml, application/atom+xml, text/plain, */*", "user-agent": APP_USER_AGENT },
      });
      if (!pulled.ok) return { ok: false, items: [], events: [], error: redactText(pulled.error, [watch.url]).slice(0, 180), apiCalls: pulled.calls, cursor: { httpCache: bag } };
      if (pulled.notModified) return { ok: true, items: [], events: [], apiCalls: pulled.calls, cursor: { ready: true, httpCache: bag }, notice: "Not modified" };
      const body = pulled.text;
      const at = formatEtIso(ctx.now);
      const ready = ctx.state.cursor.ready === true;
      const jsonItems = !watch.jsonPath.trim() && !looksLikeFeed(body) ? parseJsonItems(body) : [];
      if ((looksLikeFeed(body) || jsonItems.length) && !watch.jsonPath.trim()) {
        const entries = looksLikeFeed(body) ? parseFeed(body) : jsonItems;
        const seen = new Set(ctx.state.seenIds);
        const plan = httpFeedPlan({ watchId, keyword: watch.keyword, ready, seen, entries });
        const items: ScanItem[] = entries.slice(0, 20).map((entry) => ({
          id: entry.id,
          type: "feed",
          title: entry.title,
          at,
          important: false,
          reason: "Feed item",
        }));
        const events: EventDraft[] = plan.events.map((entry) => ({
          id: entry.id,
          source: `http:${watchId}`,
          shop: "",
          type: "feed",
          title: entry.title,
          important: true,
          reason: watch.keyword.trim() ? "Keyword match" : "New feed item",
        }));
        for (const event of events) {
          const item = items.find((row) => row.id === event.id);
          if (item) {
            item.important = true;
            item.reason = "New feed item";
          }
        }
        const notice = !ready || plan.rebaseline ? "Baseline saved. Later changes alert." : "";
        return { ok: true, items, events, seenAdd: plan.seenAdd, seenKeep: plan.seenKeep, apiCalls: pulled.calls, cursor: { ready: true, httpCache: bag }, notice };
      }

      let watched: unknown = body.slice(0, 20_000);
      if (watch.jsonPath.trim()) {
        try {
          watched = readJsonPath(JSON.parse(body), watch.jsonPath);
        } catch {
          return { ok: false, items: [], events: [], error: "The page was not JSON.", apiCalls: pulled.calls, cursor: { httpCache: bag } };
        }
      } else if (watch.keyword.trim()) {
        watched = body.toLowerCase().includes(watch.keyword.trim().toLowerCase());
      }
      const next = digest(watched);
      const previous = typeof ctx.state.cursor.digest === "string" ? ctx.state.cursor.digest : "";
      const changed = ready && previous !== next;
      const keyword = watch.keyword.trim();
      const title = name;
      const reason = !ready ? "Baseline saved. Later changes alert." : changed ? (keyword ? `Keyword “${keyword}” changed` : "Watched value changed") : "No change";
      const item: ScanItem = { id: watchId, type: "watch", title, at, important: changed, reason };
      const events: EventDraft[] = changed ? [{ id: `${watchId}:${next.slice(0, 12)}`, source: `http:${watchId}`, shop: "", type: "watch", title, important: true, reason }] : [];
      return { ok: true, items: [item], events, apiCalls: pulled.calls, cursor: { ready: true, digest: next, httpCache: bag }, notice: reason };
    },
  };
}
