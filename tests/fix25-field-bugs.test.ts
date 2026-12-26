/**
 * fix25 field-bug regression tests.
 *
 * Pins the three root causes:
 *  1. Wake "sidebar-miss": stale cached Grok windows in windows/uia-host.ps1.
 *  2. Renderer video flicker: LivingActor clip fade snapping to opacity 0, and the
 *     stage-life video not being preloaded / gated on readiness.
 *  3. Cat crossing + double-buffered cat video in RoomProps.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { RoomProps, stepCatBehavior } from "../src/renderer/components/RoomProps";
import type { CatState } from "../src/renderer/components/RoomProps";
import { LivingActor } from "../src/renderer/components/LivingActor";

/* ------------------------------------------------------------------ helpers */

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (rel: string): string => readFileSync(`${ROOT}${rel}`, "utf8");

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Return the balanced `{ ... }` block (inclusive) that starts at openIdx. */
function matchBlock(src: string, openIdx: number): string {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(openIdx, i + 1);
    }
  }
  return src.slice(openIdx);
}

/** Body of a PowerShell function (balanced braces), or "" when the function is missing. */
function psFunctionBody(src: string, name: string): string {
  const m = new RegExp(`function\\s+${escapeRe(name)}\\b`, "i").exec(src);
  if (!m) return "";
  const open = src.indexOf("{", m.index + m[0].length);
  if (open < 0) return "";
  return matchBlock(src, open);
}

/** Body of a CSS @keyframes block, or "" when missing. */
function keyframesBlock(src: string, name: string): string {
  const m = new RegExp(`@keyframes\\s+${escapeRe(name)}\\s*\\{`).exec(src);
  if (!m) return "";
  return matchBlock(src, m.index + m[0].length - 1);
}

/* ============================================================================
 * 1. Wake sidebar-miss (windows/uia-host.ps1)
 * ========================================================================== */

describe("fix25 wake sidebar-miss: uia-host.ps1 window cache", () => {
  const src = read("windows/uia-host.ps1");

  it("defines Clear-GrokWindowCache that resets every cache variable", () => {
    const body = psFunctionBody(src, "Clear-GrokWindowCache");
    expect(body, "Clear-GrokWindowCache must exist").not.toBe("");
    expect(body).toMatch(/\$script:GrokWinElements\s*=/);
    expect(body).toMatch(/\$script:GrokWinHwnds\s*=/);
    expect(body).toMatch(/\$script:GrokWinPids\s*=/);
    expect(body).toMatch(/\$script:GrokWinCachedAt\s*=/);
  });

  it("Get-CachedGrokWindows enforces the TTL and keeps HwndsFor", () => {
    const body = psFunctionBody(src, "Get-CachedGrokWindows");
    expect(body, "Get-CachedGrokWindows must exist").not.toBe("");
    expect(body).toContain("$script:GrokWinCacheTtlSec");
    expect(body).toContain("$script:GrokWinCachedAt");
    expect(src).toMatch(/\$script:GrokWinCacheTtlSec\s*=/);
    expect(src).toContain("HwndsFor");
  });

  it("Get-Snapshot falls back on empty cached snapshots and retries once on fresh windows", () => {
    expect(psFunctionBody(src, "Get-SnapshotElements"), "Get-SnapshotElements must exist").not.toBe("");
    expect(psFunctionBody(src, "Test-SnapshotEmpty"), "Test-SnapshotEmpty must exist").not.toBe("");

    const body = psFunctionBody(src, "Get-Snapshot");
    expect(body, "Get-Snapshot must exist").not.toBe("");
    expect(body).toContain("Get-SnapshotElements");
    expect(body).toContain("Test-SnapshotEmpty");
    expect(body).toContain("Get-WindowElements");
    expect(body).toContain("Clear-GrokWindowCache");
    expect(body).toMatch(/\$treeReady/);
  });

  it("Find-ButtonByName clears the cache and retries once after a cached miss", () => {
    const body = psFunctionBody(src, "Find-ButtonByName");
    expect(body, "Find-ButtonByName must exist").not.toBe("");
    expect(body).toContain("$script:GrokWinCacheHit");
    expect(body).toContain("Clear-GrokWindowCache");
  });

  it("Invoke-Sidebar clears the cache, waits for the web tree, and retries in a bounded loop", () => {
    const body = psFunctionBody(src, "Invoke-Sidebar");
    expect(body, "Invoke-Sidebar must exist").not.toBe("");
    expect(body).toContain("Clear-GrokWindowCache");
    expect(body).toContain("Wait-GrokWebTree");
    expect(body).toContain("sidebar-miss");
    // A loop exists...
    expect(body).toMatch(/\b(for|while|foreach|do)\b/i);
    // ...and it is bounded by a numeric / variable limit.
    expect(body).toMatch(/AddMilliseconds\(\d+\)/);
    expect(body).toMatch(/-(ge|lt|le)\s+\$deadline/i);
    // The miss result is returned only after the retry machinery.
    expect(body.indexOf("sidebar-miss")).toBeGreaterThan(body.indexOf("Wait-GrokWebTree"));
  });

  it("keeps uia-host.ps1 free of FindAllBuildCache", () => {
    expect(src).not.toContain("FindAllBuildCache");
  });

  it("keeps session-volume.ps1 free of `bool found = false;`", () => {
    const vol = read("windows/session-volume.ps1");
    expect(vol).not.toContain("bool found = false;");
  });
});

/* ============================================================================
 * 2. Renderer video flicker (LivingActor.tsx)
 * ========================================================================== */

describe("fix25 renderer video flicker: LivingActor", () => {
  const src = read("src/renderer/components/LivingActor.tsx");

  it("livingClipFadeA / livingClipFadeB never animate from opacity 0", () => {
    for (const name of ["livingClipFadeA", "livingClipFadeB"]) {
      const block = keyframesBlock(src, name);
      expect(block, `${name} keyframes must exist`).not.toBe("");
      expect(block).not.toMatch(/from\s*\{\s*opacity:\s*0\s*;?\s*\}/);
      // No keyframe dips below full opacity at all (no blank snap on clip change).
      expect(block).not.toMatch(/opacity:\s*0(\.\d+)?\s*;/);
      expect(block).toMatch(/opacity:\s*1\s*;/);
    }
  });

  it("rendered LIVING_ACTOR_CSS does not contain the blank-snap keyframes", () => {
    const html = renderToStaticMarkup(
      createElement(
        LivingActor,
        {
          active: true,
          sleeping: false,
          talking: false,
          listening: false,
          speechLevel: 0,
          clipKey: "normal",
        },
        createElement("div", null, "child"),
      ),
    );
    expect(html).toContain("@keyframes livingClipFadeA");
    expect(html).toContain("@keyframes livingClipFadeB");
    expect(html).not.toMatch(/from\s*\{\s*opacity:\s*0\s*;?\s*\}/);
  });

  it("stage-life video preloads and never uses preload=none", () => {
    expect(src).not.toContain('preload="none"');
    const m = /<video[\s\S]*?className="living-stage-clip"[\s\S]*?\/>/.exec(src);
    expect(m, "living-stage-clip <video> must exist").not.toBeNull();
    const tag = m![0];
    expect(tag).toContain('preload="auto"');
    expect(tag).not.toContain('preload="none"');
  });

  it("gates stage video and body opacity on stageVideoReady", () => {
    const m = /<video[\s\S]*?className="living-stage-clip"[\s\S]*?\/>/.exec(src);
    expect(m).not.toBeNull();
    const tag = m![0];
    expect(tag).toMatch(/onLoadedData=\{/);
    expect(tag).toMatch(/onCanPlay=\{/);
    expect(tag).toMatch(/onPlaying=\{/);
    expect(tag).toMatch(/opacity:\s*stageVideoReady\s*\?\s*drinkMix\s*:\s*0/);
    expect(src).toMatch(/const\s+bodyOpacity\s*=\s*stageUrl\s*&&\s*stageVideoReady/);
    expect(src).toMatch(/const\s+stageVideoReady\s*=\s*stageUrl\s*!==\s*undefined\s*&&\s*readyStageUrl\s*===\s*stageUrl/);
  });
});

/* ============================================================================
 * 3. Cat video double buffer & movement (RoomProps.tsx)
 * ========================================================================== */

describe("fix25 cat video double buffer (RoomProps)", () => {
  const baseProps = {
    visible: true,
    actorX: 0.5,
    actorY: 0.75,
    sleeping: false,
  };

  const videoTags = (html: string): string[] => html.match(/<video\b[^>]*>/g) ?? [];

  it("SSR renders two persistent room-cat-video slots A and B", () => {
    const html = renderToStaticMarkup(createElement(RoomProps, baseProps));
    const tags = videoTags(html).filter((t) => t.includes("room-cat-video"));
    expect(tags).toHaveLength(2);
    expect(tags.filter((t) => t.includes('data-slot="A"'))).toHaveLength(1);
    expect(tags.filter((t) => t.includes('data-slot="B"'))).toHaveLength(1);
    for (const t of tags) expect(t).not.toContain('preload="none"');
    expect(html).not.toContain('preload="none"');
  });

  it("still exposes data-props-paused / data-cat-clip / data-cat-mode", () => {
    const html = renderToStaticMarkup(createElement(RoomProps, baseProps));
    expect(html).toContain('data-props-paused="false"');
    expect(html).toMatch(/data-cat-clip="[a-z]+"/);
    expect(html).toMatch(/data-cat-mode="[a-z]+"/);
  });

  it("paused props keep both slots, a non-none preload, and report paused", () => {
    const html = renderToStaticMarkup(createElement(RoomProps, { ...baseProps, inCall: true }));
    expect(html).toContain('data-props-paused="true"');
    const tags = videoTags(html).filter((t) => t.includes("room-cat-video"));
    expect(tags).toHaveLength(2);
    for (const t of tags) expect(t).not.toContain('preload="none"');
  });

  it("sleeping cat uses the sleep clip with both slots still present", () => {
    const html = renderToStaticMarkup(createElement(RoomProps, { ...baseProps, sleeping: true }));
    expect(html).toContain('data-cat-clip="sleep"');
    expect(videoTags(html).filter((t) => t.includes("room-cat-video"))).toHaveLength(2);
  });

  it("source: .room-cat video elements are not keyed by clipId", () => {
    const src = read("src/renderer/components/RoomProps.tsx");
    expect(src).not.toContain("key={clipId}");
    const start = src.indexOf('className="room-cat"');
    expect(start).toBeGreaterThan(-1);
    const end = src.indexOf("{/* cat Zzz", start);
    const segment = src.slice(start, end > start ? end : undefined);
    expect(segment).not.toMatch(/key=\{/);
    expect(segment).toContain('data-slot="A"');
    expect(segment).toContain('data-slot="B"');
    expect(src).not.toContain('preload="none"');
  });
});

describe("fix25 cat crossing past Popp Bot (stepCatBehavior)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const DT = 1 / 30;
  const MAX_MOVE = 0.34 * DT + 1e-6;
  const ACTOR_X = 0.5;
  const ACTOR_Y = 0.75;
  const X_MIN = 0.12 - 1e-9;
  const X_MAX = 0.88 + 1e-9;
  const Y_MIN = 0.64 - 1e-9;
  const Y_MAX = 0.88 + 1e-9;

  interface Run {
    final: CatState;
    maxX: number;
    sawChase: boolean;
  }

  function simulate(
    start: CatState,
    seconds: number,
    ball?: { x: number; y: number } | null,
  ): Run {
    let cat = start;
    let maxX = cat.x;
    let sawChase = false;
    const frames = Math.round(seconds / DT);
    for (let i = 0; i < frames; i++) {
      const now = Math.round(i * DT * 1000);
      const next = stepCatBehavior(cat, ACTOR_X, ACTOR_Y, now, DT, false, ball ?? null);
      const moved = Math.hypot(next.x - cat.x, next.y - cat.y);
      expect(moved, `frame ${i} displacement`).toBeLessThanOrEqual(MAX_MOVE);
      expect(next.x).toBeGreaterThanOrEqual(X_MIN);
      expect(next.x).toBeLessThanOrEqual(X_MAX);
      expect(next.y).toBeGreaterThanOrEqual(Y_MIN);
      expect(next.y).toBeLessThanOrEqual(Y_MAX);
      if (next.mode === "chase") sawChase = true;
      maxX = Math.max(maxX, next.x);
      cat = next;
    }
    return { final: cat, maxX, sawChase };
  }

  it("a wandering cat on the left crosses to the right of Popp Bot instead of sticking at x=0.315", () => {
    // Deterministic: if a new mode is ever picked, Math.random() = 0.5 selects "sit".
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const start: CatState = {
      x: 0.24, y: 0.81, facing: 1, mode: "wander",
      targetX: 0.82, targetY: 0.81, modeUntil: 100_000,
    };
    const { final, maxX } = simulate(start, 6);
    expect(maxX).toBeGreaterThan(0.5); // walked past the actor's x
    expect(maxX).not.toBeCloseTo(0.315, 2); // not pinned at actorX - gap
    expect(final.x).toBeGreaterThan(0.68);
  });

  it("a cat chasing a ball on the far side crosses past Popp Bot and reaches it", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const start: CatState = {
      x: 0.24, y: 0.81, facing: 1, mode: "sit",
      targetX: 0.24, targetY: 0.81, modeUntil: 0,
    };
    const { final, maxX, sawChase } = simulate(start, 6, { x: 0.8, y: 0.81 });
    expect(sawChase).toBe(true);
    expect(maxX).toBeGreaterThan(ACTOR_X);
    expect(final.x).toBeGreaterThan(0.68);
  });
});
