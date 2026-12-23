import { describe, it, expect } from "vitest";
import { deriveDeskView } from "../src/secretary/presence";
import {
  createEmoteRegistry,
  DEFAULT_EMOTE_SLOTS,
  nextIdleDelayMs,
  stepIdleEmoteScheduler,
} from "../src/secretary/emote-registry";
import type { EmoteSlot } from "../src/secretary/emote-registry";
import { stepBallPhysics, stepCatBehavior } from "../src/renderer/components/RoomProps";
import type { BallState, CatState } from "../src/renderer/components/RoomProps";
import { pickWanderTarget } from "../src/renderer/components/LivingActor";
import type { ActorPose } from "../src/renderer/components/LivingActor";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

type DeskInput = Parameters<typeof deriveDeskView>[0];

function deskInput(overrides: Partial<DeskInput> = {}): DeskInput {
  return {
    status: "idle",
    job: null,
    confirmedBotId: "popp-bot",
    avatarName: undefined,
    dozing: false,
    grokTalking: false,
    micTalking: false,
    reaction: null,
    ...overrides,
  } as DeskInput;
}

/** Small deterministic LCG so tests never depend on Math.random. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const BALL_X_MIN = 0.12;
const BALL_X_MAX = 0.88;
const BALL_Y_MIN = 0.64;
const BALL_Y_MAX = 0.88;
const EPS = 1e-9;

function inFloor(x: number, y: number): boolean {
  return (
    x >= BALL_X_MIN - EPS &&
    x <= BALL_X_MAX + EPS &&
    y >= BALL_Y_MIN - EPS &&
    y <= BALL_Y_MAX + EPS
  );
}

/* ------------------------------------------------------------------ */
/* 1. Live pill with bot's name                                        */
/* ------------------------------------------------------------------ */

describe("deriveDeskView: badge with bot name", () => {
  it("shows Live · Homer for a confirmed non-Popp bot even when status is idle (never Idle)", () => {
    const view = deriveDeskView(
      deskInput({ status: "idle", confirmedBotId: "homer", avatarName: "Homer" }),
    );
    expect(view.badge).toEqual({ id: "live", label: "Live · Homer" });
    expect(view.badge.id).not.toBe("idle");
    expect(view.badge.label).not.toBe("Idle");
    expect(view.avatarBotId).toBe("homer");
  });

  it("shows Live · Homer when status is live", () => {
    const view = deriveDeskView(
      deskInput({ status: "live", confirmedBotId: "homer", avatarName: "Homer" }),
    );
    expect(view.badge).toEqual({ id: "live", label: "Live · Homer" });
  });

  it("shows Muted · Homer when status is muted", () => {
    const view = deriveDeskView(
      deskInput({ status: "muted", confirmedBotId: "homer", avatarName: "Homer" }),
    );
    expect(view.badge).toEqual({ id: "muted", label: "Muted · Homer" });
  });

  it("falls back to plain Live / Muted when no avatar name is known", () => {
    const live = deriveDeskView(deskInput({ status: "idle", confirmedBotId: "homer" }));
    expect(live.badge).toEqual({ id: "live", label: "Live" });
    const muted = deriveDeskView(deskInput({ status: "muted", confirmedBotId: "homer" }));
    expect(muted.badge).toEqual({ id: "muted", label: "Muted" });
  });

  it("shows Idle for popp-bot when idle and not dozing", () => {
    const view = deriveDeskView(
      deskInput({ status: "idle", confirmedBotId: "popp-bot", dozing: false }),
    );
    expect(view.badge).toEqual({ id: "idle", label: "Idle" });
  });

  it("shows Sleeping for popp-bot when idle and dozing", () => {
    const view = deriveDeskView(
      deskInput({ status: "idle", confirmedBotId: "popp-bot", dozing: true }),
    );
    expect(view.badge).toEqual({ id: "sleeping", label: "Sleeping" });
  });

  it("shows Live / Muted for popp-bot in a call", () => {
    expect(deriveDeskView(deskInput({ status: "live" })).badge).toEqual({
      id: "live",
      label: "Live",
    });
    expect(deriveDeskView(deskInput({ status: "muted" })).badge).toEqual({
      id: "muted",
      label: "Muted",
    });
  });

  it("falls back to popp-bot avatar when confirmedBotId is empty", () => {
    const view = deriveDeskView(deskInput({ confirmedBotId: "" }));
    expect(view.avatarBotId).toBe("popp-bot");
    expect(view.badge.id).toBe("idle");
  });
});

/* ------------------------------------------------------------------ */
/* 2. Emote registry & scheduler                                       */
/* ------------------------------------------------------------------ */

describe("createEmoteRegistry", () => {
  it("includes the drop-in slots flip, fortnite-floss and fortnite-griddy", () => {
    const registry = createEmoteRegistry();
    const ids = registry.slots.map((s) => s.id);
    expect(ids).toContain("flip");
    expect(ids).toContain("fortnite-floss");
    expect(ids).toContain("fortnite-griddy");
    expect(DEFAULT_EMOTE_SLOTS.map((s) => s.id)).toEqual(expect.arrayContaining(["flip", "fortnite-floss", "fortnite-griddy"]));
  });

  it("does not share state with DEFAULT_EMOTE_SLOTS", () => {
    const registry = createEmoteRegistry();
    const before = DEFAULT_EMOTE_SLOTS.length;
    registry.register({ id: "custom", label: "Custom", category: "idle-fun", weight: 1, durationMs: 1000 });
    expect(DEFAULT_EMOTE_SLOTS.length).toBe(before);
  });

  it("resolveAvailable includes wave and flip (transform fallback) but excludes fortnite-floss until the clip is in the manifest", () => {
    const registry = createEmoteRegistry();
    const without = registry.resolveAvailable(new Set(["wave"])).map((s) => s.id);
    expect(without).toContain("wave");
    expect(without).toContain("flip");
    expect(without).not.toContain("fortnite-floss");
    expect(without).not.toContain("fortnite-griddy");

    // Drop-in: the clip shows up in the manifest, zero code changes.
    const withFloss = registry
      .resolveAvailable(new Set(["wave", "fortnite-floss"]))
      .map((s) => s.id);
    expect(withFloss).toContain("fortnite-floss");
    expect(withFloss).not.toContain("fortnite-griddy");

    const withGriddy = registry
      .resolveAvailable(new Set(["fortnite-griddy"]))
      .map((s) => s.id);
    expect(withGriddy).toContain("fortnite-griddy");
  });

  it("flip stays available even with an empty manifest", () => {
    const registry = createEmoteRegistry();
    const ids = registry.resolveAvailable(new Set()).map((s) => s.id);
    expect(ids).toContain("flip");
    expect(ids).not.toContain("wave");
  });

  it("register adds new slots and replaces slots with the same id", () => {
    const registry = createEmoteRegistry();
    const slot: EmoteSlot = {
      id: "moonwalk",
      label: "Moonwalk",
      category: "dance",
      clipFile: "moves/moonwalk.webm",
      weight: 1,
      durationMs: 3000,
    };
    registry.register(slot);
    expect(registry.resolveAvailable(new Set()).map((s) => s.id)).not.toContain("moonwalk");
    expect(registry.resolveAvailable(new Set(["moonwalk"])).map((s) => s.id)).toContain("moonwalk");

    const countBefore = registry.slots.length;
    registry.register({ ...slot, label: "Moonwalk 2" });
    expect(registry.slots.length).toBe(countBefore);
    expect(registry.slots.find((s) => s.id === "moonwalk")?.label).toBe("Moonwalk 2");
  });

  it("pickRandom returns null when nothing is available and avoids lastId when possible", () => {
    const empty = createEmoteRegistry([]);
    expect(empty.pickRandom(new Set(), () => 0.5)).toBeNull();

    const registry = createEmoteRegistry();
    const manifest = new Set(["wave"]); // wave + flip available
    for (let i = 0; i < 20; i++) {
      const pick = registry.pickRandom(manifest, seeded(i + 1), "wave");
      expect(pick?.id).toBe("flip");
    }
  });
});

describe("nextIdleDelayMs", () => {
  it("returns values within the default [14000, 32000] range", () => {
    const rng = seeded(42);
    for (let i = 0; i < 200; i++) {
      const v = nextIdleDelayMs(rng);
      expect(v).toBeGreaterThanOrEqual(14_000);
      expect(v).toBeLessThanOrEqual(32_000);
    }
  });

  it("hits the endpoints and midpoint for rng 0 / 0.5 / ~1", () => {
    expect(nextIdleDelayMs(() => 0)).toBe(14_000);
    expect(nextIdleDelayMs(() => 0.5)).toBe(23_000);
    expect(nextIdleDelayMs(() => 0.9999999999)).toBeLessThanOrEqual(32_000);
  });

  it("respects custom min/max and tolerates swapped bounds", () => {
    const rng = seeded(7);
    for (let i = 0; i < 100; i++) {
      const v = nextIdleDelayMs(rng, 1000, 2000);
      expect(v).toBeGreaterThanOrEqual(1000);
      expect(v).toBeLessThanOrEqual(2000);
      const swapped = nextIdleDelayMs(rng, 2000, 1000);
      expect(swapped).toBeGreaterThanOrEqual(1000);
      expect(swapped).toBeLessThanOrEqual(2000);
    }
  });

  it("is robust against a bad rng", () => {
    const v = nextIdleDelayMs(() => Number.NaN);
    expect(v).toBeGreaterThanOrEqual(14_000);
    expect(v).toBeLessThanOrEqual(32_000);
  });
});

describe("stepIdleEmoteScheduler", () => {
  const manifest = new Set(["wave"]);
  const base = () => ({
    now: 100_000,
    nextAt: 50_000,
    status: "idle" as const,
    phase: "idle",
    sleeping: false,
    funEmotesEnabled: true,
    activeEmoteUntil: 0,
    manifestClipIds: manifest,
    registry: createEmoteRegistry(),
    rng: seeded(99),
  });

  it("plays a slot and schedules a randomized future nextAt when idle, awake, enabled and due", () => {
    const input = base();
    const decision = stepIdleEmoteScheduler(input);
    expect(decision.play).not.toBeNull();
    expect(["wave", "flip"]).toContain(decision.play?.id);
    const play = decision.play as EmoteSlot;
    expect(decision.nextAt).toBeGreaterThanOrEqual(input.now + play.durationMs + 14_000);
    expect(decision.nextAt).toBeLessThanOrEqual(input.now + play.durationMs + 32_000);
    expect(decision.nextAt).toBeGreaterThan(input.now);
  });

  it("randomizes nextAt (different rng values give different schedules)", () => {
    const a = stepIdleEmoteScheduler({ ...base(), rng: () => 0.1 });
    const b = stepIdleEmoteScheduler({ ...base(), rng: () => 0.9 });
    expect(a.play).not.toBeNull();
    expect(b.play).not.toBeNull();
    expect(a.nextAt).not.toBe(b.nextAt);
  });

  it("does nothing and keeps the schedule when not yet due", () => {
    const decision = stepIdleEmoteScheduler({ ...base(), now: 10_000, nextAt: 50_000 });
    expect(decision).toEqual({ play: null, nextAt: 50_000 });
  });

  it("NEVER plays during a call (status live) and reschedules into the future", () => {
    const input = { ...base(), status: "live" as const };
    for (let i = 0; i < 50; i++) {
      const d = stepIdleEmoteScheduler({ ...input, rng: seeded(i + 1) });
      expect(d.play).toBeNull();
      expect(d.nextAt).toBeGreaterThan(input.now);
    }
  });

  it("NEVER plays when muted or when the call phase is not idle", () => {
    const muted = stepIdleEmoteScheduler({ ...base(), status: "muted" as const });
    expect(muted.play).toBeNull();
    const phase = stepIdleEmoteScheduler({ ...base(), phase: "connecting" });
    expect(phase.play).toBeNull();
  });

  it("NEVER plays while sleeping", () => {
    const input = { ...base(), sleeping: true };
    for (let i = 0; i < 50; i++) {
      const d = stepIdleEmoteScheduler({ ...input, rng: seeded(i + 1) });
      expect(d.play).toBeNull();
      expect(d.nextAt).toBeGreaterThan(input.now);
    }
  });

  it("NEVER plays when funEmotesEnabled is false", () => {
    const input = { ...base(), funEmotesEnabled: false };
    for (let i = 0; i < 50; i++) {
      const d = stepIdleEmoteScheduler({ ...input, rng: seeded(i + 1) });
      expect(d.play).toBeNull();
      expect(d.nextAt).toBeGreaterThan(input.now);
    }
  });

  it("does not start a new emote while one is still active", () => {
    const input = { ...base(), activeEmoteUntil: 103_000 };
    const d = stepIdleEmoteScheduler(input);
    expect(d.play).toBeNull();
    expect(d.nextAt).toBeGreaterThan(103_000);
  });

  it("returns no play (but reschedules) when no emotes are available", () => {
    const input = { ...base(), registry: createEmoteRegistry([]) };
    const d = stepIdleEmoteScheduler(input);
    expect(d.play).toBeNull();
    expect(d.nextAt).toBeGreaterThan(input.now);
  });

  it("drop-in clip becomes playable with no code changes", () => {
    const registry = createEmoteRegistry();
    const only = new Set(["fortnite-floss"]);
    // flip is always available (transform fallback) and fortnite-floss is in the
    // manifest, so both should be playable. wave and fortnite-griddy are not in the
    // manifest and must never be picked. Sweep rng across [0.01, 0.99] so every
    // weighted pick bucket is exercised, and also test both extremes explicitly.
    const rngValues: number[] = [0.01, 0.99];
    const STEPS = 200;
    for (let i = 0; i < STEPS; i++) {
      rngValues.push(0.01 + (0.98 * i) / (STEPS - 1));
    }
    const seen = new Set<string>();
    for (const r of rngValues) {
      const d = stepIdleEmoteScheduler({
        ...base(),
        registry,
        manifestClipIds: only,
        rng: () => r,
      });
      if (d.play) seen.add(d.play.id);
    }
    expect(seen.has("flip")).toBe(true);
    expect(seen.has("fortnite-floss")).toBe(true);
    expect(seen.has("wave")).toBe(false);
    expect(seen.has("fortnite-griddy")).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* 3. Room props                                                       */
/* ------------------------------------------------------------------ */

describe("stepBallPhysics", () => {
  it("kicks the ball away when Popp Bot is right next to it", () => {
    const ball: BallState = { x: 0.5, y: 0.76, vx: 0, vy: 0, spin: 0.6 };
    const next = stepBallPhysics(ball, 0.46, 0.76, 1 / 30);
    expect(next.vx).toBeGreaterThan(0.1);
    expect(next.x).toBeGreaterThan(ball.x);
    expect(inFloor(next.x, next.y)).toBe(true);

    // Kicks the other way if the actor is on the right.
    const left = stepBallPhysics(ball, 0.54, 0.76, 1 / 30);
    expect(left.vx).toBeLessThan(-0.1);
    expect(left.x).toBeLessThan(ball.x);
  });

  it("moves farther from the actor after being kicked over several frames", () => {
    let ball: BallState = { x: 0.5, y: 0.76, vx: 0, vy: 0, spin: 0.6 };
    const ax = 0.46;
    const ay = 0.76;
    const startDist = Math.hypot(ball.x - ax, (ball.y - ay) * 2.2);
    for (let i = 0; i < 15; i++) ball = stepBallPhysics(ball, ax, ay, 1 / 30);
    const endDist = Math.hypot(ball.x - ax, (ball.y - ay) * 2.2);
    expect(endDist).toBeGreaterThan(startDist);
  });

  it("leaves a resting ball alone when the actor is far away", () => {
    const ball: BallState = { x: 0.8, y: 0.8, vx: 0, vy: 0, spin: 1 };
    const next = stepBallPhysics(ball, 0.4, 0.74, 1 / 30);
    expect(next.vx).toBe(0);
    expect(next.vy).toBe(0);
    expect(next.x).toBeCloseTo(0.8, 10);
    expect(next.y).toBeCloseTo(0.8, 10);
  });

  it("applies friction so a moving ball slows down and eventually stops", () => {
    let ball: BallState = { x: 0.3, y: 0.75, vx: 0.4, vy: 0, spin: 0 };
    const v0 = Math.hypot(ball.vx, ball.vy);
    ball = stepBallPhysics(ball, 0.9, 0.9, 1 / 30);
    expect(Math.hypot(ball.vx, ball.vy)).toBeLessThan(v0);
    for (let i = 0; i < 600; i++) ball = stepBallPhysics(ball, 0.9, 0.9, 1 / 30);
    expect(ball.vx).toBe(0);
    expect(ball.vy).toBe(0);
  });

  it("keeps the ball within floor bounds [0.12, 0.88] x [0.64, 0.88] under stress", () => {
    const rng = seeded(1234);
    let ball: BallState = { x: 0.5, y: 0.76, vx: 3, vy: -3, spin: 0 };
    for (let i = 0; i < 3000; i++) {
      // Wandering actor chasing the ball plus occasional big velocities.
      const ax = 0.34 + rng() * 0.32;
      const ay = 0.68 + rng() * 0.12;
      if (i % 200 === 0) {
        ball = { ...ball, vx: (rng() - 0.5) * 8, vy: (rng() - 0.5) * 8 };
      }
      ball = stepBallPhysics(ball, ax, ay, 1 / 30);
      expect(inFloor(ball.x, ball.y)).toBe(true);
      expect(Number.isFinite(ball.x)).toBe(true);
      expect(Number.isFinite(ball.y)).toBe(true);
      expect(ball.spin).toBeGreaterThanOrEqual(0);
      expect(ball.spin).toBeLessThan(Math.PI * 2 + EPS);
    }
  });

  it("bounces off each wall and stays inside", () => {
    const cases: BallState[] = [
      { x: 0.13, y: 0.76, vx: -5, vy: 0, spin: 0 },
      { x: 0.87, y: 0.76, vx: 5, vy: 0, spin: 0 },
      { x: 0.5, y: 0.65, vx: 0, vy: -5, spin: 0 },
      { x: 0.5, y: 0.87, vx: 0, vy: 5, spin: 0 },
    ];
    for (const c of cases) {
      const next = stepBallPhysics(c, 0.5, 0.5, 0.05);
      expect(inFloor(next.x, next.y)).toBe(true);
    }
    const left = stepBallPhysics(cases[0], 0.9, 0.5, 0.05);
    expect(left.vx).toBeGreaterThanOrEqual(0);
    const right = stepBallPhysics(cases[1], 0.1, 0.5, 0.05);
    expect(right.vx).toBeLessThanOrEqual(0);
  });

  it("clamps absurd or invalid dt values safely", () => {
    const ball: BallState = { x: 0.5, y: 0.76, vx: 0.5, vy: 0.1, spin: 0 };
    const nan = stepBallPhysics(ball, 0.9, 0.9, Number.NaN);
    expect(nan.x).toBeCloseTo(ball.x, 10);
    const huge = stepBallPhysics(ball, 0.9, 0.9, 100);
    expect(inFloor(huge.x, huge.y)).toBe(true);
    // dt is capped, so a huge dt cannot move farther than a 0.05s step
    expect(Math.abs(huge.x - ball.x)).toBeLessThanOrEqual(0.5 * 0.05 + 1e-6);
  });

  it("does not mutate the input state", () => {
    const ball: BallState = { x: 0.5, y: 0.76, vx: 0, vy: 0, spin: 0.6 };
    const copy = { ...ball };
    stepBallPhysics(ball, 0.46, 0.76, 1 / 30);
    expect(ball).toEqual(copy);
  });
});

describe("stepCatBehavior", () => {
  const FRAME = 1000 / 30;
  const DT = 1 / 30;

  function startCat(overrides: Partial<CatState> = {}): CatState {
    return {
      x: 0.34,
      y: 0.76,
      facing: 1,
      mode: "sit",
      targetX: 0.34,
      targetY: 0.76,
      modeUntil: 1000 + 2500,
      ...overrides,
    };
  }

  it("stays within floor bounds and moves smoothly over a long simulation", () => {
    let cat = startCat();
    let now = 1000;
    const rng = seeded(77);
    let ax = 0.5;
    let ay = 0.75;
    const modes = new Set<string>();
    for (let i = 0; i < 6000; i++) {
      now += FRAME;
      if (i % 300 === 0) {
        ax = 0.34 + rng() * 0.32;
        ay = 0.68 + rng() * 0.12;
      }
      const prev = cat;
      cat = stepCatBehavior(cat, ax, ay, now, DT, false);
      modes.add(cat.mode);
      expect(cat.x).toBeGreaterThanOrEqual(BALL_X_MIN - EPS);
      expect(cat.x).toBeLessThanOrEqual(BALL_X_MAX + EPS);
      expect(cat.y).toBeGreaterThanOrEqual(BALL_Y_MIN - EPS);
      expect(cat.y).toBeLessThanOrEqual(BALL_Y_MAX + EPS);
      expect(["sit", "groom", "wander", "follow", "trot", "chase", "pounce"]).toContain(cat.mode);
      expect([1, -1]).toContain(cat.facing);
      // Smooth: no teleporting (max speed 0.34/s => ~0.0114 per frame).
      expect(Math.abs(cat.x - prev.x)).toBeLessThanOrEqual(0.012);
      expect(Math.abs(cat.y - prev.y)).toBeLessThanOrEqual(0.012);
    }
    // The cat should not be frozen in a single mode forever.
    expect(modes.size).toBeGreaterThan(1);
  });

  it("a sitting cat stays put", () => {
    const cat = startCat({ x: 0.15, mode: "sit", modeUntil: 1_000_000 });
    const next = stepCatBehavior(cat, 0.4, 0.76, 1000, DT, false);
    expect(next.mode).toBe("sit");
    expect(next.x).toBe(cat.x);
    expect(next.y).toBe(cat.y);
  });

  it("follows when the actor is far away", () => {
    const cat = startCat({ x: 0.15, y: 0.7, modeUntil: 1_000_000 });
    const next = stepCatBehavior(cat, 0.62, 0.78, 1000, DT, false);
    expect(next.mode).toBe("follow");
    expect(next.x).toBeGreaterThan(cat.x);
  });

  it("settles to sit when sleeping and already next to the actor", () => {
    // Actor at 0.5, sleeping spot is 0.23 + catHalfWidth (0.0475) + 0.03 left of the actor => x = 0.1925
    const cat = startCat({ x: 0.1925, y: 0.77, mode: "wander", targetX: 0.8, targetY: 0.7 });
    const next = stepCatBehavior(cat, 0.5, 0.75, 1000, DT, true);
    expect(next.mode).toBe("sit");
    expect(next.x).toBeCloseTo(cat.x, 10);
    expect(next.y).toBeCloseTo(cat.y, 10);
  });

  it("walks to the actor and then settles to sit when sleeping", () => {
    let cat = startCat({ x: 0.2, y: 0.7, mode: "wander", targetX: 0.8, targetY: 0.7 });
    let now = 1000;
    const first = stepCatBehavior(cat, 0.5, 0.75, now, DT, true);
    expect(first.mode).toBe("follow");
    for (let i = 0; i < 600; i++) {
      now += FRAME;
      cat = stepCatBehavior(cat, 0.5, 0.75, now, DT, true);
      expect(cat.x).toBeGreaterThanOrEqual(BALL_X_MIN - EPS);
      expect(cat.x).toBeLessThanOrEqual(BALL_X_MAX + EPS);
      expect(cat.y).toBeGreaterThanOrEqual(BALL_Y_MIN - EPS);
      expect(cat.y).toBeLessThanOrEqual(BALL_Y_MAX + EPS);
    }
    expect(cat.mode).toBe("sit");
    // Ends up beside Popp Bot but clear of the lying figure, on the left.
    expect(cat.x).toBeLessThan(0.5);
    expect(Math.abs(cat.x - 0.5)).toBeGreaterThan(0.23);
    expect(Math.abs(cat.x - 0.5)).toBeLessThan(0.45);
  });

  it("clamps the companion spot when the actor is near a wall", () => {
    let cat = startCat({ x: 0.5, y: 0.76, modeUntil: 1_000_000 });
    let now = 1000;
    for (let i = 0; i < 600; i++) {
      now += FRAME;
      cat = stepCatBehavior(cat, 0.87, 0.86, now, DT, true);
      expect(cat.x).toBeLessThanOrEqual(BALL_X_MAX + EPS);
      expect(cat.y).toBeLessThanOrEqual(BALL_Y_MAX + EPS);
    }
  });

  it("handles invalid dt without moving or producing NaN", () => {
    const cat = startCat({ mode: "follow", x: 0.2, y: 0.7, targetX: 0.5, targetY: 0.75, modeUntil: 1_000_000 });
    const next = stepCatBehavior(cat, 0.62, 0.78, 1000, Number.NaN, false);
    expect(Number.isFinite(next.x)).toBe(true);
    expect(Number.isFinite(next.y)).toBe(true);
    expect(next.x).toBeCloseTo(cat.x, 10);
    expect(next.y).toBeCloseTo(cat.y, 10);
  });

  it("does not mutate the input state", () => {
    const cat = startCat();
    const copy = { ...cat };
    stepCatBehavior(cat, 0.5, 0.75, 1000, DT, false);
    expect(cat).toEqual(copy);
  });
});

/* ------------------------------------------------------------------ */
/* 4. Living actor                                                     */
/* ------------------------------------------------------------------ */

describe("pickWanderTarget", () => {
  const X_LO = 0.36; // CENTER_X - WANDER_RANGE_X
  const X_HI = 0.64;
  const Y_LO = 0.715; // CENTER_Y - WANDER_RANGE_Y
  const Y_HI = 0.785;

  const center: ActorPose = { x: 0.5, y: 0.75, scale: 0.9983, tiltDeg: 0 };

  function expectedScale(y: number): number {
    const t = (y - 0.68) / (0.8 - 0.68);
    return 0.94 + t * (1.04 - 0.94);
  }

  it("produces valid floor targets within bounds across many random picks", () => {
    const rng = seeded(2024);
    let current = center;
    for (let i = 0; i < 1000; i++) {
      const t = pickWanderTarget(current, rng);
      expect(t.x).toBeGreaterThanOrEqual(X_LO - 1e-4);
      expect(t.x).toBeLessThanOrEqual(X_HI + 1e-4);
      expect(t.y).toBeGreaterThanOrEqual(Y_LO - 1e-4);
      expect(t.y).toBeLessThanOrEqual(Y_HI + 1e-4);
      // Within the actor's allowed area [0.34, 0.66] x [0.68, 0.80]
      expect(t.x).toBeGreaterThanOrEqual(0.34);
      expect(t.x).toBeLessThanOrEqual(0.66);
      expect(t.y).toBeGreaterThanOrEqual(0.68);
      expect(t.y).toBeLessThanOrEqual(0.8);
      // Perspective-scaled: scale derived from depth y, within ~0.94..1.04
      expect(t.scale).toBeGreaterThanOrEqual(0.94 - 1e-4);
      expect(t.scale).toBeLessThanOrEqual(1.04 + 1e-4);
      expect(t.scale).toBeCloseTo(expectedScale(t.y), 3);
      // Tilt limited to +/-4 degrees
      expect(Math.abs(t.tiltDeg)).toBeLessThanOrEqual(4 + 1e-9);
      expect(Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.scale)).toBe(true);
      current = t;
    }
  });

  it("scale grows as the target gets closer (larger y)", () => {
    const far = pickWanderTarget(center, () => 0.0); // y = 0.715
    const near = pickWanderTarget(center, () => 0.9999999); // y ~ 0.785
    expect(near.y).toBeGreaterThan(far.y);
    expect(near.scale).toBeGreaterThan(far.scale);
  });

  it("forces a visible move when the random pick would barely move", () => {
    // rng 0.5 => x = 0.5 (no move). Push to far side of center-ish position.
    const t = pickWanderTarget(center, () => 0.5);
    expect(Math.abs(t.x - center.x)).toBeGreaterThanOrEqual(0.06 - 1e-4);
    expect(t.y).toBeCloseTo(0.75, 3);
    expect(t.scale).toBeCloseTo(0.9983, 3);
    expect(t.x).toBeCloseTo(0.41, 3); // 0.5 - (0.06 + 0.5 * 0.06)
    expect(t.tiltDeg).toBeCloseTo(-2.52, 2);
  });

  it("tilts toward the movement direction and clamps the tilt", () => {
    const left: ActorPose = { x: 0.36, y: 0.75, scale: 1, tiltDeg: 0 };
    const right = pickWanderTarget(left, () => 0.9999999);
    expect(right.x).toBeGreaterThan(left.x);
    expect(right.tiltDeg).toBeGreaterThan(0);
    expect(right.tiltDeg).toBeLessThanOrEqual(4);
    expect(right.tiltDeg).toBeCloseTo(4, 3);

    const rightStart: ActorPose = { x: 0.64, y: 0.75, scale: 1, tiltDeg: 0 };
    const toLeft = pickWanderTarget(rightStart, () => 0);
    expect(toLeft.x).toBeLessThan(rightStart.x);
    expect(toLeft.tiltDeg).toBeLessThan(0);
    expect(toLeft.tiltDeg).toBeGreaterThanOrEqual(-4);
  });

  it("is deterministic for a given rng sequence and does not mutate its input", () => {
    const copy = { ...center };
    const a = pickWanderTarget(center, seeded(5));
    const b = pickWanderTarget(center, seeded(5));
    expect(a).toEqual(b);
    expect(center).toEqual(copy);
  });
});
