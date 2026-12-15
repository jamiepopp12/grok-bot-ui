import { z } from "zod";
import type { ScanConfig } from "../core/scan-types";
import { builtinWatches, ETSY_SHOP_IDS } from "./presets";

export const DEFAULT_FAVORITES = [
  "coffee",
  "V8",
  "creamer",
  "Ghost",
  "Andre",
  "Capriccio",
  "Cholula",
  "Florida's Natural",
  "Ocean Spray",
  "General Mills cereals",
  "Nature Valley",
  "Pop-Tarts",
];

export const DEFAULT_SHOPS = [
  { name: "Popp Custom Creations", shopId: "", enabled: true },
  { name: "Jesus Quest", shopId: "", enabled: true },
  { name: "Popp Industries", shopId: "", enabled: false },
];

const shopSchema = z.object({
  name: z.string().default(""),
  shopId: z.string().default(""),
  enabled: z.boolean().default(true),
});

const watchSchema = z.object({
  id: z.string().min(1),
  name: z.string().default("Web watch"),
  bot: z.string().default(""),
  url: z.string().default(""),
  jsonPath: z.string().default(""),
  keyword: z.string().default(""),
  everyMinutes: z.number().int().min(1).max(1440).default(30),
  enabled: z.boolean().default(true),
  wakeBot: z.string().default(""),
  cron: z.string().default(""),
  crons: z.array(z.string()).default([]),
  xai: z.boolean().default(false),
  xaiMode: z.enum(["off", "summary", "us-famous"]).default("off"),
  module: z.enum(["http", "health", "weather", "rates", "canvas", "imap", "shopify"]).default("http"),
});

const configSchema = z.object({
  summaries: z.boolean().default(false),
  etsy: z
    .object({
      enabled: z.boolean().default(true),
      everyMinutes: z.number().int().min(1).max(1440).default(5),
      wakeBot: z.string().default("Betsy"),
      shops: z.array(shopSchema).default(DEFAULT_SHOPS),
      shopWakes: z.array(z.object({ bot: z.string(), shop: z.string() })).default([{ bot: "Popp Custom Creations", shop: "Popp Custom Creations" }]),
    })
    .default({ enabled: true, everyMinutes: 5, wakeBot: "Betsy", shops: DEFAULT_SHOPS, shopWakes: [{ bot: "Popp Custom Creations", shop: "Popp Custom Creations" }] }),
  publix: z
    .object({
      enabled: z.boolean().default(true),
      daily: z.string().default("08:00"),
      thursday: z.string().default("08:00"),
      saturday: z.string().default("08:00"),
      saturdayRecheck: z.boolean().default(true),
      postalCodes: z.array(z.string()).default(["34747", "33896"]),
      favorites: z.array(z.string()).default(DEFAULT_FAVORITES),
      wakeBot: z.string().default("BOGO"),
    })
    .default({
      enabled: true,
      daily: "08:00",
      thursday: "08:00",
      saturday: "08:00",
      saturdayRecheck: true,
      postalCodes: ["34747", "33896"],
      favorites: DEFAULT_FAVORITES,
      wakeBot: "BOGO",
    }),
  ebay: z
    .object({
      enabled: z.boolean().default(false),
      everyMinutes: z.number().int().min(1).max(1440).default(15),
      wakeBot: z.string().default("Mickey"),
    })
    .default({ enabled: false, everyMinutes: 15, wakeBot: "Mickey" }),
  watches: z.array(watchSchema).default([]),
  xaiCapUsd: z.number().min(0).max(100).default(5),
});

export function defaultScanConfig(): ScanConfig {
  return parseScanConfig({});
}

export function parseScanConfig(raw: unknown): ScanConfig {
  const parsed = configSchema.safeParse(raw ?? {});
  if (!parsed.success) return defaultScanConfig();
  const config = parsed.data;
  config.etsy.shops = (config.etsy.shops.length ? config.etsy.shops : DEFAULT_SHOPS).map((shop) => ({ ...shop }));
  config.etsy.shopWakes = (config.etsy.shopWakes.length ? config.etsy.shopWakes : [{ bot: "Popp Custom Creations", shop: "Popp Custom Creations" }]).map((row) => ({ ...row }));
  for (const shop of config.etsy.shops) {
    if (!shop.shopId.trim()) shop.shopId = ETSY_SHOP_IDS[shop.name as keyof typeof ETSY_SHOP_IDS] ?? "";
  }
  if (config.etsy.everyMinutes === 10) config.etsy.everyMinutes = 5;
  if (!config.etsy.wakeBot.trim()) config.etsy.wakeBot = "Betsy";
  if (!config.publix.wakeBot.trim()) config.publix.wakeBot = "BOGO";
  if (!config.ebay.wakeBot.trim()) config.ebay.wakeBot = "Mickey";
  config.publix.postalCodes = [...(config.publix.postalCodes.length ? config.publix.postalCodes : ["34747", "33896"])];
  config.publix.favorites = [...(config.publix.favorites.length ? config.publix.favorites : DEFAULT_FAVORITES)];
  const builtins = builtinWatches();
  const seen = new Set(config.watches.map((row) => row.id));
  config.watches = [
    ...config.watches.map((row) => refreshSchedule(row, builtins)),
    ...builtins.filter((row) => !seen.has(row.id)).map((row) => ({ ...row, crons: [...row.crons] })),
  ];
  return config;
}

/** Schedules shipped before the faster defaults. A saved row is updated only when it still matches one of these. */
const PREVIOUS_SCHEDULE: Record<string, { cron: string; crons: string[]; everyMinutes: number; enabled?: boolean }> = {
  "apu-snorerx": { cron: "0 8,20 * * *", crons: [], everyMinutes: 720 },
  hibbert: { cron: "0 7 * * *", crons: [], everyMinutes: 1440 },
  "brockman-severe": { cron: "0 8,14,20 * * *", crons: [], everyMinutes: 360 },
  "brockman-rain": { cron: "0,30 7-21 * * *", crons: [], everyMinutes: 30 },
  "reaper-deadline": { cron: "*/15 * * * *", crons: [], everyMinutes: 15 },
  "reaper-variety": { cron: "0 9,19 * * *", crons: [], everyMinutes: 600 },
  "quimby-playbook": { cron: "0 8,18 * * *", crons: [], everyMinutes: 600 },
  "wiggum-wesh": { cron: "0 8 * * *", crons: [], everyMinutes: 60 },
  "wiggum-wftv": { cron: "0 8 * * *", crons: [], everyMinutes: 60 },
  "wiggum-clickorlando": { cron: "0 8 * * *", crons: [], everyMinutes: 60 },
  "wiggum-tbt": { cron: "0 8 * * *", crons: [], everyMinutes: 60 },
  "wiggum-weekly": { cron: "0 8 * * *", crons: [], everyMinutes: 60 },
  "wiggum-cpsc": { cron: "0 8 * * *", crons: [], everyMinutes: 60 },
  "wiggum-snopes": { cron: "0 8 * * *", crons: [], everyMinutes: 60 },
  "moe-disney": { cron: "0 9 * * 4", crons: [], everyMinutes: 1440 },
  "moe-wdwnt": { cron: "0 9 * * 4", crons: [], everyMinutes: 1440 },
  "moe-itm": { cron: "0 9 * * 4", crons: [], everyMinutes: 1440 },
  "moe-attractions": { cron: "0 9 * * 4", crons: [], everyMinutes: 1440 },
  "luigi-disney": { cron: "0 9 * * 4", crons: [], everyMinutes: 1440 },
  "luigi-wdwnt": { cron: "0 9 * * 4", crons: [], everyMinutes: 1440 },
  "luigi-itm": { cron: "0 9 * * 4", crons: [], everyMinutes: 1440 },
  "luigi-attractions": { cron: "0 9 * * 4", crons: [], everyMinutes: 1440 },
  "park-disney": { cron: "0 9 * * *", crons: [], everyMinutes: 1440 },
  "park-wdwnt": { cron: "0 9 * * *", crons: [], everyMinutes: 1440 },
  "park-itm": { cron: "0 9 * * *", crons: [], everyMinutes: 1440 },
  "park-attractions": { cron: "0 9 * * *", crons: [], everyMinutes: 1440 },
  "park-celebrity": { cron: "0 9 * * *", crons: [], everyMinutes: 60 },
  "burns-brief": { cron: "0 9 * * 1-5", crons: [], everyMinutes: 1440 },
  "burns-alert": { cron: "", crons: ["35 14 * * 1-5", "20 16 * * 1-5"], everyMinutes: 120, enabled: false },
  freelancer: { cron: "0 9 * * 1-5", crons: [], everyMinutes: 60 },
};

function refreshSchedule<T extends { id: string; cron: string; crons: string[]; everyMinutes: number; enabled: boolean }>(row: T, builtins: T[]): T {
  const previous = PREVIOUS_SCHEDULE[row.id];
  const fresh = builtins.find((item) => item.id === row.id);
  const crons = [...(row.crons ?? [])];
  if (!previous || !fresh) return { ...row, crons };
  const same =
    row.cron === previous.cron &&
    row.everyMinutes === previous.everyMinutes &&
    crons.join("|") === previous.crons.join("|");
  if (!same) return { ...row, crons };
  return {
    ...row,
    cron: fresh.cron,
    crons: [...fresh.crons],
    everyMinutes: fresh.everyMinutes,
    enabled: previous.enabled === undefined ? row.enabled : fresh.enabled,
  };
}

export function stripConfigSecrets(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const blocked = /token|secret|keystring|bearer|password|api[_-]?key|authorization/i;
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (blocked.test(key)) continue;
      out[key] = walk(entry);
    }
    return out;
  };
  return walk(raw);
}
