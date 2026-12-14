import type { ScanConfig } from "../core/scan-types";
import { createEbayModule } from "./ebay/module";
import { createEtsyModule } from "./etsy/module";
import { createHttpModule } from "./http/module";
import type { ScanModule } from "./module";
import { createPublixModule } from "./publix/module";

export function createModules(config: ScanConfig): ScanModule[] {
  return [createEtsyModule(), createPublixModule(), createEbayModule(), ...config.watches.map((watch) => createHttpModule(watch.id))];
}

export function moduleEnabled(mod: ScanModule, config: ScanConfig): boolean {
  if (mod.kind === "etsy") return config.etsy.enabled;
  if (mod.kind === "publix") return config.publix.enabled;
  if (mod.kind === "ebay") return config.ebay.enabled;
  const id = mod.id.slice("http:".length);
  return config.watches.find((watch) => watch.id === id)?.enabled ?? false;
}

export function wakeBotName(mod: ScanModule, config: ScanConfig): string {
  if (mod.kind === "etsy") return config.etsy.wakeBot;
  if (mod.kind === "publix") return config.publix.wakeBot;
  if (mod.kind === "ebay") return config.ebay.wakeBot;
  const id = mod.id.slice("http:".length);
  return config.watches.find((watch) => watch.id === id)?.wakeBot ?? "";
}
