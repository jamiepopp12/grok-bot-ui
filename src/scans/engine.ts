import packageJson from "../../package.json";
import type { ScanCommandResult, ScanConfig, ScanSecretPatch, ScanSnapshot, ScanSourceView } from "../core/scan-types";
import { notificationBody, postWake } from "./alert";
import { parseScanConfig } from "./config";
import { dedupeEvents, eventIdFor, wakeBatch } from "./dedupe";
import { parseEtsyImport } from "./etsy/import";
import type { ScanModule } from "./module";
import { createModules, moduleEnabled, wakeBotName } from "./modules";
import { redactText, secretStrings } from "./redact";
import { afterFailure, afterSuccess, dueIds, startupPlan, nextTime, type ScanClock } from "./schedule";
import { ebayConfigured, etsyConfigured, type ScanSecrets } from "./secrets";
import { summarizeScan } from "./summary";
import {
  appendEvents,
  emptyStatusSource,
  eventLine,
  markEventsWoken,
  readEvents,
  readLatest,
  readState,
  readStatus,
  writeLatest,
  writeState,
  writeStatus,
  type StatusFile,
  type StatusSource,
} from "./store";
import { etDateKey, formatEtIso, parseIso } from "./time";

export interface EngineDeps {
  root: string;
  now: () => Date;
  readConfig: () => ScanConfig;
  writeConfig: (config: ScanConfig) => void;
  readSecrets: () => ScanSecrets;
  writeSecrets: (secrets: ScanSecrets) => void;
  fetchImpl: typeof fetch;
  notify: (title: string, body: string) => void;
  log: (line: string) => void;
  xaiKey: () => Promise<string | null>;
  onUpdated?: () => void;
  modules?: (config: ScanConfig) => ScanModule[];
}

export class ScanEngine {
  private clocks = new Map<string, ScanClock>();
  private running = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private started = false;

  constructor(private readonly deps: EngineDeps) {}

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const config = this.deps.readConfig();
    const modules = this.sync(config);
    const status = readStatus(this.deps.root);
    const now = this.deps.now().getTime();
    const due: ScanModule[] = [];
    for (const mod of modules) {
      const clock = this.clocks.get(mod.id);
      if (!clock) continue;
      const plan = startupPlan(clock, parseIso(status?.sources[mod.id]?.last_run_at ?? null), now);
      clock.nextRunAt = plan.nextRunAt;
      if (plan.runNow) due.push(mod);
    }
    this.persistClocks(config);
    for (const mod of due) await this.execute(mod, "startup");
    this.timer = setInterval(() => void this.tick(), 15_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.started = false;
  }

  async tick(): Promise<void> {
    const config = this.deps.readConfig();
    const modules = this.sync(config);
    const now = this.deps.now().getTime();
    for (const id of dueIds([...this.clocks.values()], now)) {
      const mod = modules.find((row) => row.id === id);
      if (mod) await this.execute(mod, "schedule");
    }
  }

  async runNow(id: string): Promise<ScanCommandResult> {
    const config = this.deps.readConfig();
    const modules = this.sync(config);
    const mod = modules.find((row) => row.id === id);
    if (!mod) return { ok: false, message: "That scan is not in the list." };
    if (this.running.has(id)) return { ok: false, message: "That scan is already running." };
    await this.execute(mod, "manual");
    const status = readStatus(this.deps.root);
    const error = status?.sources[id]?.last_error;
    return error ? { ok: false, message: error } : { ok: true, message: "Scan finished." };
  }

  saveConfig(raw: unknown): ScanCommandResult {
    const config = parseScanConfig(raw);
    this.deps.writeConfig(config);
    const modules = this.sync(config);
    const now = this.deps.now().getTime();
    for (const mod of modules) {
      const clock = this.clocks.get(mod.id);
      if (!clock) continue;
      if (!clock.enabled) clock.nextRunAt = null;
      else if (clock.failStreak === 0) clock.nextRunAt = nextTime(clock.schedule, now);
    }
    this.persistClocks(config);
    return { ok: true, message: "Scan settings saved." };
  }

  saveSecrets(patch: ScanSecretPatch): ScanCommandResult {
    const secrets = this.deps.readSecrets();
    if (patch.kind === "etsy") {
      if (patch.clear?.includes("keystring")) secrets.etsy.keystring = "";
      if (patch.clear?.includes("sharedSecret")) secrets.etsy.sharedSecret = "";
      if (patch.clear?.includes("accessToken")) secrets.etsy.accessToken = "";
      if (patch.clear?.includes("refreshToken")) secrets.etsy.refreshToken = "";
      if (patch.keystring?.trim()) secrets.etsy.keystring = patch.keystring.trim();
      if (patch.sharedSecret?.trim()) secrets.etsy.sharedSecret = patch.sharedSecret.trim();
      if (patch.accessToken?.trim()) secrets.etsy.accessToken = patch.accessToken.trim();
      if (patch.refreshToken?.trim()) {
        secrets.etsy.refreshToken = patch.refreshToken.trim();
        secrets.etsy.expiresAt = null;
      }
      this.deps.writeSecrets(secrets);
      return { ok: true, message: "Etsy secrets saved on this PC." };
    }
    if (patch.kind === "etsy-import") {
      let imported;
      try {
        imported = parseEtsyImport(patch.text);
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "Could not read that export." };
      }
      if (imported.keystring) secrets.etsy.keystring = imported.keystring;
      if (imported.sharedSecret) secrets.etsy.sharedSecret = imported.sharedSecret;
      if (imported.accessToken) secrets.etsy.accessToken = imported.accessToken;
      if (imported.refreshToken) {
        secrets.etsy.refreshToken = imported.refreshToken;
        secrets.etsy.expiresAt = null;
      }
      this.deps.writeSecrets(secrets);
      if (imported.shops.length) {
        const config = this.deps.readConfig();
        config.etsy.shops = mergeShops(config.etsy.shops, imported.shops);
        this.deps.writeConfig(config);
      }
      return { ok: true, message: "Etsy tokens imported into the secure store." };
    }
    if (patch.kind === "ebay") {
      if (patch.clear?.includes("clientId")) secrets.ebay.clientId = "";
      if (patch.clear?.includes("clientSecret")) secrets.ebay.clientSecret = "";
      if (patch.clear?.includes("refreshToken")) secrets.ebay.refreshToken = "";
      if (patch.clientId?.trim()) secrets.ebay.clientId = patch.clientId.trim();
      if (patch.clientSecret?.trim()) secrets.ebay.clientSecret = patch.clientSecret.trim();
      if (patch.refreshToken?.trim()) secrets.ebay.refreshToken = patch.refreshToken.trim();
      this.deps.writeSecrets(secrets);
      return { ok: true, message: "eBay secrets saved on this PC. Scanning stays off." };
    }
    if (patch.kind === "xai") {
      secrets.xaiKey = patch.clear ? "" : patch.key?.trim() || secrets.xaiKey;
      if (patch.clear) secrets.xaiKey = "";
      this.deps.writeSecrets(secrets);
      return { ok: true, message: patch.clear ? "Summary key removed." : "Summary key saved on this PC." };
    }
    if (patch.clear) {
      delete secrets.wakes[patch.source];
    } else {
      const current = secrets.wakes[patch.source] ?? { url: "", bearer: "" };
      const url = patch.url === undefined ? current.url : patch.url.trim();
      const bearer = patch.bearer === undefined ? current.bearer : patch.bearer.trim();
      if (!url && !bearer) delete secrets.wakes[patch.source];
      else secrets.wakes[patch.source] = { url, bearer };
    }
    this.deps.writeSecrets(secrets);
    return { ok: true, message: "Wake target saved on this PC." };
  }

  snapshot(): ScanSnapshot {
    const config = this.deps.readConfig();
    const secrets = this.deps.readSecrets();
    const status = readStatus(this.deps.root);
    const modules = this.sync(config);
    return {
      engineVersion: packageJson.version,
      updatedAt: status?.updated_at ?? null,
      summaries: config.summaries,
      xaiSaved: Boolean(secrets.xaiKey.trim()),
      etsy: {
        keySaved: Boolean(secrets.etsy.keystring.trim()),
        secretSaved: Boolean(secrets.etsy.sharedSecret.trim()),
        accessSaved: Boolean(secrets.etsy.accessToken.trim()),
        refreshSaved: Boolean(secrets.etsy.refreshToken.trim()),
      },
      ebay: {
        clientSaved: Boolean(secrets.ebay.clientId.trim()),
        secretSaved: Boolean(secrets.ebay.clientSecret.trim()),
        refreshSaved: Boolean(secrets.ebay.refreshToken.trim()),
      },
      sources: modules.map((mod) => this.sourceView(mod, config, secrets, status)),
    };
  }

  private async execute(mod: ScanModule, reason: "startup" | "schedule" | "manual"): Promise<void> {
    if (this.running.has(mod.id)) return;
    this.running.add(mod.id);
    const config = this.deps.readConfig();
    let secrets = this.deps.readSecrets();
    const state = readState(this.deps.root, mod.id);
    const clock = this.clocks.get(mod.id) ?? {
      id: mod.id,
      enabled: moduleEnabled(mod, config),
      schedule: mod.schedule(config),
      nextRunAt: null,
      failStreak: state.failStreak,
    };
    clock.enabled = moduleEnabled(mod, config);
    clock.schedule = mod.schedule(config);
    const now = this.deps.now();
    const forbidden = secretStrings(secrets);
    try {
      const result = await mod.run({
        now,
        reason,
        config,
        secrets,
        state,
        fetch: this.deps.fetchImpl,
        log: (line) => this.deps.log(redactText(line, secretStrings(secrets))),
        saveSecrets: (next) => {
          secrets = next;
          this.deps.writeSecrets(next);
        },
      });
      const scrubbedError = result.error ? redactText(result.error, secretStrings(secrets)).slice(0, 180) : "";
      const seen = new Set(state.seenIds);
      const fresh = dedupeEvents(result.events, seen);
      const woken = new Set(state.wokenIds);
      const batch = wakeBatch([...state.pendingWakes, ...fresh], woken);
      const wake = secrets.wakes[mod.id];
      const bot = wakeBotName(mod, config);
      const target = wake?.url && wake.bearer ? { url: wake.url, bearer: wake.bearer, bot: bot || mod.name } : null;
      let wakeError = "";
      let woke: { bot: string; at: string; http_status: number } | null = null;
      if (batch.length && target) {
        const posted = await postWake({ target, source: mod.id, detectedAt: now, events: batch, fetchImpl: this.deps.fetchImpl });
        woke = posted.woke;
        wakeError = posted.error ? redactText(posted.error, secretStrings(secrets)).slice(0, 180) : "";
      } else if (batch.length && wake?.url && !wake.bearer) {
        wakeError = "Wake target needs a bearer secret.";
      }
      const wokeIds = new Set(woke ? batch.map((event) => eventIdFor(event)) : []);
      const lines = fresh.map((event) => eventLine(event, now, wokeIds.has(eventIdFor(event)) ? woke : null));
      appendEvents(this.deps.root, mod.id, lines, secretStrings(secrets));
      if (woke) {
        const pendingIds = new Map(batch.filter((event) => !fresh.includes(event)).map((event) => [eventIdFor(event), woke]));
        markEventsWoken(this.deps.root, mod.id, pendingIds, secretStrings(secrets));
        state.wokenIds = [...state.wokenIds, ...wokeIds];
        state.pendingWakes = [];
      } else if (batch.length && target) {
        state.pendingWakes = batch.slice(0, 50);
      } else {
        state.pendingWakes = [];
      }
      for (const event of fresh) seen.add(eventIdFor(event));
      for (const id of result.seenAdd ?? []) seen.add(id);
      state.seenIds = [...seen].slice(-5000);
      if (result.ok && result.cursor) state.cursor = { ...state.cursor, ...result.cursor };
      if (result.ok) state.cursor = { ...state.cursor, sinceMs: now.getTime() };
      const day = etDateKey(now);
      state.apiCalls = (state.apiDay === day ? state.apiCalls : 0) + (result.apiCalls ?? 0);
      state.apiDay = day;
      state.notice = result.notice ?? "";
      state.failStreak = result.ok ? 0 : clock.failStreak + 1;
      const importantFresh = fresh.filter((event) => event.important);
      if (importantFresh.length) {
        this.deps.notify("Popp Bot", notificationBody(mod.kind === "http" ? httpName(config, mod.id) : mod.name, importantFresh));
      }
      let summary = "";
      if (config.summaries && importantFresh.length && result.ok) {
        const key = (await this.deps.xaiKey()) || secrets.xaiKey;
        summary = (await summarizeScan({ apiKey: key, source: mod.name, items: importantFresh, fetchImpl: this.deps.fetchImpl })) ?? "";
      }
      const previous = readLatest(this.deps.root, mod.id);
      const items = result.items.length || result.ok ? result.items : (previous?.items ?? []);
      const counts = {
        items: items.length,
        new: fresh.length,
        important: items.filter((item) => item.important).length,
      };
      writeLatest(
        this.deps.root,
        { source: mod.id, fetched_at: formatEtIso(now), ok: result.ok, items, counts, ...(summary ? { summary } : {}) },
        secretStrings(secrets),
      );
      const nextClock = result.ok ? afterSuccess(clock, now.getTime()) : afterFailure(clock, now.getTime());
      this.clocks.set(mod.id, nextClock);
      state.failStreak = nextClock.failStreak;
      writeState(this.deps.root, mod.id, state, secretStrings(secrets));
      this.writeSourceStatus(mod.id, {
        last_run_at: formatEtIso(now),
        last_ok_at: result.ok ? formatEtIso(now) : (readStatus(this.deps.root)?.sources[mod.id]?.last_ok_at ?? null),
        next_run_at: nextClock.nextRunAt ? formatEtIso(new Date(nextClock.nextRunAt)) : null,
        last_error: scrubbedError || wakeError || null,
        api_calls_today: state.apiCalls,
        token_expires_at: result.tokenExpiresAt !== undefined ? result.tokenExpiresAt : (readStatus(this.deps.root)?.sources[mod.id]?.token_expires_at ?? null),
      }, secretStrings(secrets));
      this.deps.log(`scan ${mod.id} ${result.ok ? "ok" : "error"} new ${fresh.length}`);
    } catch (error) {
      const message = redactText(error instanceof Error ? error.message : "Scan failed", forbidden).slice(0, 180);
      const failed = afterFailure(clock, now.getTime());
      this.clocks.set(mod.id, failed);
      this.writeSourceStatus(mod.id, {
        ...(readStatus(this.deps.root)?.sources[mod.id] ?? emptyStatusSource()),
        last_run_at: formatEtIso(now),
        next_run_at: failed.nextRunAt ? formatEtIso(new Date(failed.nextRunAt)) : null,
        last_error: message,
      }, forbidden);
      this.deps.log(`scan ${mod.id} error`);
    } finally {
      this.running.delete(mod.id);
      this.deps.onUpdated?.();
    }
  }

  private sync(config: ScanConfig): ScanModule[] {
    const modules = (this.deps.modules ?? createModules)(config);
    const live = new Set(modules.map((mod) => mod.id));
    for (const id of [...this.clocks.keys()]) {
      if (!live.has(id)) this.clocks.delete(id);
    }
    for (const mod of modules) {
      const state = readState(this.deps.root, mod.id);
      const existing = this.clocks.get(mod.id);
      const fromDisk = parseIso(readStatus(this.deps.root)?.sources[mod.id]?.next_run_at ?? null);
      if (!existing) {
        this.clocks.set(mod.id, {
          id: mod.id,
          enabled: moduleEnabled(mod, config),
          schedule: mod.schedule(config),
          nextRunAt: fromDisk,
          failStreak: state.failStreak,
        });
      } else {
        existing.enabled = moduleEnabled(mod, config);
        existing.schedule = mod.schedule(config);
      }
    }
    return modules;
  }

  private persistClocks(config: ScanConfig): void {
    const secrets = secretStrings(this.deps.readSecrets());
    for (const mod of (this.deps.modules ?? createModules)(config)) {
      const clock = this.clocks.get(mod.id);
      if (!clock) continue;
      const current = readStatus(this.deps.root)?.sources[mod.id] ?? emptyStatusSource();
      this.writeSourceStatus(mod.id, { ...current, next_run_at: clock.nextRunAt ? formatEtIso(new Date(clock.nextRunAt)) : null }, secrets);
    }
  }

  private writeSourceStatus(id: string, source: StatusSource, secrets: string[]): void {
    const current = readStatus(this.deps.root) ?? { updated_at: formatEtIso(this.deps.now()), engine_version: packageJson.version, sources: {} };
    const status: StatusFile = {
      updated_at: formatEtIso(this.deps.now()),
      engine_version: packageJson.version,
      sources: { ...current.sources, [id]: source },
    };
    writeStatus(this.deps.root, status, secrets);
  }

  private sourceView(mod: ScanModule, config: ScanConfig, secrets: ScanSecrets, status: StatusFile | null): ScanSourceView {
    const row = status?.sources[mod.id];
    const latest = readLatest(this.deps.root, mod.id);
    const state = readState(this.deps.root, mod.id);
    const enabled = moduleEnabled(mod, config);
    const watch = mod.kind === "http" ? config.watches.find((item) => item.id === mod.id.slice("http:".length)) : undefined;
    return {
      id: mod.id,
      name: watch?.name || mod.name,
      kind: mod.kind,
      enabled,
      everyMinutes: mod.kind === "etsy" ? config.etsy.everyMinutes : mod.kind === "ebay" ? config.ebay.everyMinutes : mod.kind === "http" ? watch?.everyMinutes ?? 30 : null,
      thursday: config.publix.thursday,
      saturday: config.publix.saturday,
      saturdayRecheck: config.publix.saturdayRecheck,
      postalCodes: mod.kind === "publix" ? config.publix.postalCodes : [],
      favorites: mod.kind === "publix" ? config.publix.favorites : [],
      shops: mod.kind === "etsy" ? config.etsy.shops : [],
      phase: phaseFor(mod, config, secrets, row?.last_error ?? null, row?.last_ok_at ?? null),
      lastRunAt: row?.last_run_at ?? null,
      lastOkAt: row?.last_ok_at ?? null,
      nextRunAt: row?.next_run_at ?? null,
      lastError: row?.last_error ?? null,
      apiCallsToday: row?.api_calls_today ?? 0,
      tokenExpiresAt: row?.token_expires_at ?? null,
      counts: latest?.counts ?? { items: 0, new: 0, important: 0 },
      items: latest?.items ?? [],
      events: readEvents(this.deps.root, mod.id).slice().reverse(),
      wakeBot: wakeBotName(mod, config),
      wakeSaved: Boolean(secrets.wakes[mod.id]?.url),
      notice: state.notice,
      summary: latest?.summary ?? "",
      url: watch?.url ?? "",
      jsonPath: watch?.jsonPath ?? "",
      keyword: watch?.keyword ?? "",
    };
  }
}

function phaseFor(mod: ScanModule, config: ScanConfig, secrets: ScanSecrets, lastError: string | null, lastOk: string | null): ScanSourceView["phase"] {
  if (!moduleEnabled(mod, config)) return "disabled";
  if (mod.kind === "ebay") return ebayConfigured(secrets) ? "stub" : "not_configured";
  if (mod.kind === "etsy" && (!etsyConfigured(secrets) || !config.etsy.shops.some((shop) => shop.enabled && shop.shopId.trim()))) return "not_configured";
  if (mod.kind === "http") {
    const watch = config.watches.find((item) => item.id === mod.id.slice("http:".length));
    if (!watch?.url.trim()) return "not_configured";
  }
  if (lastError) return "error";
  if (lastOk) return "ok";
  return "idle";
}

function httpName(config: ScanConfig, id: string): string {
  return config.watches.find((watch) => `http:${watch.id}` === id)?.name || "Web watch";
}

function mergeShops(current: ScanConfig["etsy"]["shops"], imported: { shopId: string; shopName: string }[]): ScanConfig["etsy"]["shops"] {
  const shops = current.map((shop) => ({ ...shop }));
  for (const shop of imported) {
    const byId = shop.shopId ? shops.find((row) => row.shopId === shop.shopId) : undefined;
    const byName = shop.shopName ? shops.find((row) => row.name.toLowerCase() === shop.shopName.toLowerCase()) : undefined;
    const row = byId || byName;
    if (row) {
      if (shop.shopId) row.shopId = shop.shopId;
      if (shop.shopName) row.name = shop.shopName;
      row.enabled = true;
    } else if (shop.shopId || shop.shopName) {
      shops.push({ name: shop.shopName || "Etsy shop", shopId: shop.shopId, enabled: true });
    }
  }
  return shops;
}

