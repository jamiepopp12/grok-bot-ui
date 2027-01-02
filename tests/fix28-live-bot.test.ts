import { describe, expect, it } from "vitest";
import type { GrokUiState } from "../src/secretary/call-signals";
import { UNKNOWN_LIVE_BOT, createLiveBotTracker, transferCurrentBot } from "../src/secretary/live-bot";
import { createTransferRunner, type UiaPort } from "../src/secretary/transfer";

const HOMER = { botId: "homer", name: "Homer", chatUrl: "grokbot://homer" };

/** A tiny scripted Grok UI on a fake clock. sleep() advances time instantly. */
function fakeUi(opts: { modalNeverCloses?: boolean } = {}) {
  const ui = {
    hangup: false,
    start: false,
    modal: false,
    modalNeverCloses: opts.modalNeverCloses ?? false,
  };
  const events: string[] = [];
  let clock = 0;
  let seq = 0;
  const port: UiaPort = {
    async snapshot(): Promise<GrokUiState> {
      events.push("snapshot");
      seq += 1;
      return {
        hangup: ui.hangup,
        mute: ui.hangup ? "off" : "unknown",
        start: ui.start,
        returnToCall: false,
        endChatModal: ui.modal,
        treeReady: true,
        seq,
        hangupName: ui.hangup ? "Hang up" : null,
        startName: ui.start ? "Start voice chat" : null,
        muteName: ui.hangup ? "Mute" : null,
        modalNames: ui.modal ? ["End and chat", "Cancel"] : [],
      };
    },
    async clickHangup() {
      events.push("clickHangup");
      if (!ui.hangup) return { ok: false, reason: "hang-up-absent" };
      ui.hangup = false;
      ui.start = true;
      return { ok: true };
    },
    async openDeepLink(url) {
      events.push(`open ${url}`);
      ui.modal = ui.modalNeverCloses;
      if (ui.modal) ui.start = false;
      return { ok: true };
    },
    async clickSidebarBot() {
      events.push("sidebar");
      return { ok: true };
    },
    async clickEndAndChat() {
      events.push("clickEndAndChat");
      if (!ui.modalNeverCloses) {
        ui.modal = false;
        ui.start = true;
      }
      return { ok: true };
    },
    async clickStartVoiceChat() {
      events.push("clickStart");
      ui.start = false;
      ui.hangup = true;
      return { ok: true };
    },
    async clickMuteToggle() {
      return { ok: true };
    },
    async boostVolume() {
      return { ok: true, before: -1, after: -1 };
    },
    async sleep(ms) {
      clock += ms;
    },
    now: () => clock,
  };
  const hangupClicks = () => events.filter((e) => e === "clickHangup").length;
  return { ui, port, events, hangupClicks };
}

describe("live bot tracker", () => {
  it("is null when idle, unknown-live when live but unidentified, and the bot when known", () => {
    const t = createLiveBotTracker();
    expect(transferCurrentBot(true, t.get())).toBeNull();
    expect(transferCurrentBot(false, t.get())).toBe(UNKNOWN_LIVE_BOT);
    t.observed("marge");
    expect(transferCurrentBot(false, t.get())).toBe("marge");
    t.verified("homer");
    expect(transferCurrentBot(false, t.get())).toBe("homer");
    t.ended();
    expect(t.get()).toBeNull();
    expect(transferCurrentBot(false, t.get())).toBe(UNKNOWN_LIVE_BOT);
  });
});

describe("transfer decisions use the live bot, not the sticky avatar", () => {
  it("failed transfer to Homer, then a new live call, then 'transfer to Homer' clicks Hang up (no noop)", async () => {
    const { ui, port, events, hangupClicks } = fakeUi({ modalNeverCloses: true });
    const runner = createTransferRunner(port);
    const tracker = createLiveBotTracker();

    // A call on Marge is live and verified.
    ui.hangup = true;
    tracker.verified("marge");

    // Transfer to Homer: Hang up is clicked, Homer opens, the modal never closes -> modal-stuck.
    const failed = await runner.startCall(HOMER, transferCurrentBot(false, tracker.get()));
    expect(failed).toMatchObject({ ok: false, reason: "modal-stuck" });
    expect(hangupClicks()).toBe(1);
    // The old call is gone: ingest sees idle and the tracker forgets Marge. (The avatar would stay on Homer.)
    tracker.ended();

    // A new call comes up (mock restart). Its bot is not known; the avatar is still Homer.
    ui.hangup = true;
    ui.start = false;
    ui.modal = false;
    ui.modalNeverCloses = false;
    events.length = 0;
    const current = transferCurrentBot(false, tracker.get());
    expect(current).toBe(UNKNOWN_LIVE_BOT);

    const second = await runner.startCall(HOMER, current);
    expect(second.ok).toBe(true);
    expect((second as { noop?: boolean }).noop).toBeUndefined();
    expect(events.filter((e) => e !== "snapshot")[0]).toBe("clickHangup");
    expect(events).toContain("open grokbot://homer");
    expect(hangupClicks()).toBe(1);
  });

  it("documents the fix27 bug: passing the sticky avatar as currentBotId makes it a noop with no Hang up click", async () => {
    const { ui, port, hangupClicks } = fakeUi();
    const runner = createTransferRunner(port);
    ui.hangup = true;
    const outcome = await runner.startCall(HOMER, "homer");
    expect(outcome).toMatchObject({ ok: true, noop: true });
    expect(hangupClicks()).toBe(0);
  });

  it("happy path: a known other bot on the call clicks Hang up first, with no snapshot before it", async () => {
    const { ui, port, events } = fakeUi();
    const runner = createTransferRunner(port);
    const tracker = createLiveBotTracker();
    ui.hangup = true;
    tracker.verified("popp-bot");

    const current = transferCurrentBot(false, tracker.get());
    expect(current).toBe("popp-bot");
    const outcome = await runner.startCall(HOMER, current);
    expect(outcome.ok).toBe(true);
    expect(events.filter((e) => e !== "snapshot")[0]).toBe("clickHangup");

    // After the verified transfer the tracker holds Homer, and a repeat transfer to Homer is a real noop.
    tracker.verified("homer");
    expect(transferCurrentBot(false, tracker.get())).toBe("homer");
    const again = await runner.startCall(HOMER, transferCurrentBot(false, tracker.get()));
    expect(again).toMatchObject({ ok: true, noop: true });
  });
});
