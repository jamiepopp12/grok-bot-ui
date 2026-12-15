import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ScanConfig } from "../src/core/scan-types";
import { defaultScanConfig } from "../src/scans/config";
import { ScanEngine } from "../src/scans/engine";
import { createEtsyModule } from "../src/scans/etsy/module";
import type { ScanModule } from "../src/scans/module";
import { emptySecrets, type ScanSecrets } from "../src/scans/secrets";
import { afterFailure } from "../src/scans/schedule";
import { digest, parseFeed, readJsonPath } from "../src/scans/http/parse";

const ACCESS = "access-token-secret-value";
const REFRESH = "refresh-token-secret-value";
const ROTATED = "rotated-access-secret-value";
const ROTATED_REFRESH = "rotated-refresh-secret-value";
const KEYSTRING = "keystring-secret-value";
const SHARED = "shared-secret-value";
const BEARER = "bearer-secret-value";
const HOOK = "https://hooks.example.test/wake?token=abc";

function readTree(root: string): string {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, name.name);
      if (name.isDirectory()) walk(full);
      else files.push(readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return files.join("\n");
}

function load(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`fixtures/etsy/${name}`, import.meta.url), "utf8"));
}

describe("scan engine", () => {
  it("writes the offload files, wakes once, and leaves secrets out", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "popp-scans-"));
    const now = new Date("2026-12-14T17:00:00.000Z");
    let config: ScanConfig = {
      ...defaultScanConfig(),
      etsy: { ...defaultScanConfig().etsy, shops: [{ name: "Popp Custom Creations", shopId: "111", enabled: true }] },
    };
    let secrets: ScanSecrets = {
      ...emptySecrets(),
      etsy: { keystring: KEYSTRING, sharedSecret: SHARED, accessToken: ACCESS, refreshToken: REFRESH, expiresAt: null },
      wakes: { etsy: { url: HOOK, bearer: BEARER } },
    };
    const posts: { url: string; body: string; auth: string }[] = [];
    const fetches: string[] = [];
    const engine = new ScanEngine({
      root,
      now: () => now,
      readConfig: () => config,
      writeConfig: (next) => {
        config = next;
      },
      readSecrets: () => secrets,
      writeSecrets: (next) => {
        secrets = next;
      },
      fetchImpl: async (url, init) => {
        const target = String(url);
        fetches.push(target);
        if (target.includes("/oauth/token")) {
          return new Response(JSON.stringify({ access_token: ROTATED, refresh_token: ROTATED_REFRESH, expires_in: 3600 }), { status: 200 });
        }
        if (target.includes("/receipts")) return new Response(JSON.stringify(load("receipts.json")), { status: 200 });
        if (target.includes("/reviews")) return new Response(JSON.stringify(load("reviews.json")), { status: 200 });
        if (target.includes("state=inactive")) return new Response(JSON.stringify((load("listings.json") as { inactive: unknown }).inactive), { status: 200 });
        if (target.includes("state=sold_out")) return new Response(JSON.stringify((load("listings.json") as { sold_out: unknown }).sold_out), { status: 200 });
        if (target === HOOK) {
          const headers = new Headers(init?.headers);
          posts.push({ url: target, body: String(init?.body ?? ""), auth: headers.get("authorization") ?? "" });
          return new Response(null, { status: 204 });
        }
        return new Response("missing", { status: 404 });
      },
      notify: () => undefined,
      log: () => undefined,
      xaiKey: async () => null,
      modules: () => [createEtsyModule()],
    });
    await engine.start();
    const text = readTree(root);
    for (const secret of [ACCESS, REFRESH, ROTATED, ROTATED_REFRESH, KEYSTRING, SHARED, BEARER, HOOK, "token=abc"]) {
      expect(text).not.toContain(secret);
    }
    expect(fetches.some((url) => url.includes("/shops/111/receipts") && url.includes("was_shipped=false"))).toBe(true);
    expect(fetches.some((url) => url.includes("state=inactive"))).toBe(true);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.auth).toBe(`Bearer ${BEARER}`);
    const body = JSON.parse(posts[0]?.body ?? "{}") as { events: { type: string; important: boolean }[] };
    expect(body.events.map((event) => event.type).sort()).toEqual(["combine_ship", "order", "review"]);
    expect(secrets.etsy.accessToken).toBe(ROTATED);
    const status = JSON.parse(readFileSync(path.join(root, "status.json"), "utf8")) as { sources: { etsy: { token_expires_at: string; api_calls_today: number } } };
    expect(status.sources.etsy.token_expires_at).toMatch(/-05:00$/);
    expect(status.sources.etsy.api_calls_today).toBeGreaterThan(0);
    const latest = JSON.parse(readFileSync(path.join(root, "etsy", "latest.json"), "utf8")) as { ok: boolean; counts: { new: number; important: number }; summary?: string };
    expect(latest.ok).toBe(true);
    expect(latest.counts.new).toBeGreaterThan(0);
    expect(latest.summary).toBeUndefined();
    await engine.runNow("etsy");
    expect(posts).toHaveLength(1);
    engine.stop();
  });

  it("backs off when a scan throws", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "popp-scans-"));
    let now = new Date("2026-12-14T17:00:00.000Z").getTime();
    const failing: ScanModule = {
      id: "etsy",
      name: "Etsy",
      kind: "etsy",
      schedule: () => ({ kind: "interval", everyMs: 10 * 60_000, expressions: [] }),
      async run() {
        throw new Error(`boom ${BEARER}`);
      },
    };
    const engine = new ScanEngine({
      root,
      now: () => new Date(now),
      readConfig: () => defaultScanConfig(),
      writeConfig: () => undefined,
      readSecrets: () => ({ ...emptySecrets(), wakes: { etsy: { url: HOOK, bearer: BEARER } } }),
      writeSecrets: () => undefined,
      fetchImpl: async () => new Response("no", { status: 500 }),
      notify: () => undefined,
      log: () => undefined,
      xaiKey: async () => null,
      modules: () => [failing],
    });
    await engine.start();
    const first = JSON.parse(readFileSync(path.join(root, "status.json"), "utf8")) as { sources: { etsy: { last_error: string; next_run_at: string } } };
    expect(first.sources.etsy.last_error).not.toContain(BEARER);
    expect(Date.parse(first.sources.etsy.next_run_at) - now).toBe(60_000);
    now += 60_000;
    await engine.runNow("etsy");
    const second = JSON.parse(readFileSync(path.join(root, "status.json"), "utf8")) as { sources: { etsy: { next_run_at: string } } };
    expect(Date.parse(second.sources.etsy.next_run_at) - now).toBe(afterFailure({ id: "etsy", enabled: true, schedule: { kind: "interval", everyMs: 600_000, expressions: [] }, nextRunAt: null, failStreak: 1 }, now).nextRunAt! - now);
    engine.stop();
  });

  it("does not fetch while a call is waking, live, or transferring", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "popp-scans-"));
    const fetches: string[] = [];
    const held: ScanModule = {
      id: "etsy",
      name: "Etsy",
      kind: "etsy",
      schedule: () => ({ kind: "interval", everyMs: 60_000, expressions: [] }),
      async run(ctx) {
        await ctx.fetch("https://example.test/scan");
        return { ok: true, items: [], events: [], apiCalls: 1 };
      },
    };
    const engine = new ScanEngine({
      root,
      now: () => new Date("2026-12-14T17:00:00.000Z"),
      readConfig: () => defaultScanConfig(),
      writeConfig: () => undefined,
      readSecrets: () => emptySecrets(),
      writeSecrets: () => undefined,
      fetchImpl: async (url) => {
        fetches.push(String(url));
        return new Response("{}", { status: 200 });
      },
      notify: () => undefined,
      log: () => undefined,
      xaiKey: async () => null,
      modules: () => [held],
    });
    engine.setVoicePhase("calling");
    await engine.start();
    expect(fetches).toEqual([]);
    engine.setVoicePhase("transferring");
    await engine.tick();
    expect(fetches).toEqual([]);
    engine.setVoicePhase("idle");
    await engine.tick();
    expect(fetches).toEqual(["https://example.test/scan"]);
    engine.stop();
  });
});

describe("http watch parser", () => {
  it("reads a feed, a JSON path, and a stable digest", () => {
    const entries = parseFeed(`<rss><channel><item><title>New order</title><guid>abc</guid></item><item><title>Older</title><guid>def</guid></item></channel></rss>`);
    expect(entries.map((entry) => entry.id)).toEqual(["abc", "def"]);
    expect(readJsonPath({ data: { status: "open" } }, "data.status")).toBe("open");
    expect(digest("same")).toBe(digest("same"));
    expect(digest("same")).not.toBe(digest("other"));
  });
});
