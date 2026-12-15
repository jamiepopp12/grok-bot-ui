import { describe, expect, it } from "vitest";
import { defaultScanConfig, parseScanConfig } from "../src/scans/config";
import { matchesKeyword } from "../src/scans/presets";
import { createCanvasModule } from "../src/scans/stubs";
import { emptySecrets } from "../src/scans/secrets";
import { estimateMonthlyAi, xaiCost, underCap } from "../src/scans/xai-cost";
import { xaiChat } from "../src/scans/summary";

describe("scan presets", () => {
  const config = defaultScanConfig();

  it("presets Etsy shop ids and the Publix bot, and keeps signed-in work off the scheduler", () => {
    expect(config.etsy.shops.find((shop) => shop.name === "Popp Custom Creations")?.shopId).toBe("60740248");
    expect(config.etsy.shops.find((shop) => shop.name === "Jesus Quest")?.shopId).toBe("69067489");
    expect(config.etsy.wakeBot).toBe("Betsy");
    expect(config.publix.wakeBot).toBe("BOGO");
    expect(config.etsy.shopWakes[0]).toEqual({ bot: "Popp Custom Creations", shop: "Popp Custom Creations" });
    expect(config.etsy.everyMinutes).toBe(5);
    expect(config.publix.daily).toBe("08:00");
    expect(config.watches.find((row) => row.id === "hibbert")?.cron).toBe("0 6-22 * * *");
    expect(config.watches.find((row) => row.id === "brockman-nws")?.everyMinutes).toBe(10);
    expect(config.watches.find((row) => row.id === "brockman-severe")?.everyMinutes).toBe(30);
    expect(config.watches.find((row) => row.id === "brockman-severe")?.cron).toBe("");
    expect(config.watches.find((row) => row.id === "brockman-rain")?.cron).toBe("*/15 6-21 * * *");
    expect(config.watches.find((row) => row.id === "brockman-rain")?.crons).toEqual(["0 22 * * *"]);
    expect(config.watches.find((row) => row.id === "reaper-deadline")?.everyMinutes).toBe(10);
    expect(config.watches.find((row) => row.id === "reaper-variety")?.everyMinutes).toBe(30);
    expect(config.watches.find((row) => row.id === "quimby-playbook")?.everyMinutes).toBe(15);
    expect(config.watches.find((row) => row.id === "apu-snorerx")?.everyMinutes).toBe(15);
    expect(config.watches.find((row) => row.id === "freelancer")?.everyMinutes).toBe(15);
    expect(config.watches.find((row) => row.id === "burns-brief")?.cron).toBe("0,30 8-16 * * 1-5");
    expect(config.watches.find((row) => row.id === "burns-brief")?.crons).toEqual(["0 17 * * 1-5"]);
    expect(config.watches.find((row) => row.id === "burns-alert")?.enabled).toBe(false);
    expect(config.watches.find((row) => row.id === "reaper-deadline")?.xai).toBe(true);
    expect(config.watches.find((row) => row.id === "reaper-deadline")?.xaiMode).toBe("us-famous");
    expect(config.watches.find((row) => row.id === "quimby-playbook")?.xai).toBe(true);
    expect(config.watches.find((row) => row.id === "apu-snorerx")?.xai).toBe(true);
    expect(config.watches.find((row) => row.id === "hibbert")?.xai).toBe(true);
    expect(config.xaiCapUsd).toBe(5);
    expect(config.watches.some((row) => row.url.includes("tiktok"))).toBe(false);
    expect(config.watches.find((row) => row.id === "burns-brief")?.xai).toBe(true);
  });

  it("matches feed keywords and prices grok-4.3 under the cap", () => {
    expect(matchesKeyword("Crash on I-4 near Kissimmee", "ChampionsGate, I-4, recall")).toBe(true);
    expect(matchesKeyword("Weather is nice", "ChampionsGate, I-4")).toBe(false);
    expect(xaiCost(1_000_000, 0)).toBe(1.25);
    expect(xaiCost(0, 1_000_000)).toBe(2.5);
    expect(underCap(1, 1)).toBe(false);
    expect(underCap(0.2, 1)).toBe(true);
    const estimate = estimateMonthlyAi(config);
    expect(estimate.expectedUsd).toBeGreaterThan(0);
    expect(estimate.expectedUsd).toBeLessThan(estimate.maxUsd);
  });

  it("keeps a custom schedule and replaces a schedule that is still the old default", () => {
    const custom = parseScanConfig({
      etsy: { everyMinutes: 12 },
      watches: [{ id: "hibbert", name: "Health weather", bot: "Dr. Hibbert", cron: "0 9 * * *", everyMinutes: 1440, module: "health", xaiMode: "summary", xai: true }],
    });
    expect(custom.etsy.everyMinutes).toBe(12);
    expect(custom.watches.find((row) => row.id === "hibbert")?.cron).toBe("0 9 * * *");
    const upgraded = parseScanConfig({
      etsy: { everyMinutes: 10 },
      watches: [{ id: "hibbert", name: "Health weather", bot: "Dr. Hibbert", cron: "0 7 * * *", everyMinutes: 1440, module: "health" }],
    });
    expect(upgraded.etsy.everyMinutes).toBe(5);
    expect(upgraded.watches.find((row) => row.id === "hibbert")?.cron).toBe("0 6-22 * * *");
  });

  it("does not call Canvas or spend past the cap", async () => {
    const calls: string[] = [];
    const canvas = createCanvasModule("canvas-skinner", "Seymour Skinner");
    const result = await canvas.run({
      now: new Date(),
      reason: "manual",
      config,
      secrets: emptySecrets(),
      state: { seenIds: [], wokenIds: [], pendingWakes: [], cursor: {}, failStreak: 0, apiDay: "", apiCalls: 0, notice: "" },
      fetch: async (url) => {
        calls.push(String(url));
        return new Response("no");
      },
      log: () => undefined,
      saveSecrets: () => undefined,
    });
    expect(result.skipped).toBe("not_configured");
    expect(calls).toEqual([]);
    const capped = await xaiChat({
      apiKey: "xai-test-key-value",
      system: "no",
      user: "no",
      fetchImpl: async () => {
        throw new Error("should not call");
      },
      spentUsd: 1,
      capUsd: 1,
    });
    expect(capped.skipped).toBe("cap");
  });
});
