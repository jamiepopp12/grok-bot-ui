import { describe, expect, it } from "vitest";
import { isExplicitEndCommand, mayHangUp } from "../src/secretary/hangup-guard";

describe("fix32 H4 hang-up wording", () => {
  it.each([
    "hang up",
    "please hang up",
    "end this call",
    "end the call",
    "let's end this call",
    "let's just end this call",
    "let us end this call",
    "ok end the call",
    "okay, hang up",
    "alright hang up",
    "so end the call",
    "That's all good. So, let's just end this call.",
    "that's all, hang up now",
  ])("accepts %j", (text) => {
    expect(isExplicitEndCommand(text)).toBe(true);
  });

  it.each([
    "if you hang up",
    "when you hang up the call",
    "hang up and call back",
    "you can hang up",
    "let's end this call and call back",
    "ok",
    "let's talk about the call",
  ])("rejects %j", (text) => {
    expect(isExplicitEndCommand(text)).toBe(false);
  });

  it("never acts on bot speech", () => {
    expect(mayHangUp("let's end this call", true)).toBe(false);
    expect(mayHangUp("let's end this call", false)).toBe(true);
  });
});
