/**
 * fix19: cat meow gate, actor shadows/elevation, cat clips, ball chase/pounce.
 * Also carries the drafted fix18 helper tests (footprint, ball-play frame, emote slot).
 *
 * NOTE: some import paths and call shapes below are best guesses (the source files
 * were not provided). They are isolated in the small helper functions near the top
 * of each section so they can be fixed in one place. See notes.md.
 */
import { describe, expect, it } from "vitest";
import {
  actorFootprintHalfWidth,
  ballPlayFrame,
  catClipForMode,
  stepCatBehavior,
} from "../src/renderer/components/RoomProps";
import {
  actorElevationForClip,
  shadowStyleForHeight,
} from "../src/renderer/components/LivingActor";
import { CAT_MEOW_VOLUME, canPlayCatMeow } from "../src/secretary/cat-meow";
// TODO(verify path): wherever DEFAULT_EMOTE_SLOTS actually lives.
import { DEFAULT_EMOTE_SLOTS } from "../src/secretary/emote-registry";

type AnyRec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Cat = Parameters<typeof stepCatBehavior>[0];

const DT = 1 / 30;
const EPS = 1e-9;

/* ------------------------------------------------------------------ */
/* fix18 drafted tests                                                 */
/* ------------------------------------------------------------------ */

describe("fix18: actorFootprintHalfWidth", () => {
  it("is 0.13 when awake", () => {
    expect(actorFootprintHalfWidth(false)).toBeCloseTo(0.13, 10);
  });
  it("is 0.23 when sleeping", () => {
    expect(actorFootprintHalfWidth(true)).toBeCloseTo(0.23, 10);
  });
});

describe("fix18: ballPlayFrame", () => {
  const frameAt = (t: number): AnyRec => ballPlayFrame(t, 0.5, 0.75, 1) as unknown as AnyRec;
  const samples: Array<{ t: number; f: AnyRec }> = [];
  for (let t = 0; t <= 6.0001; t += 0.02) samples.push({ t, f: frameAt(Math.min(t, 6)) });

  it("is hidden outside [0, 6]", () => {
    expect(frameAt(-0.01).visible).toBe(false);
    expect(frameAt(-5).visible).toBe(false);
    expect(frameAt(6.01).visible).toBe(false);
    expect(frameAt(100).visible).toBe(false);
  });

  it("is visible inside the window", () => {
    expect(frameAt(0).visible).toBe(true);
    expect(frameAt(3).visible).toBe(true);
  });

  it("goes through all four phases in order", () => {
    const first = (phase: string): number => samples.findIndex((s) => s.f.phase === phase);
    const order = ["materialize", "throw", "bounce", "dematerialize"].map(first);
    for (const idx of order) expect(idx).toBeGreaterThanOrEqual(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("has height > 0 during throw and bounce", () => {
    for (const phase of ["throw", "bounce"]) {
      const heights = samples.filter((s) => s.f.phase === phase).map((s) => Number(s.f.height));
      expect(heights.length).toBeGreaterThan(0);
      for (const h of heights) expect(Number.isFinite(h)).toBe(true);
      expect(Math.max(...heights)).toBeGreaterThan(0);
    }
  });

  it("fades opacity during dematerialize", () => {
    const op = samples.filter((s) => s.f.phase === "dematerialize").map((s) => Number(s.f.opacity));
    expect(op.length).toBeGreaterThan(1);
    for (let i = 1; i < op.length; i++) expect(op[i]).toBeLessThanOrEqual(op[i - 1] + EPS);
    expect(op[op.length - 1]).toBeLessThan(op[0]);
    expect(op[op.length - 1]).toBeLessThan(1);
  });
});

describe("fix18: DEFAULT_EMOTE_SLOTS", () => {
  it("includes ball-play with weight 0.25", () => {
    const slot = (DEFAULT_EMOTE_SLOTS as unknown as AnyRec[]).find((s) =>
      Object.values(s).some((v) => v === "ball-play"),
    );
    expect(slot).toBeDefined();
    expect(slot!.weight).toBeCloseTo(0.25, 10);
  });
});

/* ------------------------------------------------------------------ */
/* fix19: meow gate                                                    */
/* ------------------------------------------------------------------ */

const NOW = 1_000_000_000;

/** Single place that knows the canPlayCatMeow argument shape (CatMeowGateInput). */
function meowArgs(o: AnyRec = {}): AnyRec {
  // Map the old test vocabulary onto the real input: kind -> trigger,
  // lastClickAt/lastPounceAt -> lastPlayedAt (0 means "never played").
  const { kind, lastClickAt, lastPounceAt, ...rest } = o;
  const trigger = kind ?? "click";
  const lastPlayedAt =
    trigger === "pounce" ? (lastPounceAt ?? lastClickAt ?? 0) : (lastClickAt ?? lastPounceAt ?? 0);
  return {
    enabled: true,
    inCall: false,
    micListening: false,
    sleeping: false,
    trigger,
    lastPlayedAt,
    now: NOW,
    rng: () => 0.1,
    ...rest,
  };
}
const canMeow = (o: AnyRec = {}): boolean =>
  (canPlayCatMeow as unknown as (a: AnyRec) => boolean)(meowArgs(o));

describe("fix19: cat meow gate", () => {
  it("uses a quiet volume of 0.3", () => {
    expect(CAT_MEOW_VOLUME).toBe(0.3);
  });

  it("allows an idle click when enabled, not in call, not listening, not sleeping", () => {
    expect(canMeow()).toBe(true);
  });

  it("is blocked when disabled", () => {
    expect(canMeow({ enabled: false })).toBe(false);
  });
  it("is blocked during a call", () => {
    expect(canMeow({ inCall: true })).toBe(false);
  });
  it("is blocked while the mic is listening", () => {
    expect(canMeow({ micListening: true })).toBe(false);
  });
  it("is blocked while sleeping", () => {
    expect(canMeow({ sleeping: true })).toBe(false);
  });

  it("enforces the click cooldown", () => {
    expect(canMeow({ lastClickAt: NOW - 1 })).toBe(false);
    expect(canMeow({ lastClickAt: NOW - 1e9 + 1 })).toBe(true);
  });

  it("enforces the pounce cooldown", () => {
    expect(canMeow({ kind: "pounce", lastPounceAt: NOW - 1, rng: () => 0.1 })).toBe(false);
  });

  it("plays a pounce meow only on the rare chance", () => {
    expect(canMeow({ kind: "pounce", rng: () => 0.1 })).toBe(true);
    expect(canMeow({ kind: "pounce", rng: () => 0.9 })).toBe(false);
  });

  it("pounce is also blocked by the shared gates", () => {
    expect(canMeow({ kind: "pounce", inCall: true })).toBe(false);
    expect(canMeow({ kind: "pounce", sleeping: true })).toBe(false);
    expect(canMeow({ kind: "pounce", micListening: true })).toBe(false);
    expect(canMeow({ kind: "pounce", enabled: false })).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* fix19: shadows + elevation                                          */
/* ------------------------------------------------------------------ */

function scaleOf(style: AnyRec): number {
  if (typeof style.scale === "number") return style.scale;
  if (typeof style.scaleX === "number") return style.scaleX;
  const m = /scale(?:X)?\(\s*([-\d.eE]+)/.exec(String(style.transform ?? ""));
  return m ? Number(m[1]) : NaN;
}
const opacityOf = (style: AnyRec): number => Number(style.opacity);
const shadow = (h: number): AnyRec =>
  (shadowStyleForHeight as unknown as (h: number) => AnyRec)(h);

describe("fix19: shadowStyleForHeight", () => {
  it("is larger and darker on the floor than when lifted", () => {
    const s0 = shadow(0);
    const s85 = shadow(0.85);
    const s1 = shadow(1);
    expect(scaleOf(s0)).toBeGreaterThan(scaleOf(s85));
    expect(scaleOf(s0)).toBeGreaterThan(scaleOf(s1));
    expect(opacityOf(s0)).toBeGreaterThan(opacityOf(s85));
    expect(opacityOf(s0)).toBeGreaterThan(opacityOf(s1));
  });

  it("handles NaN and out-of-range heights safely", () => {
    for (const h of [Number.NaN, -5, 5, Infinity, -Infinity]) {
      const s = shadow(h);
      expect(Number.isFinite(scaleOf(s))).toBe(true);
      expect(Number.isFinite(opacityOf(s))).toBe(true);
      expect(opacityOf(s)).toBeGreaterThanOrEqual(0);
      expect(opacityOf(s)).toBeLessThanOrEqual(1);
    }
    expect(scaleOf(shadow(-5))).toBeLessThanOrEqual(scaleOf(shadow(0)) + EPS);
    expect(opacityOf(shadow(5))).toBeLessThanOrEqual(opacityOf(shadow(0)) + EPS);
  });
});

/** Single place that knows the actorElevationForClip argument shape (positional booleans). */
function elev(clip: string, o: AnyRec = {}): number {
  return actorElevationForClip(clip, !!o.flipActive, !!o.hopActive, o.demoElevation);
}

describe("fix19: actorElevationForClip", () => {
  it("is 0 for a normal idle clip", () => {
    expect(elev("idle")).toBe(0);
  });
  it("lifts for flipActive", () => {
    expect(elev("idle", { flipActive: true })).toBeGreaterThan(0);
  });
  it("lifts for hopActive", () => {
    expect(elev("idle", { hopActive: true })).toBeGreaterThan(0);
  });
  it("lifts for hero-hover", () => {
    expect(elev("hero-hover")).toBeGreaterThan(0);
  });
  it("lifts for demoElevation", () => {
    expect(elev("idle", { demoElevation: 0.85 })).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ */
/* fix19: cat clips                                                    */
/* ------------------------------------------------------------------ */

/** Single place that knows the catClipForMode argument shape (positional booleans). */
function clipFor(mode: string, o: AnyRec = {}): string {
  return catClipForMode(mode as Parameters<typeof catClipForMode>[0], !!o.sleeping, !!o.inCall);
}

describe("fix19: catClipForMode", () => {
  const expected: Record<string, string> = {
    wander: "walk",
    follow: "trot",
    trot: "trot",
    sit: "sit",
    groom: "groom",
    pounce: "pounce",
    chase: "chase",
  };

  for (const [mode, clip] of Object.entries(expected)) {
    it(`maps ${mode} -> ${clip}`, () => {
      expect(clipFor(mode)).toBe(clip);
    });
  }

  it("forces sleep when sleeping, whatever the mode", () => {
    for (const mode of Object.keys(expected)) {
      expect(clipFor(mode, { sleeping: true })).toBe("sleep");
    }
  });

  it("forces sit when inCall is true", () => {
    for (const mode of Object.keys(expected)) {
      expect(clipFor(mode, { inCall: true })).toBe("sit");
    }
  });
});

/* ------------------------------------------------------------------ */
/* fix19: stepCatBehavior (signature, ball chase / pounce, smoothness) */
/* ------------------------------------------------------------------ */

const makeCat = (o: AnyRec = {}): Cat =>
  ({
    x: 0.3,
    y: 0.8,
    facing: 1,
    mode: "wander",
    targetX: 0.3,
    targetY: 0.8,
    modeUntil: 0,
    ...o,
  }) as unknown as Cat;

describe("fix19: stepCatBehavior", () => {
  it("returns an unchanged copy for NaN / invalid dt", () => {
    const cat = makeCat({ mode: "sit", modeUntil: 1_000_000 });
    for (const dt of [Number.NaN, Infinity, -Infinity]) {
      const next = stepCatBehavior(cat, 0.7, 0.76, 1000, dt, false);
      expect(next).toEqual(cat);
      expect(next).not.toBe(cat);
      expect(Number.isNaN((next as AnyRec).x)).toBe(false);
    }
  });

  it("chases the ball when far from it, facing it (right)", () => {
    const cat = makeCat({ x: 0.3, y: 0.8, facing: -1 });
    const next = stepCatBehavior(cat, 0.86, 0.8, 1000, DT, false, { x: 0.6, y: 0.8 }) as AnyRec;
    expect(next.mode).toBe("chase");
    expect(next.facing).toBe(1);
    expect(next.x).toBeGreaterThan(0.3);
  });

  it("chases the ball facing left when the ball is to the left", () => {
    const cat = makeCat({ x: 0.7, y: 0.8, facing: 1 });
    const next = stepCatBehavior(cat, 0.15, 0.8, 1000, DT, false, { x: 0.4, y: 0.8 }) as AnyRec;
    expect(next.mode).toBe("chase");
    expect(next.facing).toBe(-1);
    expect(next.x).toBeLessThan(0.7);
  });

  it("pounces when close to the ball, facing it", () => {
    const right = stepCatBehavior(makeCat({ x: 0.4, facing: -1 }), 0.86, 0.8, 1000, DT, false, {
      x: 0.4005,
      y: 0.8,
    }) as AnyRec;
    expect(right.mode).toBe("pounce");
    expect(right.facing).toBe(1);
    expect(right.modeUntil).toBeGreaterThan(1000);

    const left = stepCatBehavior(makeCat({ x: 0.4, facing: 1 }), 0.86, 0.8, 1000, DT, false, {
      x: 0.3995,
      y: 0.8,
    }) as AnyRec;
    expect(left.mode).toBe("pounce");
    expect(left.facing).toBe(-1);
  });

  it("sleeping: sits without moving once at the spot beside the actor", () => {
    const actorX = 0.6;
    const actorY = 0.74;
    const tx = actorX - (0.23 + 0.0475 + 0.03);
    const ty = actorY + 0.02;
    const cat = makeCat({ x: tx, y: ty, mode: "wander" });
    const next = stepCatBehavior(cat, actorX, actorY, 1000, DT, true) as AnyRec;
    expect(next.mode).toBe("sit");
    expect(next.x).toBe(tx);
    expect(next.y).toBe(ty);
    expect(next.modeUntil).toBe(2000);
  });

  it("sleeping: follows toward the spot when elsewhere", () => {
    const cat = makeCat({ x: 0.2, y: 0.7, mode: "wander" });
    const next = stepCatBehavior(cat, 0.7, 0.75, 1000, DT, true) as AnyRec;
    expect(next.mode).toBe("follow");
    expect(next.x).toBeGreaterThan(0.2);
  });

  it("never teleports and stays in bounds, even when starting inside the actor footprint", () => {
    let cat = makeCat({ x: 0.5, y: 0.76, mode: "sit", modeUntil: 10_000_000 }) as AnyRec;
    let now = 1000;
    for (let i = 0; i < 240; i++) {
      now += 1000 / 30;
      const prev = cat;
      cat = stepCatBehavior(cat as Cat, 0.5, 0.76, now, DT, false) as AnyRec;
      expect(Math.abs(cat.x - prev.x)).toBeLessThanOrEqual(0.012);
      expect(Math.abs(cat.y - prev.y)).toBeLessThanOrEqual(0.012);
      expect(cat.x).toBeGreaterThanOrEqual(0.12 - EPS);
      expect(cat.x).toBeLessThanOrEqual(0.88 + EPS);
      expect(cat.y).toBeGreaterThanOrEqual(0.64 - EPS);
      expect(cat.y).toBeLessThanOrEqual(0.88 + EPS);
    }
    // After steering it should have left the awake footprint.
    expect(Math.abs(cat.x - 0.5)).toBeGreaterThanOrEqual(actorFootprintHalfWidth(false));
  });
});
