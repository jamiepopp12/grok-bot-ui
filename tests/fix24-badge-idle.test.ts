// @vitest-environment node
import { describe, expect, it } from "vitest";
import { deriveDeskView } from "../src/secretary/presence";
import type { GrokCallStatus } from "../src/secretary/call-signals";

const base = {
  status: "idle" as GrokCallStatus,
  job: null,
  confirmedBotId: "popp-bot",
  avatarName: undefined as string | undefined,
  dozing: false,
  grokTalking: false,
  micTalking: false,
  reaction: null,
};

describe("fix24: badge never reads Live when idle", () => {
  it("idle + other bot (awake) shows Idle, not Live", () => {
    const view = deriveDeskView({
      ...base,
      status: "idle",
      confirmedBotId: "homer",
      avatarName: "Homer",
      dozing: false,
    });
    expect(view.badge.id).not.toBe("live");
    expect(view.badge.label).not.toContain("Live");
    expect(view.badge.id).toBe("idle");
    expect(view.badge.label).toBe("Idle");
  });

  it("idle + other bot (dozing) shows Sleeping", () => {
    const view = deriveDeskView({
      ...base,
      status: "idle",
      confirmedBotId: "homer",
      avatarName: "Homer",
      dozing: true,
    });
    expect(view.badge.id).toBe("sleeping");
    expect(view.badge.label).toBe("Sleeping");
  });

  it("idle + popp-bot is unchanged", () => {
    const view = deriveDeskView({ ...base, status: "idle", confirmedBotId: "popp-bot" });
    expect(view.badge.id).toBe("idle");
    expect(view.badge.label).toBe("Idle");
  });

  it("live + other bot still reads Live · Homer", () => {
    const view = deriveDeskView({
      ...base,
      status: "live",
      confirmedBotId: "homer",
      avatarName: "Homer",
    });
    expect(view.badge.id).toBe("live");
    expect(view.badge.label).toBe("Live · Homer");
  });

  it("live + other bot with a hangup job still reads Live · Homer", () => {
    const view = deriveDeskView({
      ...base,
      status: "live",
      confirmedBotId: "homer",
      avatarName: "Homer",
      job: { kind: "hangup", step: "hanging up" },
    });
    expect(view.badge.id).toBe("live");
    expect(view.badge.label).toBe("Live · Homer");
  });

  it("muted + other bot still reads Muted · Homer", () => {
    const view = deriveDeskView({
      ...base,
      status: "muted",
      confirmedBotId: "homer",
      avatarName: "Homer",
    });
    expect(view.badge.id).toBe("muted");
    expect(view.badge.label).toBe("Muted · Homer");
  });

  it("avatarBotId stays homer when idle with confirmedBotId homer", () => {
    const view = deriveDeskView({
      ...base,
      status: "idle",
      confirmedBotId: "homer",
      avatarName: "Homer",
    });
    expect(view.avatarBotId).toBe("homer");
  });
});
