import { describe, it, expect } from "vitest";
import {
  ballPlayPose,
  ballLandSec,
  clipToStage,
  type BallPlayClip,
  type BallPlayOpts,
} from "../src/secretary/ball-play";
import {
  ANCHOR_FPS,
  PICKUP_HAND,
  PICKUP_GRAB_FRAME,
  PICKUP_RELEASE_FRAME,
  KICK_CONTACT_FRAME,
} from "../src/secretary/ball-anchors";

const BASE: BallPlayOpts = { actorX: 0.5, actorY: 0.75, dir: 1 };

describe("fix30 ball play", () => {
  it("clip centre maps to stage centre for any aspect", () => {
    for (const a of [0.6, 1, 1.4]) {
      const p = clipToStage(0.5, 0.5, a);
      expect(p.x).toBeCloseTo(0.5, 9);
      expect(p.y).toBeCloseTo(0.5, 9);
    }
  });

  it("held phase follows the hand", () => {
    const aspect = 1.4;
    const frame = Math.floor((PICKUP_GRAB_FRAME + PICKUP_RELEASE_FRAME) / 2);
    const pose = ballPlayPose("pickup-and-throw", frame / ANCHOR_FPS, { ...BASE, stageAspect: aspect });
    const h = PICKUP_HAND[frame];
    const m = clipToStage(h[0], h[1], aspect);
    expect(pose.phase).toBe("held");
    expect(pose.x).toBeCloseTo(m.x, 6);
    expect(pose.y).toBeCloseTo(m.y, 6);
  });

  it("kick ball at contact is at the mapped boot sole", () => {
    const aspect = 1.4;
    const pose = ballPlayPose("kick", KICK_CONTACT_FRAME / ANCHOR_FPS, { ...BASE, stageAspect: aspect });
    const m = clipToStage(473 / 640, 369 / 640, aspect);
    expect(KICK_CONTACT_FRAME).toBe(41);
    expect(pose.x).toBeCloseTo(m.x, 6);
    expect(pose.y).toBeCloseTo(m.y, 6);
  });

  it("flight goes right regardless of opts.dir", () => {
    const a = ballPlayPose("kick", 5, { ...BASE, dir: 1 });
    const b = ballPlayPose("kick", 5, { ...BASE, dir: -1 });
    expect(b.x).toBeCloseTo(a.x, 9);
    expect(a.x).toBeGreaterThan(0.5);
  });

  for (const clip of ["pickup-and-throw", "kick"] as BallPlayClip[]) {
    it(`continuity at aspect 1.4: ${clip}`, () => {
      const o: BallPlayOpts = { ...BASE, stageAspect: 1.4 };
      const land = ballLandSec(clip, o);
      const withBat: BallPlayOpts = { ...o, catBatAtSec: land + 0.5 };
      // Sample at 30 Hz: the continuity limit (0.03 stage units) is per 1/30 s.
      const n = Math.ceil((land + 2) * 30);
      let prev = ballPlayPose(clip, 0, withBat);
      let maxJump = 0;
      for (let k = 1; k <= n; k++) {
        const p = ballPlayPose(clip, k / 30, withBat);
        maxJump = Math.max(maxJump, Math.hypot(p.x - prev.x, p.y - prev.y));
        prev = p;
      }
      expect(maxJump).toBeLessThanOrEqual(0.03);
    });
  }
});
