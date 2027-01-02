import { describe, expect, it } from "vitest";
import { isExplicitEndCommand, mayHangUp } from "../src/secretary/hangup-guard";

describe("fix32 I4: the fix31 standalone hang-up phrases still work", () => {
  it.each([
    "Popp Bot hang up",
    "Okay hang up",
    "Alright, Popp Bot, end the call",
    "Hey Popp Bot, hang up now",
    "Goodbye",
    "Bye",
    "Okay, bye bye",
    "Popp Bot goodbye",
    "Hey, that's all",
    "go idle",
    "hangup",
  ])("accepts %s from Jamie", (text) => {
    expect(isExplicitEndCommand(text)).toBe(true);
    expect(mayHangUp(text, false)).toBe(true);
  });

  it.each([
    "hang up and call back",
    "you can hang up",
    "if you hang up",
    "Popp Bot, hang up and call me back",
    "Goodbye to the old plan",
    "Tell him goodbye",
    "when I say bye hang up",
  ])("rejects %s", (text) => {
    expect(isExplicitEndCommand(text)).toBe(false);
  });

  it("never hangs up on bot speech", () => {
    expect(mayHangUp("Bye", true)).toBe(false);
    expect(mayHangUp("Popp Bot hang up", true)).toBe(false);
  });
});
