import { describe, expect, it } from "vitest";
import { fastPathFor, planCallChange } from "../src/bots/calls";
import {
  LISTEN_DEFAULT_SEC,
  listenConfirm,
  normalizeListenSeconds,
  parseListenCommand,
  sessionAfterRestart,
  shouldSleepListen,
} from "../src/bots/listen";
import { LISTEN_WINDOW_SEC, hangupPhrasesNeedBye, migrateListenWindow, withBye } from "../src/main/persona-migrate";
import { defaultSettings, parseSettings } from "../src/core/settings";

describe("Popp Bot listen timeout", () => {
  it("parses sleep commands and ignores a duration change", () => {
    expect(parseListenCommand("set timeout to sixty seconds")).toBeNull();
    expect(parseListenCommand("set timeout to two minutes")).toBeNull();
    expect(parseListenCommand("keep listening")).toEqual({ type: "keep" });
    expect(parseListenCommand("stop listening")).toEqual({ type: "sleep" });
    expect(parseListenCommand("mute")).toEqual({ type: "sleep" });
    expect(parseListenCommand("go to sleep")).toEqual({ type: "sleep" });
    expect(parseListenCommand("Popp Bot go to sleep")).toEqual({ type: "sleep" });
    expect(parseListenCommand("please mute the room")).toBeNull();
    expect(parseListenCommand("I will stop listening later")).toBeNull();
    expect(normalizeListenSeconds(3)).toBe(10);
    expect(normalizeListenSeconds(9999)).toBe(600);
    expect(normalizeListenSeconds(0)).toBe(0);
    expect(listenConfirm({ type: "keep" })).toBe("I'll keep listening.");
    expect(listenConfirm({ type: "sleep" })).toMatch(/sleep/i);
  });

  it("keeps the saved timeout across a restart and drops keep-listening", () => {
    const saved = parseSettings({ ...defaultSettings(), listenSeconds: 90 });
    expect(saved.listenSeconds).toBe(90);
    const restarted = parseSettings(JSON.parse(JSON.stringify(saved)));
    expect(restarted.listenSeconds).toBe(90);
    expect(sessionAfterRestart().keepListening).toBe(false);
    expect(defaultSettings().listenSeconds).toBe(LISTEN_DEFAULT_SEC);
    expect(defaultSettings().silenceSeconds).toBe(60);
  });

  it("sleeps on the listen timer, not while keep-listening, and not from the call timer", () => {
    const start = 1_000;
    expect(shouldSleepListen(start, start + 29_000, 30, false, false)).toBe(false);
    expect(shouldSleepListen(start, start + 30_000, 30, false, false)).toBe(true);
    expect(shouldSleepListen(start, start + 120_000, 30, false, true)).toBe(false);
    expect(shouldSleepListen(start, start + 120_000, 0, false, false)).toBe(false);
    expect(shouldSleepListen(start, start + 30_000, 30, true, false)).toBe(false);
    expect(shouldSleepListen(start, start + 59_000, LISTEN_WINDOW_SEC, false, false)).toBe(false);
    expect(shouldSleepListen(start, start + 60_000, LISTEN_WINDOW_SEC, false, false)).toBe(true);
    expect(shouldSleepListen(start, start + 60_000, LISTEN_WINDOW_SEC, true, false)).toBe(false);
    expect(migrateListenWindow({ listenSeconds: 30 })).toEqual({
      listenSeconds: 60,
      listenWindowExtended: true,
      changed: true,
    });
    expect(migrateListenWindow({ listenSeconds: 30, listenWindowExtended: true }).changed).toBe(false);
    expect(migrateListenWindow({ listenSeconds: 60 }).changed).toBe(false);
    expect(defaultSettings().listenWindowExtended).toBe(false);
  });

  it("backs up old hang-up phrases by adding bye", () => {
    const old = "end call\nhang up\nend the call\ngoodbye\nthat's all";
    expect(hangupPhrasesNeedBye(old)).toBe(true);
    expect(withBye(old).split("\n")).toContain("bye");
    expect(hangupPhrasesNeedBye("end call\ncustom line")).toBe(false);
  });

  it("does not return to Popp Bot on a partial or outside a call", () => {
    expect(planCallChange("homer", "bye").kind).toBe("return-to-popp");
    expect(planCallChange("popp-bot", "bye").kind).toBe("none");
    expect(planCallChange("homer", "call Homer").kind).toBe("none");
    expect(planCallChange("homer", "transfer to Homer").botId).toBe("homer");
    expect(fastPathFor("good", "loose", undefined, { onCall: true }).action).toBe("none");
    expect(fastPathFor("goodbye", "loose", undefined, { onCall: true }).action).toBe("commit");
  });
});
