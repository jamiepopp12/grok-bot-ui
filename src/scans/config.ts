import { z } from "zod";
import type { ScanConfig } from "../core/scan-types";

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
  url: z.string().default(""),
  jsonPath: z.string().default(""),
  keyword: z.string().default(""),
  everyMinutes: z.number().int().min(1).max(1440).default(30),
  enabled: z.boolean().default(true),
  wakeBot: z.string().default(""),
});

const configSchema = z.object({
  summaries: z.boolean().default(false),
  etsy: z
    .object({
      enabled: z.boolean().default(true),
      everyMinutes: z.number().int().min(1).max(1440).default(10),
      wakeBot: z.string().default(""),
      shops: z.array(shopSchema).default(DEFAULT_SHOPS),
    })
    .default({ enabled: true, everyMinutes: 10, wakeBot: "", shops: DEFAULT_SHOPS }),
  publix: z
    .object({
      enabled: z.boolean().default(true),
      thursday: z.string().default("08:00"),
      saturday: z.string().default("08:00"),
      saturdayRecheck: z.boolean().default(true),
      postalCodes: z.array(z.string()).default(["34747", "33896"]),
      favorites: z.array(z.string()).default(DEFAULT_FAVORITES),
      wakeBot: z.string().default(""),
    })
    .default({
      enabled: true,
      thursday: "08:00",
      saturday: "08:00",
      saturdayRecheck: true,
      postalCodes: ["34747", "33896"],
      favorites: DEFAULT_FAVORITES,
      wakeBot: "",
    }),
  ebay: z
    .object({
      enabled: z.boolean().default(false),
      everyMinutes: z.number().int().min(1).max(1440).default(15),
      wakeBot: z.string().default(""),
    })
    .default({ enabled: false, everyMinutes: 15, wakeBot: "" }),
  watches: z.array(watchSchema).default([]),
});

export function defaultScanConfig(): ScanConfig {
  return configSchema.parse({});
}

export function parseScanConfig(raw: unknown): ScanConfig {
  const parsed = configSchema.safeParse(raw ?? {});
  if (!parsed.success) return defaultScanConfig();
  const config = parsed.data;
  config.etsy.shops = (config.etsy.shops.length ? config.etsy.shops : DEFAULT_SHOPS).map((shop) => ({ ...shop }));
  config.publix.postalCodes = [...(config.publix.postalCodes.length ? config.publix.postalCodes : ["34747", "33896"])];
  config.publix.favorites = [...(config.publix.favorites.length ? config.publix.favorites : DEFAULT_FAVORITES)];
  config.watches = config.watches.map((watch) => ({ ...watch }));
  return config;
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
