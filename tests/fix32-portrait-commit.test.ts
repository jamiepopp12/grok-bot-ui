import { describe, expect, it } from "vitest";
import { resolveCommittedTarget, shouldHoldPortrait } from "../src/renderer/portrait-commit";

const POPP = "popp-bot";

describe("fix32 portrait commit", () => {
  it("shows popp-bot while the job runs once a transfer to popp-bot is committed", () => {
    expect(shouldHoldPortrait({ jobActive: true, targetBotId: POPP, shownBotId: "claude", transferCommitted: true })).toBe(false);
    expect(resolveCommittedTarget({ viewTargetBotId: "claude", committedBotId: POPP, failedRestoreBotId: null })).toBe(POPP);
  });

  it("still holds the previous bot for unrelated job gaps (no flicker)", () => {
    expect(shouldHoldPortrait({ jobActive: true, targetBotId: POPP, shownBotId: "claude", transferCommitted: false })).toBe(true);
  });

  it("does not hold when no job is running or Popp Bot is already shown", () => {
    expect(shouldHoldPortrait({ jobActive: false, targetBotId: POPP, shownBotId: "claude", transferCommitted: false })).toBe(false);
    expect(shouldHoldPortrait({ jobActive: true, targetBotId: POPP, shownBotId: POPP, transferCommitted: false })).toBe(false);
  });

  it("restores the prior bot when the transfer fails", () => {
    expect(resolveCommittedTarget({ viewTargetBotId: POPP, committedBotId: null, failedRestoreBotId: "claude" })).toBe("claude");
  });

  it("falls back to the view target with no commit or restore", () => {
    expect(resolveCommittedTarget({ viewTargetBotId: "homer", committedBotId: null, failedRestoreBotId: null })).toBe("homer");
  });
});
