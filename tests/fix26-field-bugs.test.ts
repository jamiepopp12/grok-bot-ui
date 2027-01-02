import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PROPS_FRAME_MS, stepCatBehavior } from "../src/renderer/components/RoomProps";
import type { CatState } from "../src/renderer/components/RoomProps";
import { LivingActor } from "../src/renderer/components/LivingActor";
import { micBarHeights, smoothMicLevel } from "../src/secretary/mic-wave";
import { selfMuteCommand } from "../src/secretary/mute";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readSrc(rel: string): string {
  return readFileSync(path.join(ROOT, rel), "utf8");
}

/** Small deterministic PRNG so the "random" cat test is repeatable. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ */
/* 1. Cat mobility, 30 fps, deskLog and error resilience               */
/* ------------------------------------------------------------------ */
describe("fix26 #1: cat mobility, 30fps, deskLog, error resilience", () => {
  it("PROPS_FRAME_MS targets roughly 30 fps (<= 35 ms)", () => {
    expect(PROPS_FRAME_MS).toBeGreaterThan(0);
    expect(PROPS_FRAME_MS).toBeLessThanOrEqual(35);
  });

  it("RoomProps.tsx supports onCatLog and logs cat mode and cat video-error", () => {
    const src = readSrc("src/renderer/components/RoomProps.tsx");
    expect(src).toContain("onCatLog");
    expect(src).toContain("cat mode=");
    expect(src).toContain("cat video-error");
  });

  it("SecretaryOverlay.tsx wires onCatLog to bridge.deskLog", () => {
    const src = readSrc("src/renderer/components/SecretaryOverlay.tsx");
    expect(src).toMatch(/onCatLog=\{\(line(?::\s*string)?\)\s*=>\s*bridge\.deskLog\(line\)\}/);
  });

  it("cat picks active travel modes (wander/trot/follow) the majority of the time", () => {
    const rng = mulberry32(26);
    vi.spyOn(Math, "random").mockImplementation(rng);

    const actorX = 0.5;
    const actorY = 0.75;
    const active = new Set(["wander", "trot", "follow"]);
    const runs = 100;
    let activeCount = 0;

    for (let i = 0; i < runs; i += 1) {
      // Cat near Popp Bot (so the "too far, follow" override does not fire),
      // idle mode already expired, so pickMode runs on this step.
      const cat: CatState = {
        x: 0.24,
        y: 0.81,
        facing: 1,
        mode: "sit",
        targetX: 0.24,
        targetY: 0.81,
        modeUntil: 0,
      };
      const next = stepCatBehavior(cat, actorX, actorY, 1000, 0.016, false, null);
      if (active.has(next.mode)) activeCount += 1;
    }

    expect(activeCount / runs).toBeGreaterThan(0.55);
  });
});

/* ------------------------------------------------------------------ */
/* 2. Mic level meter                                                  */
/* ------------------------------------------------------------------ */
describe("fix26 #2: mic level meter", () => {
  it("stays flat at 3 px below the gate floor (0.08 preserved)", () => {
    const heights = micBarHeights(0.05, 1000, true);
    expect(heights.length).toBeGreaterThan(0);
    for (const h of heights) expect(h).toBe(3);
  });

  it("is flat when not talking, even at high level", () => {
    for (const h of micBarHeights(0.9, 1000, false)) expect(h).toBe(3);
  });

  it("normal speech fills more than half of the 22 px meter", () => {
    const heights = micBarHeights(0.15, 500, true);
    expect(Math.max(...heights)).toBeGreaterThanOrEqual(12);
    for (const h of heights) {
      expect(h).toBeGreaterThanOrEqual(3);
      expect(h).toBeLessThanOrEqual(22);
    }
  });

  it("smoothMicLevel attacks quickly", () => {
    expect(smoothMicLevel(0, 0.5, 16)).toBeGreaterThan(0.15);
  });

  it("smoothMicLevel releases smoothly (not instantly, not stuck)", () => {
    const released = smoothMicLevel(0.5, 0, 16);
    expect(released).toBeGreaterThan(0.2);
    expect(released).toBeLessThan(0.49);
  });

  it("SecretaryOverlay.tsx keeps the mic icons and uses smoothMicLevel", () => {
    const src = readSrc("src/renderer/components/SecretaryOverlay.tsx");
    expect(src).toContain("OpenMicIcon");
    expect(src).toContain("MutedMicIcon");
    // Untouched SVG artwork: either the known path id or at least inline SVG paths.
    expect(src.includes("a8ba4158114e") || /<svg[\s\S]*?<path/.test(src)).toBe(true);
    expect(src).toContain("smoothMicLevel");
  });
});

/* ------------------------------------------------------------------ */
/* 3. Walking clips, z-index, no see-through, wake reaction            */
/* ------------------------------------------------------------------ */
describe("fix26 #3: LivingActor walking, z-index, wake", () => {
  const src = readSrc("src/renderer/components/LivingActor.tsx");

  it("sets --life-z from depthZIndex(floorY) unconditionally, never auto", () => {
    expect(src).toMatch(/"--life-z":\s*depthZIndex\(floorY\)/);
    expect(src).not.toMatch(/"--life-z":[^,\n]*"auto"/);
  });

  it("supports walk-left and walk-right clips during wander", () => {
    expect(src).toContain("walk-left");
    expect(src).toContain("walk-right");
  });

  it("recovers from stage clip decode errors via onError on living-stage-clip", () => {
    expect(src).toContain("living-stage-clip");
    expect(src).toMatch(/className="living-stage-clip"[\s\S]*?onError=\{/);
  });

  it("supports a waking prop that maps to data-living-state wake", () => {
    expect(src).toContain("waking");
    expect(src).toMatch(/data-living-state=/);
    expect(src).toContain('"wake"');
  });

  const baseProps = {
    active: true,
    sleeping: false,
    talking: false,
    listening: false,
    speechLevel: 0,
    clipKey: "idle",
  };

  it("SSR with waking=true renders data-living-state=wake", () => {
    const html = renderToStaticMarkup(
      createElement(LivingActor, { ...baseProps, waking: true }, createElement("div", null, "actor")),
    );
    expect(html).toContain('data-living-state="wake"');
  });

  it("SSR without waking does not render the wake state", () => {
    const html = renderToStaticMarkup(
      createElement(LivingActor, { ...baseProps }, createElement("div", null, "actor")),
    );
    const noStyle = html.replace(/<style>[\s\S]*?<\/style>/g, "");
    expect(noStyle).not.toContain('data-living-state="wake"');
    expect(html).toContain('data-living-state="idle"');
  });
});

/* ------------------------------------------------------------------ */
/* 4. Transfer / chained transfer avatar                               */
/* ------------------------------------------------------------------ */
describe("fix26 #4: transfer avatar uses titles only", () => {
  const src = readSrc("src/renderer/useSecretary.ts");

  // fix37: superseded. The poll now passes poll.labels too, so a sidebar row with a timer / Live marker
  // can identify the bot (liveBotFromLabels only trusts marked rows or a single-bot header).
  it("calls liveBotFromLabels(poll.titles ?? [], poll.labels ?? [])", () => {
    expect(src).toMatch(
      /liveBotFromLabels\(\s*poll\.titles\s*\?\?\s*\[\]\s*,\s*(?:poll\.labels\s*\?\?\s*\[\]|pollLabelsOf\(poll\))\s*\)/,
    );
  });

  it("never feeds poll.candidates or poll.signals into liveBotFromLabels", () => {
    expect(src).not.toMatch(/liveBotFromLabels\([^)]*poll\.(?:candidates|signals)/);
  });

  it("tracks verifiedJobBotRef", () => {
    expect(src).toContain("verifiedJobBotRef");
  });
});

/* ------------------------------------------------------------------ */
/* 5. Verbal mute and local mic mute                                   */
/* ------------------------------------------------------------------ */
describe("fix26 #5: verbal mute and local mute", () => {
  it.each([
    "mute",
    "mute yourself",
    "popp bot mute",
    "hey popp bot mute",
    "mute the mic",
    "go on mute",
  ])("selfMuteCommand(%j) -> mute", (phrase) => {
    expect(selfMuteCommand(phrase)).toBe("mute");
  });

  it.each([
    "unmute",
    "unmute yourself",
    "popp bot unmute",
    "unmute the mic",
    "turn the mic back on",
  ])("selfMuteCommand(%j) -> unmute", (phrase) => {
    expect(selfMuteCommand(phrase)).toBe("unmute");
  });

  it.each(["please mute the music", "message Comic Book Guy and tell him"])(
    "selfMuteCommand(%j) -> null",
    (phrase) => {
      expect(selfMuteCommand(phrase)).toBeNull();
    },
  );

  it("useSecretary.ts supports localMuted so mute works while idle (no live Grok call)", () => {
    const src = readSrc("src/renderer/useSecretary.ts");
    expect(src).toContain("localMuted");
    expect(src).toContain("selfMuteCommand");
  });
});

/* ------------------------------------------------------------------ */
/* 6. Video fluidity and "Couldn't start call" retry                   */
/* ------------------------------------------------------------------ */
describe("fix26 #6: emote fade and start-call retry", () => {
  it("EmotePlayer.tsx uses FADE_MS = 160", () => {
    const src = readSrc("src/renderer/emotes/EmotePlayer.tsx");
    expect(src).toMatch(/FADE_MS\s*=\s*160\b/);
  });

  it("styles.css uses --emote-fade: 160ms", () => {
    const css = readSrc("src/renderer/styles.css");
    expect(css).toMatch(/--emote-fade:\s*160ms/);
  });

  it("useSecretary.ts retries transient start failures once before showing the error", () => {
    const src = readSrc("src/renderer/useSecretary.ts");
    expect(src).toMatch(/Couldn.t start call/);
    // The retry must be present and happen silently (a retry/attempt guard in the start path).
    expect(src).toMatch(/retr(?:y|ied)|attempt/i);
  });

  it("useSecretary.ts deduplicates identical notices", () => {
    const src = readSrc("src/renderer/useSecretary.ts");
    expect(src).toMatch(/last\.text\s*===\s*text/);
  });
});
