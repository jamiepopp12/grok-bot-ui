import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_HANGUP_NAMES, REQUIRED_HANGUP_NAMES, hangupButtonNames, splitButtonNames } from "../src/core/uia";

describe("hang-up button names", () => {
  it("defaults include End and chat next to the older names", () => {
    expect(splitButtonNames(DEFAULT_HANGUP_NAMES, "")).toEqual([
      "Hang up",
      "End call",
      "End voice chat",
      "End and chat",
    ]);
  });

  it("an empty setting falls back to the defaults", () => {
    expect(hangupButtonNames("")).toEqual(splitButtonNames(DEFAULT_HANGUP_NAMES, ""));
    expect(hangupButtonNames("  ,  ")).toEqual(splitButtonNames(DEFAULT_HANGUP_NAMES, ""));
  });

  it("adds End and chat when an older saved setting lacks it", () => {
    expect(hangupButtonNames("Hang up")).toEqual(["Hang up", "End and chat"]);
    expect(hangupButtonNames("Hang up, Leave")).toEqual(["Hang up", "Leave", "End and chat"]);
  });

  it("leaves a setting that already has every required name unchanged", () => {
    const saved = "Hang up, End and chat, End call";
    expect(hangupButtonNames(saved)).toEqual(["Hang up", "End and chat", "End call"]);
    expect(hangupButtonNames("hang up, END AND CHAT")).toEqual(["hang up", "END AND CHAT"]);
  });

  it("keeps Hang up required even if a setting dropped it", () => {
    expect(hangupButtonNames("End call")).toEqual(["End call", "Hang up", "End and chat"]);
  });

  it("the host's call-signals.json lists every required hang-up name", () => {
    const raw = readFileSync(resolve(process.cwd(), "windows/call-signals.json"), "utf8");
    const signals = JSON.parse(raw) as { hangup: string[] };
    for (const name of REQUIRED_HANGUP_NAMES) expect(signals.hangup).toContain(name);
  });
});
