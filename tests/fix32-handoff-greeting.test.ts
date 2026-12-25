import { describe, expect, it } from "vitest";
import { greetingInstruction, transferGreetingInstruction } from "../src/bots/handoff";

/** The quoted example greeting inside the instruction. */
function exampleGreeting(text: string): string {
  const m = text.match(/"([^"]+)"/);
  return m ? m[1] : "";
}

describe("fix32 D2: greetingInstruction", () => {
  const text = greetingInstruction("Claude, Programmer");
  const lower = text.toLowerCase();

  it("requires exactly one sentence of 8 words or fewer", () => {
    expect(lower).toContain("exactly one sentence");
    expect(lower).toContain("8 words or fewer");
  });

  it("example greeting is the bot name plus what do you need, 8 words or fewer", () => {
    const example = exampleGreeting(text);
    expect(example).toContain("Claude, Programmer");
    expect(example.toLowerCase()).toContain("what do you need");
    // The bot name is substituted for the placeholder, so count with the real name as 2 words.
    const words = example.replace("Claude, Programmer", "Claude Programmer").split(/\s+/).filter(Boolean);
    expect(words.length).toBeLessThanOrEqual(8);
    // Two sentences at most in the example: "Hey, I'm X." and "What do you need?"
    expect((example.match(/[.?!]/g) ?? []).length).toBeLessThanOrEqual(2);
  });

  it("simple bot names keep the example at 8 words or fewer", () => {
    const example = exampleGreeting(greetingInstruction("Comic Guy"));
    expect(example.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(8);
  });

  it("forbids recap, summary, 'filled me in' and explanation", () => {
    expect(lower).toContain("no recap");
    expect(lower).toContain("no summary");
    expect(lower).toContain("filled me in");
    expect(lower).toContain("no explanation");
  });

  it("is marked silent and not to be read aloud", () => {
    expect(lower).toContain("silent instruction");
    expect(lower).toContain("do not read aloud");
  });

  it("contains no conversation content, only the bot name varies", () => {
    const a = greetingInstruction("Bamboo Assistant");
    const b = greetingInstruction("Popp Bot");
    expect(a.split("Bamboo Assistant").join("X")).toBe(b.split("Popp Bot").join("X"));
    for (const banned of ["amy", "christmas", "homer", "designer", "called", "asked to be transferred"]) {
      expect(lower.includes(banned)).toBe(false);
    }
  });

  it("is deterministic and handles blank names", () => {
    expect(greetingInstruction("Popp Bot")).toBe(greetingInstruction("Popp Bot"));
    expect(greetingInstruction("  ")).toContain("your bot name");
    expect(greetingInstruction("Claude\n,  Programmer")).toContain("Claude , Programmer");
  });

  it("transferGreetingInstruction is an alias with identical text", () => {
    expect(transferGreetingInstruction("Comic Guy")).toBe(greetingInstruction("Comic Guy"));
  });
});
