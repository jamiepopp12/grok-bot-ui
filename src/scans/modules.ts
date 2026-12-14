import type { ScanConfig } from "../core/scan-types";
import { createEbayModule } from "./ebay/module";
import { createEtsyModule } from "./etsy/module";
import { createHealthModule } from "./health/module";
import { createHttpModule } from "./http/module";
import type { ScanModule } from "./module";
import { createPublixModule } from "./publix/module";
import { createRatesModule } from "./rates/module";
import { createCanvasModule, createImapModule, createShopifyModule } from "./stubs";
import { createNwsModule, createRainModule, createSevereModule } from "./weather/module";

const SPECIAL: Record<string, () => ScanModule> = {
  hibbert: createHealthModule,
  "brockman-nws": createNwsModule,
  "brockman-severe": createSevereModule,
  "brockman-rain": createRainModule,
  "burns-brief": () => createRatesModule("burns-brief"),
  "burns-alert": () => createRatesModule("burns-alert"),
  "canvas-skinner": () => createCanvasModule("canvas-skinner", "Seymour Skinner"),
  "canvas-edna": () => createCanvasModule("canvas-edna", "Edna Krabappel"),
  "imap-school": () => createImapModule("imap-school", "School mail"),
  "imap-speech": () => createImapModule("imap-speech", "Speech therapy mail"),
  shopify: createShopifyModule,
};

export function createModules(config: ScanConfig): ScanModule[] {
  return [
    createEtsyModule(),
    createPublixModule(),
    createEbayModule(),
    ...config.watches.map((watch) => (SPECIAL[watch.id] ? SPECIAL[watch.id]() : createHttpModule(watch.id))),
  ];
}

export function moduleEnabled(mod: ScanModule, config: ScanConfig): boolean {
  if (mod.kind === "etsy") return config.etsy.enabled;
  if (mod.kind === "publix") return config.publix.enabled;
  if (mod.kind === "ebay") return config.ebay.enabled;
  const watch = watchOf(mod.id, config);
  return watch?.enabled ?? false;
}

export function watchOf(id: string, config: ScanConfig) {
  const watchId = id.startsWith("http:") ? id.slice("http:".length) : id;
  return config.watches.find((watch) => watch.id === watchId);
}

export function wakeBotName(mod: ScanModule, config: ScanConfig): string {
  if (mod.kind === "etsy") return config.etsy.wakeBot;
  if (mod.kind === "publix") return config.publix.wakeBot;
  if (mod.kind === "ebay") return config.ebay.wakeBot;
  return watchOf(mod.id, config)?.wakeBot ?? "";
}
