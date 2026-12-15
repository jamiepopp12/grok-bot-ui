import { describe, expect, it } from "vitest";
import { conditionalGet, pullCached } from "../src/scans/conditional";
import { createHttpModule } from "../src/scans/http/module";
import { defaultScanConfig } from "../src/scans/config";
import { emptySecrets } from "../src/scans/secrets";
import { emptyState } from "../src/scans/store";

describe("conditional fetches", () => {
  it("sends ETag and Last-Modified validators and treats 304 as unchanged", async () => {
    const seen: HeadersInit[] = [];
    const result = await conditionalGet({
      url: "https://example.test/feed",
      headers: { "user-agent": "PoppBot/2.5.0" },
      cache: { etag: '"abc"', lastModified: "Mon, 01 Dec 2026 00:00:00 GMT" },
      now: Date.parse("2026-12-14T12:00:00Z"),
      fetchImpl: async (_url, init) => {
        seen.push(init?.headers ?? {});
        return new Response(null, { status: 304, headers: { etag: '"abc"' } });
      },
    });
    const headers = new Headers(seen[0]);
    expect(headers.get("if-none-match")).toBe('"abc"');
    expect(headers.get("if-modified-since")).toBe("Mon, 01 Dec 2026 00:00:00 GMT");
    expect(headers.get("user-agent")).toBe("PoppBot/2.5.0");
    expect(result.notModified).toBe(true);
    expect(result.calls).toBe(1);
    expect(result.text).toBe("");
  });

  it("skips the network until Expires", async () => {
    let calls = 0;
    const bag = { met: { expiresAt: Date.parse("2026-12-14T13:00:00Z"), body: '{"ok":true}', lastModified: "Mon, 01 Dec 2026 00:00:00 GMT" } };
    const result = await pullCached({
      fetchImpl: async () => {
        calls += 1;
        return new Response("no");
      },
      now: Date.parse("2026-12-14T12:30:00Z"),
      bag,
      key: "met",
      url: "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=28.2&lon=-81.63",
      headers: { "user-agent": "PoppBot/2.5.0" },
      keepBody: true,
    });
    expect(calls).toBe(0);
    expect(result.notModified).toBe(true);
    expect(result.json).toEqual({ ok: true });
  });

  it("does not emit feed items when the RSS server returns 304", async () => {
    const config = defaultScanConfig();
    const watch = config.watches.find((row) => row.id === "reaper-deadline");
    expect(watch).toBeTruthy();
    const mod = createHttpModule("reaper-deadline");
    const result = await mod.run({
      now: new Date("2026-12-14T12:00:00Z"),
      reason: "schedule",
      config,
      secrets: emptySecrets(),
      state: { ...emptyState(), cursor: { ready: true, httpCache: { feed: { etag: '"feed"' } } }, seenIds: ["http:reaper-deadline:feed:old"] },
      fetch: async () => new Response(null, { status: 304, headers: { etag: '"feed"' } }),
      log: () => undefined,
      saveSecrets: () => undefined,
    });
    expect(result.events).toEqual([]);
    expect(result.apiCalls).toBe(1);
  });
});
