// @vitest-environment node
//
// fix31: createMuteInterlock (src/secretary/mute-interlock.ts).
// Grok Bot's real mute state is the single source of truth during a call. Popp Bot's local mute only
// applies while idle. Stale polls must never flip the state.
import { describe, expect, it } from "vitest";

import type { GrokMuteState } from "../src/secretary/call-signals";
import type { MutePress } from "../src/secretary/mute";
import { createMuteInterlock, type MuteInterlock, type PressSource } from "../src/secretary/mute-interlock";

function fresh(): MuteInterlock {
  let t = 0;
  return createMuteInterlock(() => (t += 1));
}

/** An interlock already in a live call whose real Grok Bot mute state is `mute`. */
function liveCall(mute: GrokMuteState = "off"): MuteInterlock {
  const mi = fresh();
  mi.observe(mi.snapshotStarted(), { hangup: true, mute });
  return mi;
}

/** Runs the host side of a set-grok action: started, then finished with a read-back. */
function runAction(mi: MuteInterlock, mute: GrokMuteState, ok = true): boolean {
  const epoch = mi.actionStarted();
  return mi.actionFinished(epoch, { ok, mute });
}

describe("fix31: mute interlock during a call", () => {
  it.each([
    ["mute", "click", "off", "on"],
    ["mute", "voice", "off", "on"],
    ["unmute", "voice", "on", "off"],
    ["unmute", "click", "on", "off"],
  ] as const)("%s via %s (grok is %s) drives the explicit target %s", (kind, source, start, target) => {
    const mi = liveCall(start);
    expect(mi.press(kind as MutePress, source as PressSource)).toEqual({ action: "set-grok", target });

    // While the toggle is in flight the view already shows the pending target.
    expect(mi.view()).toEqual({
      mode: "call",
      muted: target === "on",
      pending: target,
      badge: target === "on" ? "muting" : "unmuting",
    });

    expect(runAction(mi, target)).toBe(true);
    expect(mi.view()).toEqual({
      mode: "call",
      muted: target === "on",
      pending: null,
      badge: target === "on" ? "muted" : "live",
    });
  });

  it("a click toggle flips the known state", () => {
    const off = liveCall("off");
    expect(off.press("toggle" as MutePress, "click")).toEqual({ action: "set-grok", target: "on" });
    const on = liveCall("on");
    expect(on.press("toggle" as MutePress, "click")).toEqual({ action: "set-grok", target: "off" });
  });

  it("an explicit press that already matches the real state does nothing", () => {
    const mi = liveCall("on");
    expect(mi.press("mute" as MutePress, "voice")).toEqual({ action: "none", dropped: "already-on" });
    const live = liveCall("off");
    expect(live.press("unmute" as MutePress, "voice")).toEqual({ action: "none", dropped: "already-off" });
  });

  it("a repeat tap while the toggle is in flight is dropped", () => {
    const mi = liveCall("off");
    expect(mi.press("toggle" as MutePress, "click")).toEqual({ action: "set-grok", target: "on" });

    expect(mi.press("toggle" as MutePress, "click")).toEqual({ action: "none", dropped: "in-flight-toggle" });
    expect(mi.press("mute" as MutePress, "voice")).toEqual({ action: "none", dropped: "in-flight-same-target" });
    expect(mi.press("unmute" as MutePress, "voice")).toEqual({ action: "none", dropped: "in-flight-opposite-target" });

    // Still waiting on the one real action.
    expect(mi.view()).toMatchObject({ muted: true, pending: "on", badge: "muting" });
    expect(runAction(mi, "on")).toBe(true);
    expect(mi.view()).toMatchObject({ muted: true, pending: null, badge: "muted" });
  });

  it("a snapshot that started before the action finished does not flip the state", () => {
    const mi = liveCall("off");
    const stale = mi.snapshotStarted(); // request sent before the toggle ran
    mi.press("mute" as MutePress, "click");
    expect(runAction(mi, "on")).toBe(true);

    // The old request returns late with the pre-toggle state.
    expect(mi.observe(stale, { hangup: true, mute: "off" })).toEqual({
      callChanged: false,
      muteChanged: false,
      stale: true,
    });
    expect(mi.view()).toMatchObject({ muted: true, badge: "muted" });

    // A poll started after the action is accepted as normal.
    expect(mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" })).toEqual({
      callChanged: false,
      muteChanged: false,
      stale: false,
    });
  });

  it("while a toggle is in flight, a snapshot that contradicts the target is ignored and one that confirms it is taken", () => {
    const mi = liveCall("off");
    mi.press("mute" as MutePress, "click");

    const contradicting = mi.observe(mi.snapshotStarted(), { hangup: true, mute: "off" });
    expect(contradicting).toEqual({ callChanged: false, muteChanged: false, stale: true });
    expect(mi.view()).toMatchObject({ muted: true, pending: "on" });

    const confirming = mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" });
    expect(confirming).toEqual({ callChanged: false, muteChanged: true, stale: false });
  });

  it("an unknown read-back after a successful toggle assumes the target", () => {
    const mi = liveCall("off");
    mi.press("mute" as MutePress, "click");
    expect(runAction(mi, "unknown", true)).toBe(true);
    expect(mi.view()).toMatchObject({ muted: true, badge: "muted" });
  });

  it("a direct mute done inside Grok Bot is adopted on the next fresh poll", () => {
    const mi = liveCall("off");
    expect(mi.view()).toMatchObject({ muted: false, badge: "live" });

    const res = mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" });
    expect(res).toEqual({ callChanged: false, muteChanged: true, stale: false });
    expect(mi.view()).toMatchObject({ mode: "call", muted: true, pending: null, badge: "muted" });
  });

  it("newCall forgets the old call's mute and adopts the new call's state", () => {
    const mi = liveCall("on");
    const old = mi.snapshotStarted();
    mi.newCall();

    // The old call's mute is gone and a poll started before newCall is stale.
    expect(mi.view()).toMatchObject({ mode: "call", muted: false, badge: "live" });
    expect(mi.observe(old, { hangup: true, mute: "on" })).toMatchObject({ stale: true, muteChanged: false });

    // The first fresh poll of the new call is the truth.
    expect(mi.observe(mi.snapshotStarted(), { hangup: true, mute: "off" })).toEqual({
      callChanged: false,
      muteChanged: true,
      stale: false,
    });
    expect(mi.view().muted).toBe(false);
    expect(mi.press("mute" as MutePress, "voice")).toEqual({ action: "set-grok", target: "on" });
  });

  it("newCall discards an in-flight action, and its late result is ignored", () => {
    const mi = liveCall("off");
    mi.press("mute" as MutePress, "click");
    const epoch = mi.actionStarted();
    mi.newCall();

    expect(mi.view()).toMatchObject({ pending: null, muted: false });
    expect(mi.actionFinished(epoch, { ok: true, mute: "on" })).toBe(false);
    expect(mi.view().muted).toBe(false);
  });

  it("with an unknown real state a toggle is dropped but an explicit target still goes through", () => {
    const mi = liveCall("off");
    mi.newCall(); // state unknown until the next fresh poll
    expect(mi.press("toggle" as MutePress, "click")).toEqual({ action: "none", dropped: "mute-state-unknown" });
    expect(mi.press("mute" as MutePress, "voice")).toEqual({ action: "set-grok", target: "on" });
  });

  it("setCallLive reports a change once and ignores the same value", () => {
    const mi = fresh();
    expect(mi.setCallLive(true)).toBe(true);
    expect(mi.setCallLive(true)).toBe(false);
    expect(mi.setCallLive(false)).toBe(true);
    expect(mi.setCallLive(false)).toBe(false);
  });
});

describe("fix31: idle (Popp Bot local) mute", () => {
  it("idle mode mutes locally and unmute restores", () => {
    const mi = fresh();
    expect(mi.view()).toEqual({ mode: "idle", muted: false, pending: null, badge: "idle" });

    expect(mi.press("mute" as MutePress, "voice")).toEqual({ action: "set-local", target: "on" });
    expect(mi.view()).toEqual({ mode: "idle", muted: true, pending: null, badge: "idle" });
    expect(mi.press("mute" as MutePress, "click")).toEqual({ action: "none", dropped: "already-on" });

    expect(mi.press("unmute" as MutePress, "voice")).toEqual({ action: "set-local", target: "off" });
    expect(mi.view()).toMatchObject({ mode: "idle", muted: false });
  });

  it("a call that starts while idle-muted: Grok Bot's state is the truth", () => {
    const mi = fresh();
    mi.press("mute" as MutePress, "voice");
    expect(mi.view().muted).toBe(true);

    const res = mi.observe(mi.snapshotStarted(), { hangup: true, mute: "off" });
    expect(res.callChanged).toBe(true);
    expect(mi.view()).toEqual({ mode: "call", muted: false, pending: null, badge: "live" });
  });

  it("when the call ends the idle mute is restored", () => {
    const mi = fresh();
    mi.press("mute" as MutePress, "voice");
    mi.observe(mi.snapshotStarted(), { hangup: true, mute: "off" });
    expect(mi.view().muted).toBe(false);

    const ended = mi.observe(mi.snapshotStarted(), { hangup: false, mute: "unknown" });
    expect(ended.callChanged).toBe(true);
    expect(mi.view()).toEqual({ mode: "idle", muted: true, pending: null, badge: "idle" });
  });

  it("a mute done inside a call does not leak into the idle state afterwards", () => {
    const mi = fresh();
    mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" });
    expect(mi.view().muted).toBe(true);

    mi.observe(mi.snapshotStarted(), { hangup: false, mute: "unknown" });
    expect(mi.view()).toEqual({ mode: "idle", muted: false, pending: null, badge: "idle" });
  });
});
