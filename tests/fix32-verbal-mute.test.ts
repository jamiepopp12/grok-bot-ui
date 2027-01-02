import { describe, expect, it } from "vitest";
import { createVoiceMuteOnce, selfMuteCommand } from "../src/secretary/mute";
import { createMuteInterlock } from "../src/secretary/mute-interlock";

describe("fix32 H1 verbal mute", () => {
  it.each([
    "mute",
    "Mute.",
    "mute me",
    "mute the mic",
    "mute the microphone",
    "muted",
    "moot",
    "mood",
    "mewt",
    "mute it",
    "mute myself",
    "mute, mute",
    "hey Popp Bot, mute",
    "mute me please",
  ])("mutes on %j", (text) => {
    expect(selfMuteCommand(text)).toBe("mute");
  });

  it.each(["unmute", "un mute", "Un-mute.", "unmute me", "unmuted", "un moot", "unmute myself", "hey Popp Bot, unmute"])("unmutes on %j", (text) => {
    expect(selfMuteCommand(text)).toBe("unmute");
  });

  it.each(["how's your verbal mute?", "Along with Mute", "I want to mute the mic later", "don't mute", "the mute button", ""])("ignores %j", (text) => {
    expect(selfMuteCommand(text)).toBeNull();
  });

  it("presses once per utterance, even for a late safety-net call", () => {
    const once = createVoiceMuteOnce();
    expect(once("p1", "mute")).toBe(true);
    expect(once("p1", "mute")).toBe(false);
    expect(once("u5", "unmute")).toBe(true);
    expect(once("p1", "mute")).toBe(false);
  });

  it("an unmute heard while muted in a call reaches the Grok toggle", () => {
    const mi = createMuteInterlock();
    mi.setCallLive(true);
    mi.observe(mi.snapshotStarted(), { hangup: true, mute: "on" });
    expect(mi.view().muted).toBe(true);
    expect(mi.press("unmute", "voice")).toMatchObject({ action: "set-grok", target: "off" });
  });

  it("a mute heard in a call sets Grok mute and a repeat is dropped", () => {
    const mi = createMuteInterlock();
    mi.setCallLive(true);
    mi.observe(mi.snapshotStarted(), { hangup: true, mute: "off" });
    expect(mi.press("mute", "voice")).toMatchObject({ action: "set-grok", target: "on" });
    expect(mi.press("mute", "voice").action).toBe("none");
  });

  it("with no call, voice mute and unmute drive the local mute", () => {
    const mi = createMuteInterlock();
    expect(mi.press("mute", "voice")).toMatchObject({ action: "set-local", target: "on" });
    expect(mi.view().muted).toBe(true);
    expect(mi.press("unmute", "voice")).toMatchObject({ action: "set-local", target: "off" });
    expect(mi.view().muted).toBe(false);
  });
});
