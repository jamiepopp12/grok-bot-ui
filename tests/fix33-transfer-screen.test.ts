import { describe, expect, it } from "vitest";
import { deriveDeskView } from "../src/secretary/presence";
import { resolveCommittedTarget, shouldHoldPortrait } from "../src/renderer/portrait-commit";
import { DEFAULT_NOTICE_TTL_MS, clearErrorsOnStatusChange, createNotice, pruneNotices } from "../src/secretary/notices";

const base = {
  status: "idle" as const,
  job: null,
  confirmedBotId: "popp-bot",
  dozing: false,
  grokTalking: false,
  micTalking: false,
  reaction: null,
};

describe("fix33 badge during a transfer", () => {
  it("never reads Idle while a transfer job is in flight", () => {
    const view = deriveDeskView({ ...base, job: { kind: "transfer", targetBotId: "claude", targetName: "Claude", step: "ending" } });
    expect(view.badge.id).toBe("live");
    expect(view.badge.label).toBe("Transferring · Claude");
  });

  it("does not read Idle when only the phase says transferring", () => {
    const view = deriveDeskView({ ...base, phase: "transferring" });
    expect(view.badge.label).toBe("Transferring…");
    expect(view.badge.id).not.toBe("idle");
  });

  it("shows a calling badge while a wake job is in flight", () => {
    const view = deriveDeskView({ ...base, job: { kind: "wake", targetBotId: "claude", targetName: "Claude", step: "start" } });
    expect(view.badge.label).toBe("Calling · Claude");
  });

  it("still reads Idle / Sleeping when nothing is in flight", () => {
    expect(deriveDeskView({ ...base, phase: "idle" }).badge.label).toBe("Idle");
    expect(deriveDeskView({ ...base, dozing: true }).badge.label).toBe("Sleeping");
    // A hang-up job is not a transfer: no in-flight badge.
    expect(deriveDeskView({ ...base, job: { kind: "hangup", step: "end" } }).badge.label).toBe("Idle");
  });

  it("keeps the existing live and muted badges", () => {
    expect(deriveDeskView({ ...base, status: "live", confirmedBotId: "claude", avatarName: "Claude" }).badge.label).toBe("Live · Claude");
    expect(deriveDeskView({ ...base, status: "muted" }).badge.id).toBe("muted");
  });
});

describe("fix33 receiving bot shows at once", () => {
  it("a transfer job target wins in the same render", () => {
    expect(resolveCommittedTarget({ viewTargetBotId: "popp-bot", committedBotId: null, failedRestoreBotId: null, jobTargetBotId: "claude" })).toBe("claude");
    expect(resolveCommittedTarget({ viewTargetBotId: "popp-bot", committedBotId: null, failedRestoreBotId: "popp-bot", jobTargetBotId: "claude" })).toBe("claude");
  });

  it("keeps the old resolution without a job", () => {
    expect(resolveCommittedTarget({ viewTargetBotId: "popp-bot", committedBotId: "claude", failedRestoreBotId: null })).toBe("claude");
    expect(resolveCommittedTarget({ viewTargetBotId: "claude", committedBotId: null, failedRestoreBotId: "popp-bot" })).toBe("popp-bot");
    expect(resolveCommittedTarget({ viewTargetBotId: "claude", committedBotId: null, failedRestoreBotId: null })).toBe("claude");
  });

  it("a committed transfer releases the hold, an idle-gap job still holds the other bot", () => {
    const held = { jobActive: true, targetBotId: "popp-bot", shownBotId: "claude", transferCommitted: false };
    expect(shouldHoldPortrait(held)).toBe(true);
    expect(shouldHoldPortrait({ ...held, transferCommitted: true })).toBe(false);
  });
});

describe("fix33 error toasts", () => {
  it("expires on its own after the TTL", () => {
    const notice = createNotice("Couldn't start call", "error", 1_000);
    expect(pruneNotices([notice], 1_000 + DEFAULT_NOTICE_TTL_MS - 1)).toHaveLength(1);
    expect(pruneNotices([notice], 1_000 + DEFAULT_NOTICE_TTL_MS)).toHaveLength(0);
  });

  it("clears when the call comes up and keeps info toasts", () => {
    const error = createNotice("Couldn't start call", "error", 0);
    const info = createNotice("Muted", "info", 0);
    expect(clearErrorsOnStatusChange([error, info], "idle", "live")).toEqual([info]);
    expect(clearErrorsOnStatusChange([error, info], "live", "idle")).toEqual([error, info]);
  });
});
