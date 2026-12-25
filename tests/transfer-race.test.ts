import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { foregroundIsGrok, coverLevel } from "../src/core/window-cover";
import { driveCall, type SecretaryAction, type UiaPort } from "../src/secretary/drive";
import { classifyIntent } from "../src/secretary/intent";
import { listeningStaysActive, markTransferStep, markTransferUi, partialDuringTransfer, partialShouldTranscribe, poppActsBeforeGrok, splitTransferDrive } from "../src/secretary/race";
import type { GrokUiState } from "../src/secretary/call-signals";
import { createTransferRunner, type UiaPort as TransferPort } from "../src/secretary/transfer";

function ui(partial: Partial<GrokUiState> = {}): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

/** The action list a transfer to Homer produces: hang up, pick the chat, start, set the avatar. */
function homerActions(): SecretaryAction[] {
  return [
    { type: "hang-up" },
    { type: "select-sidebar", queries: ["Homer"] },
    { type: "start-voice-chat" },
    { type: "set-avatar", botId: "homer" },
  ];
}

function sim(initial: Partial<GrokUiState>) {
  let clock = 0;
  let state = ui(initial);
  const calls: string[] = [];
  const port: TransferPort = {
    async snapshot() {
      return { ...state };
    },
    async clickHangup() {
      calls.push("hangup");
      state = ui({ seq: state.seq + 1 });
      return { ok: true };
    },
    async openDeepLink(url) {
      calls.push(`open:${url}`);
      state = ui({ start: true, seq: state.seq + 1 });
      return { ok: true };
    },
    async clickSidebarBot(name) {
      calls.push(`sidebar:${name}`);
      state = ui({ start: true, seq: state.seq + 1 });
      return { ok: true };
    },
    async clickEndAndChat() {
      calls.push("end-and-chat");
      return { ok: true };
    },
    async clickStartVoiceChat() {
      calls.push("start");
      state = ui({ hangup: true, mute: "off", seq: state.seq + 1 });
      return { ok: true };
    },
    async clickMuteToggle() {
      return { ok: true };
    },
    async boostVolume() {
      return { ok: true, before: 1, after: 1 };
    },
    async sleep(ms) {
      clock += ms;
    },
    now() {
      return clock;
    },
  };
  return { port, calls };
}

/** Wraps the UI-touching port calls and records the most that ever ran at the same time. */
function watched(port: TransferPort) {
  let active = 0;
  let peak = 0;
  const wrap = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      active += 1;
      peak = Math.max(peak, active);
      try {
        return await fn(...args);
      } finally {
        active -= 1;
      }
    };
  const wrapped: TransferPort = {
    ...port,
    snapshot: wrap(port.snapshot),
    clickHangup: wrap(port.clickHangup),
    openDeepLink: wrap(port.openDeepLink),
    clickSidebarBot: wrap(port.clickSidebarBot),
    clickEndAndChat: wrap(port.clickEndAndChat),
    clickStartVoiceChat: wrap(port.clickStartVoiceChat),
    clickMuteToggle: wrap(port.clickMuteToggle),
    sleep: wrap(port.sleep),
  };
  return { port: wrapped, peak: () => peak };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("transfer race", () => {
  it("commits Popp Bot before Grok Bot is launched", async () => {
    let clock = 1_000;
    const now = () => clock;
    const race = markTransferUi(now());
    const actions = homerActions();
    expect(listeningStaysActive("transferring")).toBe(true);
    const split = splitTransferDrive(actions);
    expect(split.first.map((action) => action.type)).toEqual(["hang-up"]);
    expect(split.later.some((action) => action.type === "start-voice-chat")).toBe(true);
    expect(split.later.some((action) => action.type === "hang-up")).toBe(false);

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
    const report = await driveCall(actions, port, race, now);
    expect(report.ok).toBe(true);
    expect(report.clicks[0]).toBe("hang-up");
    expect(report.clicks.at(-1)).toBe("start-voice-chat");
    // driveCall records each step on the race object itself.
    expect(race.hangupAt).not.toBeNull();
    expect(race.grokAt).not.toBeNull();
    expect(poppActsBeforeGrok(race)).toBe(true);
    expect(race.uiAt).toBeLessThan(race.hangupAt ?? 0);
    expect(race.hangupAt ?? 0).toBeLessThan(race.grokAt ?? 0);
    try {
      mkdirSync("/opt/cursor/artifacts", { recursive: true });
      writeFileSync(
        "/opt/cursor/artifacts/popbot-235-timing.json",
        JSON.stringify({ uiAt: race.uiAt, hangupAt: race.hangupAt, grokAt: race.grokAt, poppFirst: true }, null, 2),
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

  it("orders the race marks: only the first hang-up and first Grok step count", () => {
    const race = markTransferUi(100);
    expect(race).toEqual({ uiAt: 100, hangupAt: null, grokAt: null });
    expect(poppActsBeforeGrok(race)).toBe(false);
    const hung = markTransferStep(race, "hang-up", 120);
    expect(markTransferStep(hung, "hang-up", 500).hangupAt).toBe(120);
    expect(poppActsBeforeGrok(hung)).toBe(true);
    const launched = markTransferStep(hung, "focus", 200);
    expect(launched.grokAt).toBe(200);
    expect(markTransferStep(launched, "start-voice-chat", 900).grokAt).toBe(200);
    expect(poppActsBeforeGrok(launched)).toBe(true);
    expect(markTransferStep(race, "select-sidebar", 130)).toBe(race);
    // Hang-up after Grok Bot was touched, or UI after hang-up, is the wrong order.
    expect(poppActsBeforeGrok({ uiAt: 100, hangupAt: 300, grokAt: 200 })).toBe(false);
    expect(poppActsBeforeGrok({ uiAt: 400, hangupAt: 300, grokAt: 500 })).toBe(false);
  });

  it("sends hang-up as its own batch, and leaves other plans in one batch", () => {
    const actions: SecretaryAction[] = [
      { type: "select-sidebar", queries: ["Homer"] },
      { type: "hang-up" },
      { type: "start-voice-chat" },
    ];
    const split = splitTransferDrive(actions);
    expect(split.first.map((action) => action.type)).toEqual(["hang-up"]);
    expect(split.later.map((action) => action.type)).toEqual(["select-sidebar", "start-voice-chat"]);
    const none = splitTransferDrive([{ type: "start-voice-chat" }]);
    expect(none.first).toEqual([]);
    expect(none.later).toEqual([{ type: "start-voice-chat" }]);
  });

  it("refuses to go on when the call is still live after the hang-up click", async () => {
    let started = false;
    const report = await driveCall(homerActions(), {
      async focus() { return { ok: true }; },
      async snapshot() { return { startName: "", hangupName: "Hang up" }; },
      async clickHangup() { return { ok: true, name: "Hang up" }; },
      async clickSidebar() { return { ok: true, name: "Homer" }; },
      async clickStart() { started = true; return { ok: true, name: "Start voice chat" }; },
      async wait() { return; },
    });
    expect(report.ok).toBe(false);
    expect(report.error).toBe("call-still-live");
    expect(started).toBe(false);
  });

  it("transfer runner: verifies the hang-up and clicks nothing else when the call is still live", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const stuck: TransferPort = { ...fake.port, async clickHangup() {
      fake.calls.push("hangup");
      return { ok: true };
    } };
    const transfer = await createTransferRunner(stuck, { endTimeoutMs: 1000 }).startCall(
      { botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" },
      "popp-bot",
    );
    expect(transfer).toMatchObject({ ok: false, botId: "homer", reason: "end-failed", stage: "ending-old-call", detail: "hang up still present" });
    // fix31: a stuck hang-up is retried (3 clicks in total), still ends end-failed, and the target is never opened.
    expect(fake.calls).toEqual(["hangup", "hangup", "hangup"]);

    const plain = await createTransferRunner(stuck, { endTimeoutMs: 1000 }).hangup();
    expect(plain).toEqual({ ok: false, reason: "end-failed" });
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
    expect(partialDuringTransfer("waking")).toBe("keep");
    expect(partialDuringTransfer("transferring")).toBe("keep");
    expect(partialDuringTransfer("hanging-up")).toBe("keep");
    expect(partialDuringTransfer("idle")).toBe("drop");
    expect(partialShouldTranscribe("keep", false)).toBe(true);
    expect(partialShouldTranscribe("keep", true)).toBe(true);
    expect(partialShouldTranscribe("drop", false)).toBe(false);
    expect(partialShouldTranscribe("classify", true)).toBe(false);
    expect(partialShouldTranscribe("classify", false)).toBe(true);
  });

  it("transfer runner: a newer startCall supersedes a queued one before it clicks anything", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const runner = createTransferRunner(fake.port);
    const first = runner.startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
    const second = runner.startCall({ botId: "marge", name: "Marge", chatUrl: "grokbot://chat/marge" }, "popp-bot");
    expect(runner.getJob()).toMatchObject({ botId: "marge" });
    const [a, b] = await Promise.all([first, second]);
    expect(a).toMatchObject({ ok: false, botId: "homer", reason: "superseded" });
    expect(b).toMatchObject({ ok: true, botId: "marge" });
    expect(fake.calls).toEqual(["hangup", "open:grokbot://chat/marge", "start"]);
    expect(runner.getJob()).toBeNull();
  });

  it("transfer runner: an in-flight job stops at its next checkpoint and does not click again", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gated: TransferPort = { ...fake.port, async clickHangup() {
      const result = await fake.port.clickHangup();
      await gate;
      return result;
    } };
    const runner = createTransferRunner(gated);
    const first = runner.startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
    await tick();
    const second = runner.startCall({ botId: "marge", name: "Marge", chatUrl: "grokbot://chat/marge" }, "popp-bot");
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toMatchObject({ ok: false, botId: "homer", reason: "superseded", stage: "ending-old-call" });
    expect(b).toMatchObject({ ok: true, botId: "marge" });
    expect(fake.calls.filter((call) => call === "hangup")).toHaveLength(1);
    expect(fake.calls).not.toContain("open:grokbot://chat/homer");
    expect(fake.calls).toEqual(["hangup", "open:grokbot://chat/marge", "start"]);
  });

  it("transfer runner: one writer, so a mute request waits for the transfer instead of overlapping it", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const guarded = watched(fake.port);
    const runner = createTransferRunner(guarded.port);
    const transfer = runner.startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
    const mute = runner.setMute("off");
    const [outcome, muted] = await Promise.all([transfer, mute]);
    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    // The new call is live with the mic open, so the queued request has nothing to toggle.
    expect(muted).toEqual({ ok: true, toggled: false, mute: "off" });
    expect(fake.calls).toEqual(["hangup", "open:grokbot://chat/homer", "start"]);
    expect(guarded.peak()).toBe(1);
  });

  it("transfer runner: hangup() cancels a transfer in flight and then ends the call", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const runner = createTransferRunner(fake.port);
    const transfer = runner.startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
    const hung = runner.hangup();
    expect(runner.getJob()).toBeNull();
    const [outcome, result] = await Promise.all([transfer, hung]);
    expect(outcome).toMatchObject({ ok: false, botId: "homer", reason: "cancelled" });
    expect(result).toEqual({ ok: true });
    expect(fake.calls).toEqual(["hangup"]);
  });

  it("transfer runner: hangup() is honest about no call and a call that is not on screen", async () => {
    const idle = sim({});
    expect(await createTransferRunner(idle.port).hangup()).toEqual({ ok: true, reason: "no-active-call" });
    expect(idle.calls).toEqual([]);
    const away = sim({ returnToCall: true });
    expect(await createTransferRunner(away.port).hangup()).toEqual({ ok: false, reason: "call-not-visible" });
    expect(away.calls).toEqual([]);
  });

  it("transfer runner: cancel() stops the queued job", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const runner = createTransferRunner(fake.port);
    const pending = runner.startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
    runner.cancel();
    expect(runner.getJob()).toBeNull();
    expect(await pending).toMatchObject({ ok: false, reason: "cancelled" });
    expect(fake.calls).toEqual([]);
  });
});
