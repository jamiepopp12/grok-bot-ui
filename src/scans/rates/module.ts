import type { ScanItem } from "../../core/scan-types";
import { cacheBag, pullCached } from "../conditional";
import type { EventDraft } from "../dedupe";
import { parseFeed } from "../http/parse";
import type { ScanContext, ScanModule, ScanRunResult } from "../module";
import { APP_USER_AGENT, scheduleFromWatch } from "../presets";
import { formatEtIso } from "../time";
import { isBigRelease, tenYearYield, yieldMove } from "./parse";

const TREASURY = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/all/all?type=daily_treasury_yield_curve&field_tdr_date_value=2026&page&_format=csv";
const FEEDS = [
  ["mnd", "https://www.mortgagenewsdaily.com/rss/news"],
  ["fed", "https://www.federalreserve.gov/feeds/press_all.xml"],
  ["bls", "https://www.bls.gov/feed/bls_latest.rss"],
];

export function createRatesModule(id: "burns-brief" | "burns-alert"): ScanModule {
  return {
    id,
    name: id === "burns-brief" ? "Morning rates" : "Big-event alert",
    kind: "rates",
    schedule(config) {
      return scheduleFromWatch(config.watches.find((row) => row.id === id));
    },
    run: (ctx) => runRates(ctx, id),
  };
}

async function runRates(ctx: ScanContext, id: string): Promise<ScanRunResult> {
  const at = formatEtIso(ctx.now);
  const headers = { accept: "text/csv, application/xml, text/xml, */*", "user-agent": APP_USER_AGENT };
  const bag = cacheBag(ctx.state.cursor);
  let calls = 0;
  const items: ScanItem[] = [];
  const events: EventDraft[] = [];
  const treasury = await pullCached({ fetchImpl: ctx.fetch, now: ctx.now.getTime(), bag, key: "treasury", url: TREASURY, headers, keepBody: true });
  calls += treasury.calls;
  const current = treasury.text ? tenYearYield(treasury.text) : null;
  const previous = typeof ctx.state.cursor.yield === "number" ? ctx.state.cursor.yield : null;
  if (current != null) {
    const move = yieldMove(previous, current);
    const title = `10-year yield ${current.toFixed(2)}`;
    const important = move.important;
    items.push({ id: `yield:${current}`, type: "yield", title, at, important, reason: previous == null ? "Baseline yield" : `Change ${move.delta}` });
    if (move.important) events.push({ id: `yield:${current}`, source: id, shop: "Treasury", type: "yield", title, important: true, reason: `10-year moved ${move.delta}` });
  }
  for (const [name, url] of FEEDS) {
    const feed = await pullCached({ fetchImpl: ctx.fetch, now: ctx.now.getTime(), bag, key: name, url, headers });
    calls += feed.calls;
    if (!feed.ok || feed.notModified) continue;
    for (const entry of parseFeed(feed.text).slice(0, 8)) {
        const release = isBigRelease(entry.title);
        const important = release;
        items.push({ id: `${name}:${entry.id}`, type: "release", title: entry.title, at, important, reason: release ? "Scheduled release" : "Rate headline" });
        if (important) events.push({ id: `${name}:${entry.id}`, source: id, shop: name, type: "release", title: entry.title, important: true, reason: "Scheduled release published" });
    }
  }
  return {
    ok: true,
    items: items.slice(0, 24),
    events,
    apiCalls: calls,
    cursor: { ...(current != null ? { yield: current } : {}), httpCache: bag },
    notice: "Freddie Mac's spreadsheet is not parsed. The 10-year comes from the Treasury CSV.",
  };
}
