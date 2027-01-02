import { describe, expect, it } from "vitest";
import { BOTS } from "../src/bots/map";
import { fullRosterLabel, parseExplicitTransferCommand } from "../src/secretary/target-match";
import { createUtteranceDebouncer, type UtteranceCommit } from "../src/secretary/utterance";

const parse = (t: string): string => {
  const c = parseExplicitTransferCommand(t);
  return c.kind === "transfer" ? c.botId : c.kind;
};
const words = (s: string): number => s.split(/[^A-Za-z0-9]+/).filter(Boolean).length;

describe("fix32 A3: loose transfer parsing", () => {
  it.each([
    ["send me to Homer", "homer"],
    ["call Smithers", "smithers"],
    ["transfer to comic book", "comic-book-guy"],
    ["hand me to the lawyer guy Hutz", "lionel"],
    ["get me Moe", "moe"],
    ["talk to Frink", "frink"],
    ["send to Homer", "homer"],
    ["call the programmer", "claude"],
    ["Popp Bot, transfer to Marge", "marge"],
    ["Send me through to Bamboo Assistant.", "bambu"],
    ["Through to Bamboo Assistant", "bambu"],
    ["call Claude", "claude"],
    ["Put me through to Moe", "moe"],
    ["Bamboo Assistant, The Printer One", "bambu"],
    ["Mr. Smithers, Personal Assistant", "smithers"],
    ["Mr. Smithers - Personal Assistant", "smithers"],
    ["transfer to Smithurs", "smithers"],
    ["transfer to Homar", "homer"],
    ["send me to Frinck", "frink"],
    ["transfer to Marj", "marge"],
  ])("%s -> %s", (text, id) => {
    expect(parse(text)).toBe(id);
  });

  // fix36 intentionally rejects garbled leads ("Transformator", "transfer it", "translate into"):
  // they used to transfer in fix32, but they caused false transfers, so they now return "none".
  it.each([
    ["Once we get the, uh, Transformator Claude"],
    ["transfer it Claude"],
    ["translate into Moe"],
  ])("fix36 rejects garbled lead: %s -> none", (text) => {
    expect(parse(text)).toBe("none");
  });

  it.each([
    "tell Homer hi",
    "message Claude",
    "I talked to Homer yesterday",
    "Want me to send you to Mr. Smithers?",
    "You actually want me to translate into Claude right now?",
    "Smithers",
    "Homer",
    "transfer me",
    "get me",
  ])("stays none: %s", (text) => {
    expect(parse(text)).toBe("none");
  });

  it("ties on the accountant", () => {
    const c = parseExplicitTransferCommand("call the accountant");
    expect(c.kind).toBe("tie");
    if (c.kind === "tie") expect(c.candidates.map((x) => x.botId).sort()).toEqual(["kirk", "lisa"]);
  });

  it("bare short names are not full labels", () => {
    expect(fullRosterLabel("Smithers")).toBeNull();
    expect(fullRosterLabel("Homer")).toBeNull();
  });

  it.each(BOTS.filter((b) => words(b.name) <= 5).map((b) => [b.name, b.id]))("transfer to full name %s", (name, id) => {
    expect(parse(`transfer to ${name}`)).toBe(id);
  });

  const roleBots = BOTS.filter((b) => /\s[-–—]\s/.test(b.name) && words(b.name) <= 5);
  it.each(roleBots.map((b) => [b.name, b.id]))("full label forms %s", (name, id) => {
    const [persona = "", role = ""] = name.split(/\s+[-–—]\s+/);
    for (const form of [name, `${persona}, ${role}`]) {
      expect(fullRosterLabel(form)).toBe(id);
      expect(parse(form)).toBe(id);
      expect(parse(`transfer to ${form}`)).toBe(id);
    }
  });
});

describe("fix32 A3: utterance debouncer", () => {
  const make = () => {
    const commits: UtteranceCommit[] = [];
    const misses: Array<string | undefined> = [];
    const d = createUtteranceDebouncer({
      roster: BOTS,
      onCommit: (c) => void commits.push(c),
      onUnresolved: (_m, id) => void misses.push(id),
    });
    return { d, commits, misses };
  };

  it("final rejects garbled leads (fix36)", () => {
    const { d, commits } = make();
    expect(d.onFinal("u1", "Once we get the, uh, Transformator Claude", 0)).toBe("none");
    expect(commits).toEqual([]);
  });

  it("a bare lead is silent", () => {
    const { d, commits, misses } = make();
    expect(d.onFinal("u2", "transfer me", 0)).toBe("none");
    expect(d.onFinal("u3", "get me", 0)).toBe("none");
    expect(commits).toEqual([]);
    expect(misses).toEqual([]);
  });

  it("an unknown name reports a miss with the utterance id", () => {
    const { d, commits, misses } = make();
    expect(d.onFinal("u4", "transfer to Zzyzx Qwerty", 0)).toBe("fired");
    expect(commits).toEqual([]);
    expect(misses).toEqual(["u4"]);
  });

  it("partials hold, silence fires once, an unresolved partial never fires", () => {
    const { d, commits, misses } = make();
    expect(d.onPartial("u5", "send me through to Homar", 0)).toBe("hold");
    expect(d.tick(500)).toEqual([]);
    expect(d.tick(1500)).toEqual(["u5"]);
    expect(d.onFinal("u5", "send me through to Homar", 1600)).toBe("duplicate");
    expect(commits.map((c) => c.botId)).toEqual(["homer"]);
    expect(d.onPartial("u6", "transfer to Zzyzx", 2000)).toBe("hold");
    expect(d.tick(9000)).toEqual([]);
    expect(misses).toEqual([]);
  });

  it("message lines never hold", () => {
    const { d } = make();
    expect(d.onPartial("u7", "tell Homer hi", 0)).toBe("none");
  });
});
