import { describe, expect, it } from "vitest";
import type { GrokUiState } from "../src/secretary/call-signals";
import { UNKNOWN_LIVE_BOT } from "../src/secretary/live-bot";
import { createTransferRunner, type PortResult, type UiaPort } from "../src/secretary/transfer";

const HOMER = { botId: "homer", name: "Homer", chatUrl: "grokbot://homer" };

type PortCall =
  | "snapshot"
  | "clickHangup"
  | "openDeepLink"
  | "clickSidebarBot"
  | "clickEndAndChat"
  | "clickStart"
  | "sleep";

/**
 * Mock Grok stand-in on a fake clock. Every port call is recorded in order.
 * - clickHangup: hangup=false, start=true (Start voice chat visible).
 * - openDeepLink: fails with grokbot-unregistered so the runner falls back to clickSidebarBot.
 * - clickSidebarBot: leaves start=true.
 * - clickStartVoiceChat: start=false, hangup=true.
 * sleep() advances the clock instantly.
 */
function fakeGrok(initial: { hangup: boolean; start: boolean; currentBotId: string | null }) {
  const ui = { hangup: initial.hangup, start: initial.start, currentBotId: initial.currentBotId };
  const calls: PortCall[] = [];
  let clock = 0;
  let seq = 0;

  const port: UiaPort = {
    async snapshot(): Promise<GrokUiState> {
      calls.push("snapshot");
      seq += 1;
      return {
        hangup: ui.hangup,
        mute: ui.hangup ? "off" : "unknown",
        start: ui.start,
        returnToCall: false,
        endChatModal: false,
        treeReady: true,
        seq,
        hangupName: ui.hangup ? "Hang up" : null,
        startName: ui.start ? "Start voice chat" : null,
        muteName: ui.hangup ? "Mute" : null,
        modalNames: [],
      };
    },
    async clickHangup(): Promise<PortResult> {
      calls.push("clickHangup");
      ui.hangup = false;
      ui.start = true;
      return { ok: true };
    },
    async openDeepLink(): Promise<PortResult> {
      calls.push("openDeepLink");
      return { ok: false, reason: "grokbot-unregistered" };
    },
    async clickSidebarBot(): Promise<PortResult> {
      calls.push("clickSidebarBot");
      ui.start = true;
      return { ok: true };
    },
    async clickEndAndChat(): Promise<PortResult> {
      calls.push("clickEndAndChat");
      return { ok: true };
    },
    async clickStartVoiceChat(): Promise<PortResult> {
      calls.push("clickStart");
      ui.start = false;
      ui.hangup = true;
      return { ok: true };
    },
    async clickMuteToggle(): Promise<PortResult> {
      return { ok: true };
    },
    async boostVolume() {
      return { ok: true, before: -1, after: -1 };
    },
    async sleep(ms: number): Promise<void> {
      calls.push("sleep");
      clock += ms;
    },
    now: () => clock,
  };

  const count = (name: PortCall) => calls.filter((c) => c === name).length;
  return { ui, port, calls, count };
}

const TRANSFER_SEQUENCE: PortCall[] = [
  "clickHangup",
  "snapshot",
  "openDeepLink",
  "clickSidebarBot",
  "snapshot",
  "snapshot",
  "clickStart",
  "snapshot",
];

const WAKE_SEQUENCE: PortCall[] = [
  "snapshot",
  "openDeepLink",
  "clickSidebarBot",
  "snapshot",
  "snapshot",
  "clickStart",
  "snapshot",
];

describe("fix29: happy-path UIA port call sequence (no extra snapshots or sleeps on the hot path)", () => {
  it("transfer from a known other bot (popp-bot)", async () => {
    const { port, calls, count } = fakeGrok({ hangup: true, start: false, currentBotId: "popp-bot" });
    const runner = createTransferRunner(port);

    const outcome = await runner.startCall(HOMER, "popp-bot", { kind: "transfer", startedAt: 0 });

    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect((outcome as { noop?: boolean }).noop).toBeUndefined();
    expect(calls).toEqual(TRANSFER_SEQUENCE);
    expect(count("snapshot")).toBe(4);
    expect(count("sleep")).toBe(0);
    expect(calls).not.toContain("sleep");
  });

  it("transfer when the live bot is unknown (fix28 sentinel)", async () => {
    const { port, calls, count } = fakeGrok({ hangup: true, start: false, currentBotId: UNKNOWN_LIVE_BOT });
    const runner = createTransferRunner(port);

    const outcome = await runner.startCall(HOMER, UNKNOWN_LIVE_BOT, { kind: "transfer", startedAt: 0 });

    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect((outcome as { noop?: boolean }).noop).toBeUndefined();
    expect(calls).toEqual(TRANSFER_SEQUENCE);
    expect(count("snapshot")).toBe(4);
    expect(count("sleep")).toBe(0);
    expect(calls).not.toContain("sleep");
  });

  it("wake from idle (no current bot)", async () => {
    const { port, calls, count } = fakeGrok({ hangup: false, start: true, currentBotId: null });
    const runner = createTransferRunner(port);

    const outcome = await runner.startCall(HOMER, null, { kind: "wake", startedAt: 0 });

    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect(calls).toEqual(WAKE_SEQUENCE);
    expect(count("snapshot")).toBe(4);
    expect(count("sleep")).toBe(0);
    expect(calls).not.toContain("sleep");
  });
});
