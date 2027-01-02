import { describe, expect, it } from "vitest";
import {
  CLIP_POSES,
  nextTransition,
  playableSequence,
  sequenceDurationMs,
  transitionSequence,
  type StagePose,
  type TransitionEvent,
} from "../src/secretary/stage-visuals";

const EVENTS: TransitionEvent[] = ["doze-sleep", "doze-wake", "mute", "unmute"];
const BOOLS = [false, true];

/** Pose the avatar is in just before the event's first clip, and just after its last clip. */
const POSE_BEFORE: Record<TransitionEvent, StagePose> = {
  "doze-sleep": "stand",
  "doze-wake": "lie",
  mute: "stand",
  unmute: "lie",
};
const POSE_AFTER: Record<TransitionEvent, StagePose> = {
  "doze-sleep": "lie",
  "doze-wake": "stand",
  mute: "lie",
  unmute: "stand",
};

const joins = (a: string, b: string) => CLIP_POSES[a].end === CLIP_POSES[b].start;

describe("nextTransition", () => {
  it("doze falling asleep plays lie-down, then the sleep loop takes over", () => {
    expect(nextTransition({ event: "doze-sleep", asleep: false, muted: false })).toEqual(["lie-down"]);
  });

  it("doze falling asleep plays nothing when already lying or muted (sleep clip already showing)", () => {
    expect(nextTransition({ event: "doze-sleep", asleep: true, muted: false })).toEqual([]);
    expect(nextTransition({ event: "doze-sleep", asleep: false, muted: true })).toEqual([]);
  });

  it("doze wake from sleep plays get-up then wave", () => {
    expect(nextTransition({ event: "doze-wake", asleep: true, muted: false })).toEqual(["get-up", "wave"]);
  });

  it("doze wake plays nothing when not asleep, or when muted (stays lying)", () => {
    expect(nextTransition({ event: "doze-wake", asleep: false, muted: false })).toEqual([]);
    expect(nextTransition({ event: "doze-wake", asleep: true, muted: true })).toEqual([]);
  });

  it("mute while awake plays salute, lie-down, sleep", () => {
    expect(nextTransition({ event: "mute", asleep: false, muted: true })).toEqual(["salute", "lie-down", "sleep"]);
  });

  it("mute while already asleep plays nothing (no stand-up pop)", () => {
    expect(nextTransition({ event: "mute", asleep: true, muted: true })).toEqual([]);
  });

  it("unmute plays get-up then thumbsup, both from awake-muted and from doze sleep", () => {
    expect(nextTransition({ event: "unmute", asleep: false, muted: false })).toEqual(["get-up", "thumbsup"]);
    expect(nextTransition({ event: "unmute", asleep: true, muted: false })).toEqual(["get-up", "thumbsup"]);
  });

  it("matches the named transition sequences", () => {
    expect(nextTransition({ event: "mute", asleep: false, muted: true })).toEqual(transitionSequence("mute"));
    expect(nextTransition({ event: "unmute", asleep: false, muted: false })).toEqual(transitionSequence("unmute"));
    expect(nextTransition({ event: "doze-wake", asleep: true, muted: false })).toEqual(transitionSequence("wake"));
  });
});

describe("pose compatibility", () => {
  it("every clip used by a sequence has a known pose entry", () => {
    for (const kind of ["mute", "unmute", "wake"] as const) {
      for (const id of transitionSequence(kind)) expect(CLIP_POSES[id], id).toBeDefined();
    }
    expect(CLIP_POSES["lie-down"]).toBeDefined();
  });

  it("endpoint table matches the authored clips", () => {
    expect(CLIP_POSES.sleep).toEqual({ start: "lie", end: "lie" });
    expect(CLIP_POSES["lie-down"]).toEqual({ start: "stand", end: "lie" });
    expect(CLIP_POSES["get-up"]).toEqual({ start: "lie", end: "stand" });
    for (const id of ["idle", "salute", "thumbsup", "wave"]) expect(CLIP_POSES[id]).toEqual({ start: "stand", end: "stand" });
  });

  it("every non-empty sequence starts in the current pose, chains cleanly and ends in the expected pose", () => {
    for (const event of EVENTS) {
      for (const asleep of BOOLS) {
        for (const muted of BOOLS) {
          const clips = nextTransition({ event, asleep, muted });
          if (!clips.length) continue;
          const label = `${event} asleep=${asleep} muted=${muted}`;
          expect(CLIP_POSES[clips[0]].start, `${label}: first clip`).toBe(POSE_BEFORE[event]);
          for (let i = 0; i + 1 < clips.length; i++) {
            expect(joins(clips[i], clips[i + 1]), `${label}: ${clips[i]} -> ${clips[i + 1]}`).toBe(true);
          }
          expect(CLIP_POSES[clips[clips.length - 1]].end, `${label}: last clip`).toBe(POSE_AFTER[event]);
        }
      }
    }
  });

  it("sequences that end lying hand off to the looping sleep clip in the same pose", () => {
    for (const [event, asleep, muted] of [
      ["mute", false, true],
      ["doze-sleep", false, false],
    ] as const) {
      const clips = nextTransition({ event, asleep, muted });
      expect(CLIP_POSES[clips[clips.length - 1]].end).toBe(CLIP_POSES.sleep.start);
    }
  });

  it("the table catches a broken sequence", () => {
    expect(joins("salute", "get-up")).toBe(false);
    expect(joins("lie-down", "wave")).toBe(false);
    expect(joins("sleep", "wave")).toBe(false);
  });
});

describe("sequenceDurationMs / playableSequence", () => {
  it("sums every clip in the sequence, with a fallback for unknown durations", () => {
    const d = { salute: 1000, "lie-down": 2000, sleep: 3000 };
    expect(sequenceDurationMs(["salute", "lie-down", "sleep"], d)).toBe(6000);
    expect(sequenceDurationMs(["salute", "mystery"], d, 500)).toBe(1500);
    expect(sequenceDurationMs([], d)).toBe(0);
  });

  it("a safety timeout from the whole sequence exceeds the current clip alone", () => {
    const d = { salute: 1000, "lie-down": 2000, sleep: 3000 };
    const clips = transitionSequence("mute");
    expect(sequenceDurationMs(clips, d)).toBeGreaterThan(sequenceDurationMs(clips.slice(0, 1), d));
  });

  it("drops clips missing from the manifest but keeps order", () => {
    expect(playableSequence(["get-up", "wave"], new Set(["wave"]))).toEqual(["wave"]);
    expect(playableSequence(["get-up", "wave"], new Set(["wave", "get-up"]))).toEqual(["get-up", "wave"]);
  });
});
