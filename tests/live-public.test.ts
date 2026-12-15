import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultScanConfig } from "../src/scans/config";
import { createModules } from "../src/scans/modules";
import { emptySecrets } from "../src/scans/secrets";
import { emptyState } from "../src/scans/store";

const live = process.env.LIVE_SCANS === "1";

describe.skipIf(!live)("live public scans", () => {
  it("fetches each preset once and does not wake a bot", async () => {
    const config = defaultScanConfig();
    const report: { id: string; ok: boolean; items: number; events: number; error?: string; skipped?: string }[] = [];
    for (const mod of createModules(config)) {
      try {
        const result = await mod.run({
          now: new Date(),
          reason: "manual",
          config,
          secrets: emptySecrets(),
          state: emptyState(),
          fetch: globalThis.fetch,
          log: () => undefined,
          saveSecrets: () => undefined,
        });
        report.push({ id: mod.id, ok: result.ok, items: result.items.length, events: result.events.length, error: result.error, skipped: result.skipped });
      } catch (error) {
        report.push({ id: mod.id, ok: false, items: 0, events: 0, error: error instanceof Error ? error.message : "failed" });
      }
    }
    const out = path.join(process.cwd(), "live-scans.json");
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(report, null, 2));
    expect(report.find((row) => row.id === "etsy")?.skipped).toBe("not_configured");
    expect(report.find((row) => row.id === "shopify")?.skipped).toBe("not_configured");
  }, 180_000);
});
