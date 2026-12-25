import { describe, expect, it } from "vitest";
import type { GrokMuteState, GrokUiState } from "../src/secretary/call-signals";
import { createMuteInterlock, muteGateActive, UNVERIFIED_SETTLE_MS } from "../src/secretary/mute-interlock";
import { createTransferRunner, type UiaPort } from "../src/secretary/transfer";

function ui(mute: GrokMuteState, seq: number): GrokUiState {
  return {
    hangup: true,
    mute,
    start: false,
    returnToCall: false,
    endChatModal: false,
    treeReady: true,
    seq,
    hangupName: "Hang up",
    startName: null,
    muteName: "Mute",
    modalNames: [],
  };
}

/** Fake UIA host: slow reads (1.2 s), slow invoke (2.4 s), reads that never show the new state (the 17:40:14 case). */
function rig(reads: GrokMuteState) {
  const clock = { t: 1_000_000 };
  const mi = createMuteInterlock(() => clock.t);
  const calls: string[] = [];
  let seq = 0;
  const ok = async () => ({ ok: true });
  const port: UiaPort = {
    async snapshot() {
      calls.push("snapshot");
      const token = mi.snapshotStarted();
      clock.t += 1200;
      const state = ui(reads, (seq += 1));
      mi.observe(token, { hangup: true, mute: state.mute });
      return state;
    },
    clickHangup: ok,
    openDeepLink: ok,
    clickSidebarBot: ok,
    clickEndAndChat: ok,
    clickStartVoiceChat: ok,
    async clickMuteToggle() {
      calls.push("toggle");
      clock.t += 2371;
      return { ok: true };
    },
    boostVolume: async () => ({ ok: true, before: 0, after: 0 }),
    sleep: async (ms) => {
      clock.t += ms;
    },
    now: () => clock.t,
  };
  mi.setCallLive(true);
  mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" });
  return { clock, mi, calls, runner: createTransferRunner(port, { pollMs: 75 }) };
}

describe("fix32 part B: fast mute", () => {
  it("17:40:14: click unmute, invoke ok, stale 'on' reads, verify timeout -> no error, state follows", async () => {
    const { clock, mi, calls, runner } = rig("on");
    expect(mi.press("unmute", "click")).toEqual({ action: "set-grok", target: "off" });
    // Local state and gate follow the press at once, before any UIA work.
    expect(mi.view()).toMatchObject({ muted: false, pending: "off", badge: "unmuting" });
    expect(muteGateActive(mi.view(), "muted")).toBe(false);

    const e = mi.actionStarted();
    const res = await runner.setMute("off", { fast: true, onInvoked: () => mi.actionInvoked(e) });
    expect(calls[0]).toBe("toggle"); // no pre-read ahead of the toggle
    expect(calls.filter((c) => c === "snapshot").length).toBe(0); // fix32 I2: fast mute returns right after the ok invoke; the normal poll verifies
    expect(res).toMatchObject({ ok: true, toggled: true, verified: false, mute: "unknown" });
    expect(res.ok).toBe(true); // the hook toasts only on !ok, so no "Couldn't change mute"

    expect(mi.actionFinished(e, { ok: res.ok, mute: res.mute })).toBe(true);
    expect(mi.view()).toMatchObject({ muted: false, pending: null, badge: "live" });

    // A contradicting fresh read inside the settle window is a lagging button, not a failure.
    const early = mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" });
    expect(early.stale).toBe(true);
    expect(early.contradicted).toBeUndefined();
    expect(mi.view().muted).toBe(false);

    // Later, a fresh read that still contradicts is a real failure and flips the state back.
    clock.t += UNVERIFIED_SETTLE_MS;
    const late = mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" });
    expect(late.contradicted).toBe(true);
    expect(mi.view()).toMatchObject({ muted: true, badge: "muted" });
  });

  it("a read that started after the invoke still counts once the action finished", () => {
    const { mi } = rig("on");
    mi.press("unmute", "click");
    const e = mi.actionStarted();
    const before = mi.snapshotStarted();
    mi.actionInvoked(e);
    const after = mi.snapshotStarted();
    expect(mi.actionFinished(e, { ok: true, mute: "unknown" })).toBe(true);
    expect(mi.observe(before, { hangup: true, mute: "off" }).stale).toBe(true);
    expect(mi.observe(after, { hangup: true, mute: "off" })).toMatchObject({ stale: false, muteChanged: false });
    // Verified: a later read is a plain read, never a "contradiction".
    const later = mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" });
    expect(later).toMatchObject({ muteChanged: true });
    expect(later.contradicted).toBeUndefined();
  });

  it("press gates local speech immediately, with and without a call", () => {
    const mi = createMuteInterlock();
    expect(muteGateActive(mi.view(), "idle")).toBe(false);
    expect(mi.press("mute", "voice").action).toBe("set-local");
    expect(muteGateActive(mi.view(), "idle")).toBe(true);

    mi.setCallLive(true);
    mi.observe(mi.snapshotStarted(), { hangup: true, mute: "off" });
    expect(muteGateActive(mi.view(), "live")).toBe(false);
    expect(mi.press("mute", "click").action).toBe("set-grok");
    expect(mi.view()).toMatchObject({ muted: true, pending: "on", badge: "muting" });
    expect(muteGateActive(mi.view(), "live")).toBe(true); // status is still "live": the gate does not wait for it
    expect(mi.press("toggle", "click")).toMatchObject({ action: "none", dropped: "in-flight-toggle" });
  });
});
