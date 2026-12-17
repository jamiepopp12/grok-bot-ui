import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { promoteUnknownCall } from "../src/secretary/call-signals";
import { driveCall, type UiaPort } from "../src/secretary/drive";
import { grokNeedsMaximize, HANDOFF_MS, maximizedCallPoint, POPP_ZORDER_FLAGS, poppCoverLeavesControl } from "../src/secretary/grok-window";
import { localIntent } from "../src/secretary/intent";
import { createSecretary, reduceSecretary } from "../src/secretary/machine";

function calling() {
  return { ...createSecretary(), phase: "calling" as const, pose: "listening" as const };
}

describe("transfer restore", () => {
  it("maximizes a minimized or restored Grok Bot window before the click", () => {
    expect(grokNeedsMaximize(true, false)).toBe(true);
    expect(grokNeedsMaximize(false, false)).toBe(true);
    expect(grokNeedsMaximize(false, true)).toBe(false);
    expect(maximizedCallPoint(1920, 1020, 120)).toEqual({ x: 1587, y: 972 });
    expect(maximizedCallPoint(1920, 1020, 96)).toEqual({ x: 1654, y: 982 });
    expect(poppCoverLeavesControl(POPP_ZORDER_FLAGS)).toBe(true);
    expect(poppCoverLeavesControl(POPP_ZORDER_FLAGS | 0x0040)).toBe(false);
    const host = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");
    const call = readFileSync(new URL("../windows/uia-call.ps1", import.meta.url), "utf8");
    expect(host).toContain("0x0001 | 0x0002 | 0x0010");
    expect(host).toContain("IsIconic(popp)");
    expect(call).toContain("0x0001 -bor 0x0002 -bor 0x0010");
    expect(call).toContain("IsIconic($popp)");
  });

  it("does not turn an unknown poll into a live call during a transfer", () => {
    expect(promoteUnknownCall({
      phase: "transferring",
      call: "unknown",
      startPresent: false,
      unknownSince: 1_000,
      now: 8_000,
    })).toBe("unknown");
    expect(promoteUnknownCall({
      phase: "waking",
      call: "unknown",
      startPresent: false,
      unknownSince: 1_000,
      now: 2_600,
    })).toBe("live");
  });

  it("keeps the transfer going past 1.6 seconds", () => {
    const started = reduceSecretary(
      calling(),
      { type: "intent", intent: localIntent("transfer me to Homer") },
      10_000,
    );
    expect(started.handoffUntil).toBe(10_000 + HANDOFF_MS);
    const early = reduceSecretary(started, { type: "observe", call: "live", micSpeech: false, callAudio: false }, 11_600);
    expect(early.phase).toBe("transferring");
    const ready = reduceSecretary(early, { type: "observe", call: "live", micSpeech: false, callAudio: true }, 10_000 + HANDOFF_MS);
    expect(ready.phase).toBe("calling");
    expect(ready.botId).toBe("homer");
  });

  it("retries a missing hang-up after Grok Bot is maximized, and fails if the call is still up", async () => {
    const state = reduceSecretary(calling(), { type: "intent", intent: localIntent("transfer me to Homer") }, 1_000);
    let ready = 0;
    let tries = 0;
    const recovered = await driveCall(state.actions, {
      async focus() { return { ok: true }; },
      async snapshot() { return { startName: "Start voice chat", hangupName: "" }; },
      async clickHangup() {
        tries += 1;
        if (tries === 1) return { ok: false, name: "" };
        return { ok: true, name: "Hang up" };
      },
      async clickSidebar() { return { ok: true, name: "Homer" }; },
      async clickStart() { return { ok: true, name: "Start voice chat" }; },
      async wait() { return; },
      async ensureGrokReady() { ready += 1; return { ok: true }; },
    });
    expect(ready).toBe(1);
    expect(recovered.ok).toBe(true);
    expect(recovered.clicks).toContain("hang-up-absent");
    expect(recovered.clicks).toContain("hang-up");

    const stuck = await driveCall(state.actions, {
      async focus() { return { ok: true }; },
      async snapshot() { return { startName: "", hangupName: "Hang up" }; },
      async clickHangup() { return { ok: false, name: "" }; },
      async clickSidebar() { return { ok: true, name: "Homer" }; },
      async clickStart() { return { ok: true, name: "Start voice chat" }; },
      async wait() { return; },
      async ensureGrokReady() { return { ok: true }; },
    } satisfies UiaPort);
    expect(stuck.ok).toBe(false);
    expect(stuck.error).toBe("hang-up-absent");
    expect(stuck.clicks).not.toContain("start-voice-chat");
  });
});
