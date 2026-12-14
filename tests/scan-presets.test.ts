import { describe, expect, it } from "vitest";
import { defaultScanConfig } from "../src/scans/config";
import { matchesKeyword } from "../src/scans/presets";
import { createCanvasModule } from "../src/scans/stubs";
import { emptySecrets } from "../src/scans/secrets";
import { xaiCost, underCap } from "../src/scans/xai-cost";
import { xaiChat } from "../src/scans/summary";

describe("scan presets", () => {
  const config = defaultScanConfig();

  it("presets Etsy shop ids and the Publix bot, and keeps signed-in work off the scheduler", () => {
    expect(config.etsy.shops.find((shop) => shop.name === "Popp Custom Creations")?.shopId).toBe("60740248");
    expect(config.etsy.shops.find((shop) => shop.name === "Jesus Quest")?.shopId).toBe("69067489");
    expect(config.etsy.wakeBot).toBe("Betsy");
    expect(config.publix.wakeBot).toBe("BOGO");
    expect(config.etsy.shopWakes[0]).toEqual({ bot: "Popp Custom Creations", shop: "Popp Custom Creations" });
    expect(config.watches.find((row) => row.id === "hibbert")?.cron).toBe("0 7 * * *");
    expect(config.watches.find((row) => row.id === "brockman-rain")?.cron).toBe("0,30 7-21 * * *");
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
