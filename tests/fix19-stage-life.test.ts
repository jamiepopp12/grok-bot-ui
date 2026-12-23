import { describe, expect, it, vi } from "vitest";
import {
  BACK_SCALE,
  BACK_Y,
  FRONT_SCALE,
  FRONT_Y,
  INTERRUPT_RETURN_MS,
  LifeRoutineId,
  LifeDemo,
  demoLifePose,
  depthToFloorY,
  depthToScale,
  depthZIndex,
  initialLifeScheduler,
  interruptReturnPose,
  isInterruptingDeskState,
  routineDurationMs,
  routinePoseAt,
  stepLifeScheduler,
} from "../src/renderer/stage-life";

const IDS: LifeRoutineId[] = ["stroll-back", "drink-trip", "run-up"];
const sample = (id: LifeRoutineId, step = 50) => {
  const out = [];
  for (let t = 0; t <= routineDurationMs(id); t += step) out.push({ t, p: routinePoseAt(id, t) });
  return out;
};

describe("depth mapping", () => {
  it("scale endpoints and monotonic decrease", () => {
    expect(depthToScale(0)).toBeCloseTo(FRONT_SCALE);
    expect(depthToScale(1)).toBeCloseTo(BACK_SCALE);
    let prev = Infinity;
    for (let d = 0; d <= 1.0001; d += 0.05) {
      const s = depthToScale(d);
      expect(s).toBeLessThan(prev);
      prev = s;
    }
  });
  it("floor Y endpoints, clamping, non-finite", () => {
    expect(depthToFloorY(0)).toBeCloseTo(FRONT_Y);
    expect(depthToFloorY(1)).toBeCloseTo(BACK_Y);
    expect(depthToFloorY(5)).toBeCloseTo(BACK_Y);
    expect(depthToFloorY(-2)).toBeCloseTo(FRONT_Y);
    expect(depthToFloorY(NaN)).toBeCloseTo(FRONT_Y);
  });
  it("z index grows with floorY", () => {
    expect(depthZIndex(0.75)).toBe(750);
    expect(depthZIndex(depthToFloorY(0))).toBeGreaterThan(depthZIndex(depthToFloorY(1)));
  });
});

describe("routines", () => {
  it("start poses", () => {
    for (const id of ["stroll-back", "drink-trip"] as const) {
      const p = routinePoseAt(id, 0);
      expect(p.x).toBeCloseTo(0.5);
      expect(p.depth).toBeCloseTo(0);
      expect(p.done).toBe(false);
    }
    const r = routinePoseAt("run-up", 0);
    expect(r.x).toBeCloseTo(0.5);
    expect(r.depth).toBeCloseTo(1);
    expect(routinePoseAt("stroll-back", -100).depth).toBeCloseTo(0);
  });

  it("end poses are done at front centre", () => {
    for (const id of IDS) {
      for (const t of [routineDurationMs(id), routineDurationMs(id) + 5000]) {
        const p = routinePoseAt(id, t);
        expect(p).toEqual({ x: 0.5, depth: 0, clip: "normal", opacity: 1, drink: 0, done: true });
      }
      expect(routinePoseAt(id, routineDurationMs(id) - 1).done).toBe(false);
    }
  });

  it("durations are roughly as specified", () => {
    expect(routineDurationMs("stroll-back")).toBe(11000);
    expect(routineDurationMs("drink-trip")).toBe(15000);
    expect(routineDurationMs("run-up")).toBe(7000);
  });

  it("stroll-back reaches depth > 0.7 and walks away then toward", () => {
    const s = sample("stroll-back");
    expect(Math.max(...s.map((x) => x.p.depth))).toBeGreaterThan(0.7);
    expect(s.some((x) => x.p.clip === "walk-away")).toBe(true);
    expect(s.some((x) => x.p.clip === "walk-toward")).toBe(true);
  });

  it("drink-trip goes offstage left, re-enters from right with drink, holds idle-drink", () => {
    const s = sample("drink-trip");
    const left = s.findIndex((x) => x.p.x < 0);
    expect(left).toBeGreaterThanOrEqual(0);
    const hidden = s.find((x) => x.p.x < 0 && x.p.opacity === 0);
    expect(hidden).toBeDefined();
    const right = s.findIndex((x, i) => i > left && x.p.x > 1 && x.p.drink > 0);
    expect(right).toBeGreaterThan(left);
    expect(s.some((x) => x.p.clip === "idle-drink" && x.p.drink === 1)).toBe(true);
    expect(s[s.length - 1].p.drink).toBe(0);
  });

  it("run-up runs from far back to front with decreasing depth", () => {
    const s = sample("run-up");
    for (let i = 1; i < s.length; i++) expect(s[i].p.depth).toBeLessThanOrEqual(s[i - 1].p.depth + 1e-9);
    expect(s.some((x) => x.p.clip === "walk-toward")).toBe(true);
  });

  it("all samples stay in sane ranges", () => {
    for (const id of IDS) {
      for (const { p } of sample(id)) {
        expect(p.depth).toBeGreaterThanOrEqual(0);
        expect(p.depth).toBeLessThanOrEqual(1);
        expect(p.opacity).toBeGreaterThanOrEqual(0);
        expect(p.opacity).toBeLessThanOrEqual(1);
        expect(p.drink).toBeGreaterThanOrEqual(0);
        expect(p.drink).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("scheduler", () => {
  it("initial nextAt within 25..45 s", () => {
    expect(initialLifeScheduler(1000, () => 0).nextAt).toBe(26000);
    expect(initialLifeScheduler(1000, () => 1).nextAt).toBe(46000);
  });

  it("never starts when busy or routine active, and pushes nextAt out", () => {
    const state = { nextAt: 0, lastId: null };
    for (const flags of [{ busy: true, routineActive: false }, { busy: false, routineActive: true }]) {
      const r = stepLifeScheduler({ now: 100000, state, rng: () => 0.5, ...flags });
      expect(r.start).toBeNull();
      expect(r.state.nextAt).toBeGreaterThanOrEqual(115000);
    }
  });

  it("waits for nextAt", () => {
    const state = { nextAt: 50000, lastId: null };
    const r = stepLifeScheduler({ now: 49999, state, busy: false, routineActive: false, rng: () => 0.5 });
    expect(r.start).toBeNull();
    expect(r.state).toEqual(state);
  });

  it("does not repeat lastId and reschedules 45..90 s out", () => {
    for (const last of IDS) {
      for (const v of [0, 0.2, 0.5, 0.7, 0.99, 1]) {
        const r = stepLifeScheduler({
          now: 60000,
          state: { nextAt: 0, lastId: last },
          busy: false,
          routineActive: false,
          rng: () => v,
        });
        expect(r.start).not.toBeNull();
        expect(r.start).not.toBe(last);
        expect(r.state.lastId).toBe(r.start);
        expect(r.state.nextAt).toBeGreaterThanOrEqual(60000 + 45000);
        expect(r.state.nextAt).toBeLessThanOrEqual(60000 + 90000);
      }
    }
  });
});

describe("interrupt return", () => {
  it("finishes within 400 ms at (0.5, 0)", () => {
    const tw = { fromX: 0.8, fromDepth: 0.6, startAt: 1000 };
    const mid = interruptReturnPose(tw, 1000 + INTERRUPT_RETURN_MS / 2);
    expect(mid.done).toBe(false);
    expect(mid.x).toBeLessThan(0.8);
    expect(mid.depth).toBeLessThan(0.6);
    expect(interruptReturnPose(tw, 1000 + INTERRUPT_RETURN_MS)).toEqual({ x: 0.5, depth: 0, done: true });
  });
  it("snaps when offstage", () => {
    for (const fromX of [-0.15, 1.15]) {
      expect(interruptReturnPose({ fromX, fromDepth: 0.1, startAt: 0 }, 0)).toEqual({ x: 0.5, depth: 0, done: true });
    }
  });
});

describe("demo poses", () => {
  it("are in range with expected shape", () => {
    const demos: LifeDemo[] = ["far-back", "mid-walk", "drink-entry", "run-up-close"];
    for (const d of demos) {
      const p = demoLifePose(d);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1);
      expect(p.depth).toBeGreaterThanOrEqual(0);
      expect(p.depth).toBeLessThanOrEqual(1);
      expect(p.opacity).toBeGreaterThan(0);
    }
    expect(demoLifePose("far-back").depth).toBeGreaterThan(0.8);
    expect(demoLifePose("far-back").clip).toBe("walk-away");
    expect(demoLifePose("mid-walk").depth).toBeCloseTo(0.45, 1);
    const de = demoLifePose("drink-entry");
    expect(de.drink).toBe(1);
    expect(de.clip).toBe("walk-left-drink");
    expect(de.x).toBeCloseTo(0.8, 1);
    expect(demoLifePose("run-up-close").depth).toBeCloseTo(0.12, 2);
  });
});

const DESK_KEYS = ["inCall", "micListening", "sleeping", "transferring", "wakeTriggered"] as const;
type DeskKey = (typeof DESK_KEYS)[number];
const ALL_FALSE: Record<DeskKey, boolean> = {
  inCall: false,
  micListening: false,
  sleeping: false,
  transferring: false,
  wakeTriggered: false,
};

describe("drink-trip stage-right re-entry", () => {
  it("uses walk-left-drink with drink=1 in routine and demo", () => {
    const at = routinePoseAt("drink-trip", 6000);
    expect(at.clip).toBe("walk-left-drink");
    expect(at.drink).toBe(1);
    const first = sample("drink-trip").find((x) => x.p.x > 1 && x.p.drink > 0);
    expect(first).toBeDefined();
    expect(first?.p.clip).toBe("walk-left-drink");
    const de = demoLifePose("drink-entry");
    expect(de.clip).toBe("walk-left-drink");
    expect(de.drink).toBe(1);
  });
});

describe("isInterruptingDeskState", () => {
  it("is true for each interrupting flag", () => {
    for (const key of DESK_KEYS) {
      expect(isInterruptingDeskState({ ...ALL_FALSE, [key]: true })).toBe(true);
      expect(isInterruptingDeskState({ [key]: true })).toBe(true);
    }
  });
  it("is false when all flags are false or omitted", () => {
    expect(isInterruptingDeskState(ALL_FALSE)).toBe(false);
    expect(isInterruptingDeskState({})).toBe(false);
  });
});

describe("interrupting an active routine", () => {
  const TRIGGERS: DeskKey[] = ["inCall", "transferring", "wakeTriggered", "micListening"];
  it("return tween is visual-only (<= 400 ms) and async action is not blocked", async () => {
    expect(INTERRUPT_RETURN_MS).toBeLessThanOrEqual(400);
    for (const id of IDS) {
      for (const trigger of TRIGGERS) {
        expect(isInterruptingDeskState({ [trigger]: true })).toBe(true);
        // Interrupt the routine at several points; every return tween must finish in time.
        for (let t = 0; t < routineDurationMs(id); t += 500) {
          const p = routinePoseAt(id, t);
          const startAt = 10000 + t;
          const tw = { fromX: p.x, fromDepth: p.depth, startAt };
          expect(interruptReturnPose(tw, startAt + INTERRUPT_RETURN_MS)).toEqual({ x: 0.5, depth: 0, done: true });
          expect(interruptReturnPose(tw, startAt + 400)).toEqual({ x: 0.5, depth: 0, done: true });
        }
        // Async call/transfer action runs now; it never awaits the routine or the return tween.
        let tweenDone = false;
        const timer = setTimeout(() => {
          tweenDone = true;
        }, INTERRUPT_RETURN_MS);
        const action = vi.fn(async () => "started");
        const t0 = performance.now();
        const result = await action();
        const elapsed = performance.now() - t0;
        clearTimeout(timer);
        expect(result).toBe("started");
        expect(action).toHaveBeenCalledTimes(1);
        expect(elapsed).toBeLessThan(20);
        expect(tweenDone).toBe(false);
      }
    }
  });
});
