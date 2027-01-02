import { describe, expect, it } from "vitest";
import { createLiveBotTracker } from "../src/secretary/live-bot";
import { justVerifiedBot, settleRemainingMs, TRANSFER_SETTLE_MS } from "../src/secretary/transfer-stage";

const base = { jobEndedAt: 10_000, stickyBotId: "homer", verifiedBotId: "homer", now: 11_000 };

describe("fix39 transfer stage", () => {
  it("keeps the verified bot right after a successful job", () => {
    expect(justVerifiedBot({ ...base, windowMs: 6000 })).toBe("homer");
  });

  it("never qualifies without the success marker (failed job)", () => {
    expect(justVerifiedBot({ ...base, jobEndedAt: 0, windowMs: 6000 })).toBeNull();
    expect(settleRemainingMs({ ...base, jobEndedAt: 0 })).toBe(0);
  });

  it("needs the sticky bot to be the verified bot", () => {
    expect(justVerifiedBot({ ...base, stickyBotId: "marge", windowMs: 6000 })).toBeNull();
    expect(justVerifiedBot({ ...base, stickyBotId: null, windowMs: 6000 })).toBeNull();
    expect(justVerifiedBot({ ...base, verifiedBotId: null, windowMs: 6000 })).toBeNull();
  });

  it("expires at the end of the window", () => {
    expect(justVerifiedBot({ ...base, now: 15_999, windowMs: 6000 })).toBe("homer");
    expect(justVerifiedBot({ ...base, now: 16_000, windowMs: 6000 })).toBeNull();
  });

  it("settle window counts down and then lets the reset run", () => {
    expect(settleRemainingMs(base)).toBe(TRANSFER_SETTLE_MS - 1000);
    expect(settleRemainingMs({ ...base, now: 10_000 + TRANSFER_SETTLE_MS })).toBe(0);
  });

  it("the live bot tracker exposes the same helpers", () => {
    const tracker = createLiveBotTracker();
    expect(tracker.recentVerified(base, 6000)).toBe("homer");
    expect(tracker.settleRemaining(base)).toBe(TRANSFER_SETTLE_MS - 1000);
  });
});
