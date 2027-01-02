import { describe, expect, it } from "vitest";
import type { GrokUiState } from "../../src/secretary/call-signals";
import { createTransferRunner, type UiaPort } from "../../src/secretary/transfer";

/** Legacy "click start-voice-chat" path: Dismiss-EndChat waits up to 4 s for Start, then reports ok:false. */
const DISMISS_WAIT_MS = 4000;

const TARGET = { botId: "designer", name: "Designer", chatUrl: "grokbot://chat/designer" };

interface FakeOptions {
  /** Every End and chat click is swallowed (StandIn --modal-never-closes). Otherwise only the first is. */
  neverCloses?: boolean;
  /** Time a swallowed click takes before the host answers. */
  swallowCostMs?: number;
  /** What the host reports for a swallowed click. */
  swallowOk?: boolean;
}

function fakeGrok(opts: FakeOptions = {}) {
  const swallowCostMs = opts.swallowCostMs ?? DISMISS_WAIT_MS;
  let t = 0;
  let seq = 0;
  const ui = { hangup: false, start: false, modal: true };
  const clicks = { endAndChat: 0, start: 0 };
  const lines: string[] = [];
  const snapshot = async (): Promise<GrokUiState> => {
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
      muteName: null,
      modalNames: ui.modal ? ["End and chat", "Cancel"] : [],
    };
  };
  const port: UiaPort = {
    snapshot,
    clickHangup: async () => ({ ok: false, reason: "unexpected" }),
    openDeepLink: async () => ({ ok: true }),
    clickSidebarBot: async () => ({ ok: true }),
    clickEndAndChat: async () => {
      clicks.endAndChat += 1;
      if (opts.neverCloses || clicks.endAndChat === 1) {
        t += swallowCostMs;
        return opts.swallowOk ? { ok: true } : { ok: false, reason: "start-not-available" };
      }
      ui.modal = false;
      ui.start = true;
      return { ok: true };
    },
    clickStartVoiceChat: async () => {
      clicks.start += 1;
      if (!ui.start || ui.modal) return { ok: false, reason: "start-not-available" };
      ui.start = false;
      ui.hangup = true;
      return { ok: true };
    },
    clickMuteToggle: async () => ({ ok: false, reason: "unexpected" }),
    boostVolume: async () => ({ ok: true, before: 0, after: 1 }),
    sleep: async (ms) => {
      t += ms;
    },
    now: () => t,
    log: (line) => {
      lines.push(line);
    },
  };
  return { port, ui, clicks, lines };
}

const OPTS = { pollMs: 200, modalTimeoutMs: 5000 };

describe("transfer modal step", () => {
  it("retries End and chat when the first click lands but the modal stays open", async () => {
    const grok = fakeGrok();
    const runner = createTransferRunner(grok.port, OPTS);
    const outcome = await runner.startCall(TARGET, null);
    expect(outcome).toMatchObject({ ok: true, botId: "designer" });
    expect(grok.clicks.endAndChat).toBe(2);
    expect(grok.clicks.start).toBe(1);
    expect(grok.ui.hangup).toBe(true);
    expect(grok.lines.some((line) => line.startsWith("end-and-chat retry 2/"))).toBe(true);
  });

  it("fails modal-stuck and never goes live when every slow click is swallowed", async () => {
    const grok = fakeGrok({ neverCloses: true });
    const runner = createTransferRunner(grok.port, OPTS);
    const outcome = await runner.startCall(TARGET, null);
    expect(outcome).toMatchObject({ ok: false, reason: "modal-stuck", stage: "resolving-modal" });
    // Each legacy click takes 4 s, so only two start inside the 5 s window.
    expect(grok.clicks.endAndChat).toBe(2);
    expect(grok.clicks.start).toBe(0);
    expect(grok.ui.hangup).toBe(false);
  });

  it("clicks up to MODAL_MAX_CLICKS when clicks return fast, then fails modal-stuck", async () => {
    const grok = fakeGrok({ neverCloses: true, swallowCostMs: 0, swallowOk: true });
    const runner = createTransferRunner(grok.port, OPTS);
    const outcome = await runner.startCall(TARGET, null);
    expect(outcome).toMatchObject({ ok: false, reason: "modal-stuck", stage: "resolving-modal" });
    expect(grok.clicks.endAndChat).toBe(3);
    expect(grok.clicks.start).toBe(0);
    expect(grok.ui.hangup).toBe(false);
  });
});
