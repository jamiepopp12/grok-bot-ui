import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { initialMotion, motionMode, stepMotion } from "../src/renderer/avatar-motion";
import {
  clipOrNearest,
  gateReaction,
  landingClip,
  reactionAllowed,
  reactionFromLine,
  settledHandoff,
  stepMicHype,
} from "../src/secretary/call-emote";

const manifest = JSON.parse(readFileSync("assets/popbot/manifest.json", "utf8")) as { name: string }[];
const clips = new Set(manifest.map((row) => row.name));

describe("spoken reactions", () => {
  const groups: { line: string; clips: string[]; fly?: boolean }[] = [
    { line: "just do it", clips: ["hero-powerup", "hero-blast"] },
    { line: "make it happen", clips: ["hero-powerup", "hero-blast"] },
    { line: "handle it", clips: ["hero-powerup", "hero-blast"] },
    { line: "let's go", clips: ["hero-powerup", "hero-blast"] },
    { line: "on it", clips: ["hero-powerup", "hero-blast"] },
    { line: "go fast", clips: ["hero-hover"], fly: true },
    { line: "be quick", clips: ["hero-hover"], fly: true },
    { line: "hurry", clips: ["hero-hover"], fly: true },
    { line: "asap", clips: ["hero-hover"], fly: true },
    { line: "rush", clips: ["hero-hover"], fly: true },
    { line: "speed", clips: ["hero-hover"], fly: true },
    { line: "we are done", clips: ["victory-celebrate"] },
    { line: "finished", clips: ["victory-celebrate"] },
    { line: "nailed it", clips: ["victory-celebrate"] },
    { line: "perfect", clips: ["victory-celebrate"] },
    { line: "shipped", clips: ["victory-celebrate"] },
    { line: "sold", clips: ["victory-celebrate"] },
    { line: "money", clips: ["hype-jump"] },
    { line: "profit", clips: ["hype-jump"] },
    { line: "sale", clips: ["hype-jump"] },
    { line: "new order", clips: ["hype-jump"] },
    { line: "offer", clips: ["hype-jump"] },
    { line: "paid", clips: ["hype-jump"] },
    { line: "thanks", clips: ["thumbsup"] },
    { line: "thank you", clips: ["thumbsup"] },
    { line: "good job", clips: ["thumbsup"] },
    { line: "nice", clips: ["thumbsup"] },
    { line: "hi", clips: ["wave"] },
    { line: "hey", clips: ["wave"] },
    { line: "morning", clips: ["wave"] },
    { line: "bye", clips: ["wave"] },
    { line: "later", clips: ["wave"] },
    { line: "yes sir", clips: ["salute"] },
    { line: "roger", clips: ["salute"] },
    { line: "copy that", clips: ["salute"] },
    { line: "will do", clips: ["salute"] },
    { line: "strong", clips: ["flex"] },
    { line: "beast", clips: ["flex"] },
    { line: "power", clips: ["flex"] },
    { line: "tough", clips: ["flex"] },
    { line: "chill", clips: ["cool-pose"] },
    { line: "relax", clips: ["cool-pose"] },
    { line: "cool", clips: ["cool-pose"] },
    { line: "easy", clips: ["cool-pose"] },
    { line: "party", clips: ["dance-groove"] },
    { line: "music", clips: ["dance-groove"] },
    { line: "dance", clips: ["dance-groove"] },
    { line: "christmas", clips: ["dance-groove"] },
    { line: "celebrate", clips: ["dance-groove"] },
    { line: "haha", clips: ["laugh"] },
    { line: "lol", clips: ["laugh"] },
    { line: "that is funny", clips: ["laugh"] },
    { line: "wow", clips: ["surprised"] },
    { line: "no way", clips: ["surprised"] },
    { line: "huh", clips: ["confused"] },
    { line: "excited", clips: ["excited"] },
    { line: "happy", clips: ["happy"] },
  ];

  it("maps every phrase group onto a clip that exists", () => {
    for (const row of groups) {
      const reaction = reactionFromLine(row.line, () => 0);
      expect(reaction?.clips, row.line).toEqual(row.clips);
      expect(reaction?.fly ?? false, row.line).toBe(row.fly === true);
      for (const id of reaction?.clips ?? []) expect(clips.has(id), id).toBe(true);
    }
    expect(reactionFromLine("finished", () => 0.99)?.clips).toEqual(["fist-pump"]);
    expect(reactionFromLine("party", () => 0.99)?.clips[0]).toBe("dance-spin");
    expect(clips.has("dance-spin")).toBe(true);
  });

  it("does not match a word inside another word", () => {
    expect(reactionFromLine("hide the box")).toBeNull();
    expect(reactionFromLine("ordering supplies")).toBeNull();
    expect(reactionFromLine("history")).toBeNull();
    expect(reactionFromLine("the fastest route")).toBeNull();
  });

  it("lets a transfer through and ignores Popp Bot's own line", () => {
    const transfer = gateReaction({
      line: "transfer me to Homer",
      source: "jamie",
      intent: "transfer",
      now: 1_000,
      lastAt: null,
      cooldownSec: 18,
    });
    expect(transfer.blocked).toBe("transfer");
    expect(transfer.reaction).toBeNull();
    const self = gateReaction({
      line: "haha",
      source: "popp",
      intent: "none",
      now: 1_000,
      lastAt: null,
      cooldownSec: 18,
    });
    expect(self.blocked).toBe("self");
    expect(self.reaction).toBeNull();
  });

  it("honors the cooldown", () => {
    const first = gateReaction({ line: "thanks", source: "jamie", intent: "none", now: 0, lastAt: null, cooldownSec: 18 });
    expect(first.reaction?.clips).toEqual(["thumbsup"]);
    expect(reactionAllowed(17_000, first.lastAt, 18)).toBe(false);
    const held = gateReaction({ line: "nice", source: "jamie", intent: "none", now: 17_000, lastAt: first.lastAt, cooldownSec: 18 });
    expect(held.blocked).toBe("cooldown");
    expect(reactionAllowed(18_000, first.lastAt, 18)).toBe(true);
  });

  it("lands when a call connects and when a transfer finishes", () => {
    expect(landingClip("waking", "calling")).toBe("hero-landing");
    expect(landingClip("transferring", "calling")).toBe("hero-landing");
    expect(landingClip("calling", "calling")).toBeNull();
    expect(landingClip("calling", "idle")).toBeNull();
    expect(clips.has("hero-landing")).toBe(true);
  });

  it("jumps only after a loud fast mic and stays listening when calm", () => {
    let state = { since: null as number | null, previous: 0 };
    let clip: string | null = null;
    for (let t = 0; t <= 2000; t += 200) {
      const step = stepMicHype(state, 0.8, t);
      state = step.state;
      clip = step.clip ?? clip;
    }
    expect(clip).toBe("hype-jump");
    const calm = stepMicHype({ since: 0, previous: 0.8 }, 0.05, 5000);
    expect(calm.clip).toBeNull();
    expect(calm.state.since).toBeNull();
  });

  it("keeps the settled pose when a reaction hands back", () => {
    const pose = { x: 120, y: 40, scale: 1 };
    expect(settledHandoff(pose)).toEqual(pose);
    const placed = { ...initialMotion(400, 400, 220), x: 90, y: 168, scale: 1, mode: "settle" as const, started: 0 };
    const next = stepMotion(placed, 1000, 400, 400, 220);
    expect(Math.abs(next.x - placed.x)).toBeLessThan(1);
    expect(Math.abs(next.y - placed.y)).toBeLessThan(1);
    expect(Math.abs(next.scale - placed.scale)).toBeLessThan(0.02);
    expect(motionMode({
      roam: true,
      pinned: false,
      saver: false,
      phase: "calling",
      listening: true,
      talking: false,
      funny: false,
      waking: false,
      sleeping: false,
      reactionFly: false,
    })).toBe("settle");
  });

  it("names a replacement only when a clip is missing", () => {
    expect(clipOrNearest("thumbsup", clips).remapped).toBe(false);
    expect(clipOrNearest("not-a-clip", new Set(["wave", "idle"]))).toEqual({ id: "idle", remapped: true });
  });
});
