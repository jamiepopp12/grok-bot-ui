import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { foregroundIsGrok, coverLevel } from "../src/core/window-cover";
import { driveCall, type UiaPort } from "../src/secretary/drive";
import { classifyIntent, localIntent } from "../src/secretary/intent";
import { createSecretary, reduceSecretary } from "../src/secretary/machine";
import { listeningStaysActive, markTransferStep, markTransferUi, partialDuringTransfer, partialShouldTranscribe, poppActsBeforeGrok, splitTransferDrive } from "../src/secretary/race";

describe("transfer race", () => {
  it("commits Popp Bot before Grok Bot is launched", async () => {
    let clock = 1_000;
    const now = () => clock;
    const race = markTransferUi(now());
    const state = reduceSecretary(
      { ...createSecretary(), phase: "calling", pose: "listening" },
      { type: "intent", intent: localIntent("transfer to Homer") },
      clock,
    );
    expect(state.phase).toBe("transferring");
    expect(listeningStaysActive(state.phase)).toBe(true);
    const split = splitTransferDrive(state.actions);
    expect(split.first.map((action) => action.type)).toEqual(["hang-up"]);
    expect(split.later.some((action) => action.type === "start-voice-chat")).toBe(true);

    const port: UiaPort = {
      async focus() {
        return { ok: true };
      },
      async snapshot() {
        return { startName: "Start voice chat", hangupName: "", connecting: false };
      },
      async clickHangup() {
        clock += 20;
        return { ok: true, name: "Hang up" };
      },
      async clickSidebar() {
        return { ok: true, name: "Homer" };
      },
      async clickStart() {
        clock += 20;
        return { ok: true, name: "Start voice chat" };
      },
      async wait() {
        return;
      },
    };
    const report = await driveCall(state.actions, port, race, now);
    expect(report.ok).toBe(true);
    expect(report.clicks[0]).toBe("hang-up");
    expect(report.clicks.at(-1)).toBe("start-voice-chat");
    const marked = markTransferStep(markTransferStep(race, "hang-up", race.hangupAt ?? clock), "start-voice-chat", race.grokAt ?? clock);
    expect(poppActsBeforeGrok(marked)).toBe(true);
    expect(marked.uiAt).toBeLessThan(marked.hangupAt ?? 0);
    expect(marked.hangupAt ?? 0).toBeLessThan(marked.grokAt ?? 0);
    try {
      mkdirSync("/opt/cursor/artifacts", { recursive: true });
      writeFileSync(
        "/opt/cursor/artifacts/popbot-235-timing.json",
        JSON.stringify({ uiAt: marked.uiAt, hangupAt: marked.hangupAt, grokAt: marked.grokAt, poppFirst: true }, null, 2),
      );
    } catch {
      // The timing assertion above is the contract. The log file is only for this workspace.
    }

    let modelCalled = false;
    const fast = await classifyIntent("get me Homer", async () => {
      modelCalled = true;
      return '{"intent":"none"}';
    });
    expect(modelCalled).toBe(false);
    expect(fast.type).toBe("transfer");
  });

  it("keeps listening through a transfer and only re-raises for Grok Bot", () => {
    for (const phase of ["idle", "waking", "calling", "transferring", "hanging-up"]) {
      expect(listeningStaysActive(phase)).toBe(true);
    }
    expect(foregroundIsGrok("Grok Bot")).toBe(true);
    expect(foregroundIsGrok("Grok Bot.exe")).toBe(true);
    expect(foregroundIsGrok("GrokBotUI")).toBe(false);
    expect(foregroundIsGrok("chrome")).toBe(false);
    expect(coverLevel(true)).toBe("screen-saver");
    expect(coverLevel(false)).toBe("off");
    expect(partialDuringTransfer("calling")).toBe("classify");
    expect(partialDuringTransfer("transferring")).toBe("keep");
    expect(partialDuringTransfer("hanging-up")).toBe("keep");
    expect(partialDuringTransfer("idle")).toBe("drop");
    expect(partialShouldTranscribe("keep", false)).toBe(true);
    expect(partialShouldTranscribe("keep", true)).toBe(true);
    expect(partialShouldTranscribe("drop", false)).toBe(false);
    expect(partialShouldTranscribe("classify", true)).toBe(false);
    const armed = reduceSecretary(createSecretary(), { type: "probe-call" }, 1_000);
    expect(armed.phase).toBe("calling");
    expect(armed.actions).toEqual([]);
  });
});
