import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundledRoster, decideTransfer } from "../src/bots/desk-route";

const here = dirname(fileURLToPath(import.meta.url));

describe("fix39: transfer without confirmation", () => {
  it("transfers directly on a clear match", () => {
    const claude = decideTransfer("transfer me to Claude - Programmer");
    expect(claude.kind).toBe("transfer");
    if (claude.kind === "transfer") expect(claude.botId).toBe("claude");

    const homer = decideTransfer("transfer me to Homer");
    expect(homer.kind).toBe("transfer");
    if (homer.kind === "transfer") expect(homer.botId).toBe("homer");
  });

  it("transfers directly in the old confirm band (0.72-0.82)", () => {
    const bets = decideTransfer("transfer me to Bets");
    expect(bets.kind).toBe("transfer");
    if (bets.kind === "transfer") expect(bets.botId).toBe("betsy");
    expect(bets.log).toContain("betsy:0.80");

    const bamb = decideTransfer("transfer me to Bamb");
    expect(bamb.kind).toBe("transfer");
    if (bamb.kind === "transfer") expect(bamb.botId).toBe("bambu");
    expect(bamb.log).toContain("bambu:0.80");
  });

  it("returns a miss with 'tie' in the log when the second bot is within 0.05", () => {
    const tie = decideTransfer("transfer me to Claude - Programmer Gemini - Consultant");
    expect(tie.kind).toBe("miss");
    expect(tie.log).toContain("tie:claude,gemini");
  });

  it("returns a plain miss below the threshold, with no tie", () => {
    const miss = decideTransfer("transfer me to zxqv plorf");
    expect(miss.kind).toBe("miss");
    expect(miss.log).not.toContain("tie");
  });

  it("never returns 'confirm' for any roster name", () => {
    const roster = bundledRoster();
    expect(roster.length).toBeGreaterThan(0);
    for (const bot of roster) {
      const decision = decideTransfer(`transfer me to ${bot.name}`);
      expect(decision.kind, `roster name: ${bot.name}`).not.toBe("confirm");
    }
  });

  it("useDesk.ts no longer contains the 'Did you mean' prompt", () => {
    const source = readFileSync(resolve(here, "../src/renderer/useDesk.ts"), "utf8");
    expect(source).not.toContain("Did you mean");
  });
});
