import type { ScanContext, ScanModule, ScanRunResult } from "./module";
import { scheduleFromWatch } from "./presets";

export function canvasConfigured(token: string | undefined): boolean {
  return Boolean(token?.trim());
}

export function imapConfigured(user: string | undefined, password: string | undefined): boolean {
  return Boolean(user?.trim() && password?.trim());
}

export function createCanvasModule(id: string, bot: string): ScanModule {
  return {
    id,
    name: bot === "Edna Krabappel" ? "Canvas morning sheet" : "Canvas homework",
    kind: "canvas",
    schedule(config) {
      return scheduleFromWatch(config.watches.find((row) => row.id === id));
    },
    async run(ctx: ScanContext): Promise<ScanRunResult> {
      if (!canvasConfigured(ctx.secrets.canvas?.token)) {
        return { ok: true, skipped: "not_configured", items: [], events: [], apiCalls: 0, notice: `${bot} needs a Canvas read-only token in the secure store. Nothing is called until then.` };
      }
      return { ok: true, skipped: "stub", items: [], events: [], apiCalls: 0, notice: "The token is saved. Canvas requests stay off until that client is finished." };
    },
  };
}

export function createImapModule(id: string, name: string): ScanModule {
  return {
    id,
    name,
    kind: "imap",
    schedule(config) {
      return scheduleFromWatch(config.watches.find((row) => row.id === id));
    },
    async run(ctx: ScanContext): Promise<ScanRunResult> {
      if (!imapConfigured(ctx.secrets.imap?.user, ctx.secrets.imap?.password)) {
        return { ok: true, skipped: "not_configured", items: [], events: [], apiCalls: 0, notice: "Hotmail relay needs the mailbox and an app password in the secure store. IMAP is not connected yet." };
      }
      return { ok: true, skipped: "stub", items: [], events: [], apiCalls: 0, notice: "The mailbox secret is saved. IMAP stays off until that client is finished." };
    },
  };
}

export function createShopifyModule(): ScanModule {
  return {
    id: "shopify",
    name: "Shopify orders",
    kind: "shopify",
    schedule(config) {
      return scheduleFromWatch(config.watches.find((row) => row.id === "shopify"));
    },
    async run(): Promise<ScanRunResult> {
      return { ok: true, skipped: "not_configured", items: [], events: [], apiCalls: 0, notice: "No Shopify order routine was running. A token would be required before any Admin API call." };
    },
  };
}
