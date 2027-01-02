import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  clipOrNearest,
  gateReaction,
  landingClip,
  REACTION_COOLDOWN_DEFAULT_SEC,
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
    { line: "I don't get it", clips: ["confused"] },
    { line: "I do not get it", clips: ["confused"] },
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
    expect(clips.has("dance-spin")).toBe(true);
    expect(clips.has("fist-pump")).toBe(true);
  });

  it("picks one clip from a pick group using the random value", () => {
    expect(reactionFromLine("finished", () => 0)?.clips).toEqual(["victory-celebrate"]);
    expect(reactionFromLine("finished", () => 0.99)?.clips).toEqual(["fist-pump"]);
    expect(reactionFromLine("party", () => 0)?.clips).toEqual(["dance-groove"]);
    expect(reactionFromLine("party", () => 0.3)?.clips).toEqual(["dance-robot"]);
    expect(reactionFromLine("party", () => 0.5)?.clips).toEqual(["dance-shuffle"]);
    expect(reactionFromLine("party", () => 0.99)?.clips).toEqual(["dance-spin"]);
    expect(reactionFromLine("party", () => 0.99)?.fly).toBe(false);
    for (const id of ["dance-groove", "dance-robot", "dance-shuffle", "dance-spin"]) expect(clips.has(id), id).toBe(true);
  });

  it("does not match a word inside another word", () => {
    expect(reactionFromLine("hide the box")).toBeNull();
    expect(reactionFromLine("ordering supplies")).toBeNull();
    expect(reactionFromLine("history")).toBeNull();
    expect(reactionFromLine("the fastest route")).toBeNull();
    expect(reactionFromLine("")).toBeNull();
    expect(reactionFromLine("   ")).toBeNull();
  });

  it("ignores case and punctuation", () => {
    expect(reactionFromLine("WOW!")?.clips).toEqual(["surprised"]);
    expect(reactionFromLine("Let’s go, team.")?.clips).toEqual(["hero-powerup", "hero-blast"]);
  });

  it("lets an earlier group beat a later one, and a longer phrase beat a shorter one", () => {
    expect(reactionFromLine("yes sir")?.clips).toEqual(["salute"]);
    expect(reactionFromLine("yes")?.clips).toEqual(["excited"]);
    expect(reactionFromLine("hey thanks")?.clips).toEqual(["thumbsup"]);
    expect(reactionFromLine("just do it fast")?.clips).toEqual(["hero-powerup", "hero-blast"]);
    expect(reactionFromLine("fast and done")?.fly).toBe(true);
  });

  it("returns a copy, so a caller cannot change the table", () => {
    const first = reactionFromLine("wow");
    first?.clips.push("not-a-clip");
    expect(reactionFromLine("wow")?.clips).toEqual(["surprised"]);
  });

  it("lets a transfer or hang-up through unreacted and ignores Popp Bot's own line", () => {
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
    expect(transfer.lastAt).toBeNull();

    const hangup = gateReaction({ line: "thanks bye", source: "jamie", intent: "hangup", now: 1_000, lastAt: 500, cooldownSec: 18 });
    expect(hangup.blocked).toBe("transfer");
    expect(hangup.reaction).toBeNull();
    expect(hangup.lastAt).toBe(500);

    const self = gateReaction({ line: "haha", source: "popp", intent: "none", now: 1_000, lastAt: null, cooldownSec: 18 });
    expect(self.blocked).toBe("self");
    expect(self.reaction).toBeNull();

    const selfTransfer = gateReaction({ line: "haha", source: "popp", intent: "transfer", now: 1_000, lastAt: 7, cooldownSec: 18 });
    expect(selfTransfer.blocked).toBe("self");
    expect(selfTransfer.lastAt).toBe(7);
  });

  it("reports no block and keeps lastAt when the line has no reaction", () => {
    const quiet = gateReaction({ line: "the weather is fine", source: "jamie", intent: "none", now: 5_000, lastAt: 1_000, cooldownSec: 18 });
    expect(quiet).toEqual({ reaction: null, lastAt: 1_000, blocked: null });
  });

  it("passes the random value through the gate", () => {
    const gated = gateReaction({ line: "finished", source: "jamie", intent: "none", now: 0, lastAt: null, cooldownSec: 18, random: () => 0.99 });
    expect(gated.reaction?.clips).toEqual(["fist-pump"]);
  });

  it("honors the cooldown", () => {
    expect(REACTION_COOLDOWN_DEFAULT_SEC).toBe(18);
    const first = gateReaction({ line: "thanks", source: "jamie", intent: "none", now: 0, lastAt: null, cooldownSec: 18 });
    expect(first.reaction?.clips).toEqual(["thumbsup"]);
    expect(first.lastAt).toBe(0);
    expect(reactionAllowed(17_000, first.lastAt, 18)).toBe(false);
    const held = gateReaction({ line: "nice", source: "jamie", intent: "none", now: 17_000, lastAt: first.lastAt, cooldownSec: 18 });
    expect(held.blocked).toBe("cooldown");
    expect(held.reaction).toBeNull();
    expect(held.lastAt).toBe(0);
    expect(reactionAllowed(18_000, first.lastAt, 18)).toBe(true);
    const again = gateReaction({ line: "nice", source: "jamie", intent: "none", now: 18_000, lastAt: first.lastAt, cooldownSec: 18 });
    expect(again.reaction?.clips).toEqual(["thumbsup"]);
    expect(again.lastAt).toBe(18_000);
  });

  it("clamps the cooldown to 15..20 seconds", () => {
    expect(reactionAllowed(0, null, 18)).toBe(true);
    expect(reactionAllowed(14_999, 0, 5)).toBe(false);
    expect(reactionAllowed(15_000, 0, 5)).toBe(true);
    expect(reactionAllowed(19_999, 0, 100)).toBe(false);
    expect(reactionAllowed(20_000, 0, 100)).toBe(true);
    const short = gateReaction({ line: "thanks", source: "jamie", intent: "none", now: 14_999, lastAt: 0, cooldownSec: 5 });
    expect(short.blocked).toBe("cooldown");
  });

  it("lands only when a job has just verified and the call is not idle", () => {
    expect(landingClip("waking", "live", true)).toBe("hero-landing");
    expect(landingClip("live", "live", true)).toBe("hero-landing");
    expect(landingClip("idle", "muted", true)).toBe("hero-landing");
    expect(landingClip("live", "live", false)).toBeNull();
    expect(landingClip("idle", "live", false)).toBeNull();
    expect(landingClip("live", "idle", true)).toBeNull();
    expect(landingClip("live", "idle", false)).toBeNull();
    expect(clips.has("hero-landing")).toBe(true);
  });

  it("jumps only after a loud fast mic held for 2s, and stays quiet when calm", () => {
    let state = { since: null as number | null, previous: 0 };
    let clip: string | null = null;
    for (let t = 0; t < 2000; t += 200) {
      const step = stepMicHype(state, 0.8, t);
      state = step.state;
      clip = step.clip ?? clip;
    }
    expect(clip).toBeNull();
    const fired = stepMicHype(state, 0.8, 2000);
    expect(fired.clip).toBe("hype-jump");
    expect(fired.state.since).toBeNull();

    const calm = stepMicHype({ since: 0, previous: 0.8 }, 0.05, 5000);
    expect(calm.clip).toBeNull();
    expect(calm.state.since).toBeNull();
    expect(calm.state.previous).toBe(0.05);
  });

  it("does not count a steady medium level as loud", () => {
    const rise = stepMicHype({ since: null, previous: 0.4 }, 0.6, 100);
    expect(rise.clip).toBeNull();
    expect(rise.state.since).toBe(100);
    const steady = stepMicHype(rise.state, 0.6, 2_100);
    expect(steady.clip).toBeNull();
    expect(steady.state.since).toBeNull();
    const quietish = stepMicHype({ since: 0, previous: 0.3 }, 0.4, 3_000);
    expect(quietish.clip).toBeNull();
    expect(quietish.state.since).toBeNull();
  });

  it("keeps the settled pose when a reaction hands back", () => {
    const pose = { x: 120, y: 40, scale: 1 };
    const back = settledHandoff(pose);
    expect(back).toEqual(pose);
    expect(back).not.toBe(pose);
  });

  it("names a replacement only when a clip is missing", () => {
    expect(clipOrNearest("thumbsup", clips).remapped).toBe(false);
    expect(clipOrNearest("not-a-clip", new Set(["wave", "idle"]))).toEqual({ id: "idle", remapped: true });
    expect(clipOrNearest("hero-powerup", new Set(["hero-blast", "idle"]))).toEqual({ id: "hero-blast", remapped: true });
    expect(clipOrNearest("flex", new Set(["excited", "idle"]))).toEqual({ id: "excited", remapped: true });
    expect(clipOrNearest("dance-spin", new Set(["happy", "idle"]))).toEqual({ id: "happy", remapped: true });
    expect(clipOrNearest("wave", new Set(["wave"]))).toEqual({ id: "wave", remapped: false });
    expect(clipOrNearest("unknown-clip", new Set(["wave"]))).toEqual({ id: "unknown-clip", remapped: true });
  });
});
