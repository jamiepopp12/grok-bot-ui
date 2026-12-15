import type { ScanCommandResult, ScanSecretPatch, ScanSnapshot, ScanSourceView } from "../core/scan-types";
import { defaultScanConfig, parseScanConfig } from "../scans/config";
import { estimateMonthlyAi } from "../scans/xai-cost";
import { STAYS_WITH_BOT } from "../scans/presets";
import { formatEtIso } from "../scans/time";

let config = defaultScanConfig();
const runs = new Map<string, string>();
const listeners = new Set<() => void>();
const saved = { etsy: false, ebay: false, xai: false, wakes: new Set<string>() };

function emit(): void {
  for (const listener of listeners) listener();
}

function source(partial: Pick<ScanSourceView, "id" | "name" | "kind"> & Partial<ScanSourceView>): ScanSourceView {
  return {
    enabled: true,
    everyMinutes: 5,
    daily: config.publix.daily,
    thursday: config.publix.thursday,
    saturday: config.publix.saturday,
    saturdayRecheck: config.publix.saturdayRecheck,
    postalCodes: [],
    favorites: [],
    shops: [],
    phase: "idle",
    lastRunAt: runs.get(partial.id) ?? null,
    lastOkAt: runs.get(partial.id) ?? null,
    nextRunAt: null,
    lastError: null,
    apiCallsToday: 0,
    tokenExpiresAt: null,
    counts: { items: 0, new: 0, important: 0 },
    items: [],
    events: [],
    wakeBot: "",
    wakeSaved: saved.wakes.has(partial.id),
    notice: "This preview does not call Etsy, Publix, or the web.",
    summary: "",
    url: "",
    jsonPath: "",
    keyword: "",
    bot: partial.bot || partial.name,
    watchId: "",
    xai: false,
    xaiMode: "off",
    module: "",
    cron: "",
    crons: [],
    ...partial,
  };
}

export function previewSnapshot(): ScanSnapshot {
  const sources: ScanSourceView[] = [
    source({
      id: "etsy",
      name: "Etsy",
      kind: "etsy",
      enabled: config.etsy.enabled,
      everyMinutes: config.etsy.everyMinutes,
      shops: config.etsy.shops,
      wakeBot: config.etsy.wakeBot,
      phase: saved.etsy && config.etsy.shops.some((shop) => shop.shopId && shop.enabled) ? "idle" : "not_configured",
      bot: "Betsy",
    }),
    source({
      id: "publix",
      name: "Publix BOGO",
      kind: "publix",
      enabled: config.publix.enabled,
      everyMinutes: null,
      postalCodes: config.publix.postalCodes,
      favorites: config.publix.favorites,
      wakeBot: config.publix.wakeBot,
      phase: config.publix.enabled ? "idle" : "disabled",
      bot: "BOGO",
    }),
    source({
      id: "ebay",
      name: "eBay",
      kind: "ebay",
      enabled: config.ebay.enabled,
      everyMinutes: config.ebay.everyMinutes,
      wakeBot: config.ebay.wakeBot,
      phase: config.ebay.enabled ? "stub" : "not_configured",
      notice: "eBay calls stay off until that module is finished.",
      bot: "Mickey",
    }),
    ...config.watches.map((watch) =>
      source({
        id: watch.module === "http" ? `http:${watch.id}` : watch.id,
        name: watch.name,
        kind: watch.module === "http" ? "http" : watch.module,
        enabled: watch.enabled,
        everyMinutes: watch.everyMinutes,
        wakeBot: watch.wakeBot,
        jsonPath: watch.jsonPath,
        phase: !watch.enabled ? "disabled" : watch.module === "canvas" || watch.module === "imap" || watch.module === "shopify" ? "not_configured" : "idle",
        bot: watch.bot || "Web",
        watchId: watch.id,
        keyword: watch.keyword,
        url: watch.url,
        cron: watch.cron,
        crons: watch.crons,
        xai: watch.xai,
        xaiMode: watch.xaiMode,
        module: watch.module,
      }),
    ),
  ];
  return {
    engineVersion: "2.4.1",
    updatedAt: null,
    summaries: config.summaries,
    xaiSaved: saved.xai,
    stays: STAYS_WITH_BOT,
    xaiCapUsd: config.xaiCapUsd,
    xaiEstimateUsd: estimateMonthlyAi(config).expectedUsd,
    xaiEstimateMaxUsd: estimateMonthlyAi(config).maxUsd,
    xaiUsage: { month: "", tokensIn: 0, tokensOut: 0, costUsd: 0 },
    canvasSaved: false,
    imapSaved: false,
    etsy: { keySaved: saved.etsy, secretSaved: saved.etsy, accessSaved: saved.etsy, refreshSaved: saved.etsy },
    ebay: { clientSaved: saved.ebay, secretSaved: saved.ebay, refreshSaved: saved.ebay },
    sources,
  };
}

export function previewSaveConfig(raw: unknown): ScanCommandResult {
  config = parseScanConfig(raw);
  emit();
  return { ok: true, message: "Scan settings saved." };
}

export function previewSaveSecrets(patch: ScanSecretPatch): ScanCommandResult {
  if (patch.kind === "etsy" || patch.kind === "etsy-import") saved.etsy = patch.kind === "etsy-import" ? !patch.text.includes("not-a-token") : true;
  if (patch.kind === "ebay") saved.ebay = true;
  if (patch.kind === "xai") saved.xai = !patch.clear && Boolean(patch.key?.trim() || saved.xai);
  if (patch.kind === "wake") {
    if (patch.clear) saved.wakes.delete(patch.source);
    else if (patch.url?.trim() || patch.bearer?.trim()) saved.wakes.add(patch.source);
  }
  emit();
  return { ok: true, message: "Saved on this PC." };
}

export function previewRun(id: string): ScanCommandResult {
  runs.set(id, formatEtIso(new Date()));
  emit();
  return { ok: true, message: "Scan finished." };
}

export function previewSubscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
