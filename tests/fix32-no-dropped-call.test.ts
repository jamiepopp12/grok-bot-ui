import { describe, expect, it } from "vitest";
import { createBotSpeechMemory, isExplicitEndCommand, mayHangUp } from "../src/secretary/hangup-guard";

/** Reproduces the 17:56:57-17:57:08Z sequence from desk.log. */
describe("fix32 G: calls never drop unless Jamie says to end the call", () => {
  it("does not hang up on 'Hang up and call back.' (Ned's TTS, matcher and model paths)", () => {
    const mem = createBotSpeechMemory();
    const t0 = Date.parse("2026-01-01T17:56:57.869Z");
    // Ned was speaking: the mic hears its own call audio.
    mem.add("from Luna to Leo, a male voice.", t0);
    const t1 = t0 + 3135;
    expect(isExplicitEndCommand("Hang up and call back.")).toBe(false);
    expect(mayHangUp("Hang up and call back.", false)).toBe(false);
    // Even if it were a bare command, bot-speech context blocks it.
    mem.add("Hang up and call back.", t1);
    expect(mem.matches("Hang up and call back.", t1 + 2945)).toBe(true);
    expect(mayHangUp("Hang up and call back.", true)).toBe(false);
  });

  it("never treats conditional or instructional phrases as hangups", () => {
    for (const text of ["you can hang up", "if you hang up", "hang up and call back", "please hang up and call me back", "should I hang up"]) {
      expect(mayHangUp(text, false)).toBe(false);
    }
  });

  it("ignores even a bare 'hang up' when it is bot speech", () => {
    expect(mayHangUp("hang up", true)).toBe(false);
  });

  it("still ends the call on explicit commands from Jamie", () => {
    for (const text of ["Hang up", "hang up.", "End the call", "end call", "Goodbye, end call", "please end the call"]) {
      expect(mayHangUp(text, false)).toBe(true);
    }
  });

  it("bot speech memory expires", () => {
    const mem = createBotSpeechMemory(1000);
    mem.add("hang up", 0);
    expect(mem.matches("hang up", 500)).toBe(true);
    expect(mem.matches("hang up", 5000)).toBe(false);
  });
});
