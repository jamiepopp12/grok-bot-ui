import { describe, expect, it } from "vitest";
import { createUtteranceDebouncer, type RosterEntry, type UtteranceCommit } from "../src/secretary/utterance";
import { parseExplicitTransferCommand, resolveSplitTarget } from "../src/secretary/target-match";

// Own roster on purpose: these tests must not depend on bots/wake-map.json (Amazon is not in it yet).
const ROSTER: RosterEntry[] = [
  { id: "claude", name: "Claude - Programmer" },
  { id: "amazon", name: "Amazon" },
  { id: "marge", name: "Marge - Printer" },
  { id: "mickey", name: "Mickey - eBay" },
];

function harness(withUnknownHandler = true) {
  const commits: UtteranceCommit[] = [];
  const unresolved: string[] = [];
  const unknown: string[] = [];
  const logs: string[] = [];
  const deb = createUtteranceDebouncer({
    roster: ROSTER,
    onCommit: (c) => void commits.push(c),
    onUnresolved: (m) => void unresolved.push(m),
    ...(withUnknownHandler ? { onUnknownTarget: (tail: string) => void unknown.push(tail) } : {}),
    log: (m) => void logs.push(m),
  });
  return { deb, commits, unresolved, unknown, logs };
}

describe("fix33 split transfer lead", () => {
  it("commits when the name arrives in the next final", () => {
    const { deb, commits, logs } = harness();
    expect(deb.onFinal("u1", "Okay, let's transfer to", 1000)).toBe("none");
    expect(commits).toHaveLength(0);
    expect(deb.onFinal("u2", "Amazon.", 3000)).toBe("fired");
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({ botId: "amazon", via: "split-lead" });
    expect(logs).toContain("transfer Amazon commit (split lead)");
  });

  it("skips fillers between the lead and the name", () => {
    const { deb, commits } = harness();
    deb.onFinal("u1", "Okay, let's transfer to", 0);
    expect(deb.onFinal("u2", "Um,", 1500)).toBe("none");
    expect(deb.onFinal("u3", "uh, the Amazon", 3000)).toBe("fired");
    expect(commits.map((c) => c.botId)).toEqual(["amazon"]);
  });

  it("ignores the name after the 6 second window", () => {
    const { deb, commits } = harness();
    deb.onFinal("u1", "Okay, let's transfer to", 0);
    expect(deb.onFinal("u2", "Amazon", 7500)).toBe("none");
    expect(commits).toHaveLength(0);
  });

  it("ignores a bare bot name with no lead", () => {
    const { deb, commits, unknown } = harness();
    expect(deb.onFinal("u1", "Amazon", 1000)).toBe("none");
    expect(commits).toHaveLength(0);
    expect(unknown).toHaveLength(0);
  });

  it("uses a pending lead once", () => {
    const { deb, commits } = harness();
    deb.onFinal("u1", "transfer me to", 0);
    deb.onFinal("u2", "Amazon", 1000);
    expect(deb.onFinal("u3", "Amazon", 2000)).toBe("none");
    expect(commits).toHaveLength(1);
  });

  it("never lets the bot's own speech start or finish a transfer", () => {
    const a = harness();
    a.deb.onFinal("u1", "Okay, let's transfer to", 0);
    expect(a.deb.onFinal("b1", "Amazon", 1000, { fromBot: true })).toBe("none");
    expect(a.commits).toHaveLength(0);
    const b = harness();
    b.deb.onFinal("b1", "Okay, let's transfer to", 0, { fromBot: true });
    expect(b.deb.onFinal("u1", "Amazon", 1000)).toBe("none");
    expect(b.commits).toHaveLength(0);
  });

  it("does not commit on a sentence that merely starts with a bot name", () => {
    const { deb, commits } = harness();
    deb.onFinal("u1", "transfer me to", 0);
    expect(deb.onFinal("u2", "Claude is slow today", 1000)).toBe("none");
    expect(commits).toHaveLength(0);
  });

  it("logs, and never asks, when the name is not on the roster", () => {
    const { deb, commits, unresolved, unknown } = harness();
    deb.onFinal("u1", "Okay, let's transfer to", 0);
    expect(deb.onFinal("u2", "Zorgon.", 1000)).toBe("fired");
    expect(deb.onFinal("u3", "Okay, let's transfer to Zorgon", 2000)).toBe("fired");
    expect(unknown).toEqual(["zorgon", "zorgon"]);
    expect(unresolved).toHaveLength(0);
    expect(commits).toHaveLength(0);
  });

  it("keeps the old onUnresolved path when no onUnknownTarget is given", () => {
    const { deb, unresolved } = harness(false);
    deb.onFinal("u1", "Okay, let's transfer to Zorgon", 0);
    expect(unresolved).toHaveLength(1);
  });
});

describe("fix33 garbled and polite leads", () => {
  it.each([
    ["Transform you to Claude", "claude"],
    ["Transferring to Claude", "claude"],
    ["Transfer you to Claude", "claude"],
    ["Let's transfer to Amazon", "amazon"],
    ["transfer me to Amazon", "amazon"],
    ["Okay, uh, let's transfer to, um, Amazon", "amazon"],
  ])("%s -> %s", (text, botId) => {
    expect(parseExplicitTransferCommand(text, ROSTER)).toMatchObject({ kind: "transfer", botId });
  });

  it.each([
    "I'm transferring you to Claude",
    "Do you want me to transfer to Claude?",
    "Tell Claude to transfer to Amazon",
    "Transform the sandwich",
  ])("%s does nothing", (text) => {
    expect(parseExplicitTransferCommand(text, ROSTER).kind).toBe("none");
  });
});

describe("fix33 immediate dispatch", () => {
  it("fires from the final in the same call, with no question", () => {
    const { deb, commits, unresolved } = harness();
    expect(deb.onFinal("u1", "Transform you to Claude", 0)).toBe("fired");
    expect(commits.map((c) => c.botId)).toEqual(["claude"]);
    expect(unresolved).toHaveLength(0);
  });

  it("fires from a partial plus silence, once", () => {
    const { deb, commits } = harness();
    expect(deb.onPartial("p1", "transfer me to Amazon", 0)).toBe("hold");
    expect(deb.tick(500)).toEqual([]);
    expect(deb.tick(1300)).toEqual(["p1"]);
    expect(deb.onFinal("p1", "transfer me to Amazon", 1400)).toBe("duplicate");
    expect(commits).toHaveLength(1);
  });
});

describe("resolveSplitTarget", () => {
  it("classifies replies", () => {
    expect(resolveSplitTarget("Amazon.", ROSTER)).toMatchObject({ kind: "match", botId: "amazon" });
    expect(resolveSplitTarget("um, uh", ROSTER)).toEqual({ kind: "filler" });
    expect(resolveSplitTarget("Amazon?", ROSTER)).toEqual({ kind: "none" });
    expect(resolveSplitTarget("Zorgon", ROSTER)).toEqual({ kind: "unknown", tail: "zorgon" });
    expect(resolveSplitTarget("Claude is slow today", ROSTER)).toEqual({ kind: "none" });
  });
});
