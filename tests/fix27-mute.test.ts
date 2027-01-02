import { describe, expect, it } from "vitest";
import { selfMuteCommand } from "../src/secretary/mute";

const UNMUTE: string[] = [
  "un mute",
  "unmute",
  "unmute me",
  "unmute mic",
  "popp unmute",
  "pop unmute",
  "unmute yourself",
  "take me off mute",
  "mic on",
  "turn the mic on",
  "Hey, unmute!",
  "ok popp unmute please",
  "Please unmute now",
  "unmute me please",
  "okay pop unmute now",
  "Popp, un-mute",
];

const MUTE: string[] = [
  "mute",
  "mute mic",
  "mute the mic",
  "mute yourself",
  "popp mute",
  "pop mute",
  "poppy mute",
  "mute popp",
  "go on mute",
  "mic off",
  "turn the mic off",
  "on mute",
  "put me on mute",
  "Hey mute",
  "okay popp mute please",
  "please mute now",
  "Mute.",
];

const NONE: string[] = [
  "",
  "hey",
  "mic",
  "hello popp",
  "mute button",
  "the mute button is broken",
  "don't mute me",
  "I'm not on mute",
  "don't unmute",
  "do not mute",
  "do not unmute",
  "please do not mute",
  "unmute the volume",
  "I think you should mute the mic when the call is quiet",
];

describe("fix27 selfMuteCommand", () => {
  it.each(UNMUTE)("unmute: %s", (phrase) => {
    expect(selfMuteCommand(phrase)).toBe("unmute");
  });

  it.each(MUTE)("mute: %s", (phrase) => {
    expect(selfMuteCommand(phrase)).toBe("mute");
  });

  it.each(NONE)("none: %s", (phrase) => {
    expect(selfMuteCommand(phrase)).toBeNull();
  });
});
