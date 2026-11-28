import { describe, expect, it } from "vitest";
import { hearDesk } from "../src/bots/calls";
import { decideTransfer, splitRoleLabel } from "../src/bots/desk-route";

const LINES = [
  "Transfer me to comic book guys.",
  "Okay, let's try to connect a comic book guide.",
  "No, it's a bot on my grok bot. It's comic book guy.",
] as const;

describe("desk transfer of the laptop lines", () => {
  it("shows why 1.0.13 sent the first line to chat when the saved prefixes omit transfer me to", () => {
    const stale = hearDesk(LINES[0], "loose", {
      transfer: ["transfer to", "switch to", "call", "go to", "get me", "put me through to"],
      hangup: [],
    });
    expect(stale.type).toBe("none");
    expect(hearDesk(LINES[0]).type).toBe("wake");
  });

  it("routes a transfer only when the command starts the line", () => {
    const first = decideTransfer(LINES[0], {
      phrases: ["transfer to"],
      labels: ["Comic Book Guy - Technology", "Duffman - Home Manager"],
    });
    expect(first.kind).toBe("transfer");
    if (first.kind === "transfer") expect(first.botId).toBe("comic-book-guy");
    for (const line of LINES.slice(1)) {
      expect(decideTransfer(line).kind, line).toBe("none");
    }
    for (const line of ["transfer me to comic book diet", "transfer to comic book gay", "connect me to comic book guide"]) {
      const decision = decideTransfer(line);
      expect(decision.kind, line).toBe("transfer");
      if (decision.kind === "transfer") expect(decision.botId).toBe("comic-book-guy");
    }
  });

  it("asks when the name is weak, accepts yes, and does not steal a passing mention", () => {
    const weak = decideTransfer("transfer me to the fridge");
    expect(weak.kind === "transfer" || weak.kind === "confirm" || weak.kind === "miss").toBe(true);
    expect(weak.kind).not.toBe("none");
    const pending = { id: "comic-book-guy", name: "Comic Book Guy" };
    expect(decideTransfer("yes", { pending }).kind).toBe("yes");
    expect(decideTransfer("nope", { pending }).kind).toBe("no");
    expect(decideTransfer("I like Homer").kind).toBe("none");
    expect(decideTransfer("I read a comic book").kind).toBe("none");
    expect(decideTransfer("hey homer what is the type").kind).toBe("none");
    expect(splitRoleLabel("Duffman - Home Manager")).toEqual({ character: "Duffman", role: "Home Manager" });
  });
});
