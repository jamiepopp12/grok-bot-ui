// @vitest-environment node
//
// fix34: a transfer phrase said mid-sentence on a live call ("... Send me back to PopBot.") moves the call at once,
// and the same line is never buffered or replayed as a wake.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BOTS } from "../src/bots/map";
import {
  findTransferLead,
  liveLineRoute,
  parseExplicitTransferCommand,
  parseMidSentenceTransfer,
  type MatchBot,
} from "../src/secretary/target-match";
import { createUtteranceDebouncer, type UtteranceCommit } from "../src/secretary/utterance";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Own roster: the phrase tests must not depend on bots/wake-map.json. The exact-line test also runs on the real BOTS.
const ROSTER: MatchBot[] = [
  { id: "popp-bot", name: "Popp Bot", wakePhrase: "Popp Bot", aliases: ["pop bot", "popbot"] },
  { id: "claude", name: "Claude - Programmer" },
  { id: "homer", name: "Homer" },
  { id: "marge", name: "Marge - Printer" },
  { id: "smithers", name: "Mr. Smithers - Personal Assistant" },
];

const LINE = "No, no, those are. No, I'm just showing them the app. Send me back to PopBot.";
const parse = (text: string, roster: readonly MatchBot[] = ROSTER): string => {
  const c = parseExplicitTransferCommand(text, roster);
  return c.kind === "transfer" ? c.botId : c.kind;
};

describe("fix34: the real log line", () => {
  it("is not an anchored lead (fix33 missed it) but is a lead anywhere", () => {
    expect(findTransferLead(LINE)).toBeNull();
    expect(findTransferLead(LINE, true)).not.toBeNull();
  });

  it("resolves to Popp Bot on the test roster and on the real roster", () => {
    expect(parse(LINE)).toBe("popp-bot");
    expect(parse(LINE, BOTS)).toBe("popp-bot");
    expect(liveLineRoute(LINE, () => false).cmd).toMatchObject({ kind: "transfer", botId: "popp-bot" });
  });

  it("a trailing question mark is not a mid-sentence request", () => {
    expect(parse(LINE.replace(/\.$/, "?"))).toBe("none");
  });
});

describe("fix34: mid-sentence strong phrases", () => {
  it.each([
    ["Hold on a second, transfer me to Claude", "claude"],
    ["Okay that's enough of that. Switch me to Homer please", "homer"],
    ["Yeah I'm done here, put me through to Marge", "marge"],
    ["Never mind that, connect me to Smithers", "smithers"],
    ["Wait. Send me over to Homar", "homer"],
    ["Actually, send me to the programmer", "claude"],
    ["I think we should go back to Claude", "claude"],
    ["All done here. Back to Marge", "marge"],
    ["Alright we're finished, back to Popp Bot", "popp-bot"],
    ["No, no, I'm done. Send me back to Pop Bot", "popp-bot"],
  ])("%s -> %s", (text, botId) => {
    expect(parse(text)).toBe(botId);
  });

  it("partial names work on the real roster", () => {
    expect(parse("That's fine. Switch me to Hoover", BOTS)).toBe("elizabeth");
    expect(parse("No wait, send me to the programmer", BOTS)).toBe("claude");
  });

  it("keeps the anchored behaviour, polite questions included", () => {
    expect(parse("Can you transfer me to Claude?")).toBe("claude");
    expect(parse("Okay, transfer me back to Claude.")).toBe("claude");
    expect(parse("Transfer me to Claude")).toBe("claude");
  });

  it("the debouncer still commits an anywhere lead", () => {
    const commits: UtteranceCommit[] = [];
    const d = createUtteranceDebouncer({ roster: ROSTER, onCommit: (c) => void commits.push(c), onUnresolved: () => undefined });
    expect(d.onFinal("u1", "No, I'm done. Send me back to Claude", 0)).toBe("fired");
    expect(commits.map((c) => c.botId)).toEqual(["claude"]);
  });
});

describe("fix34: no dispatch", () => {
  it.each([
    "No wait, can you send me to Claude?",
    "Should I send you to Homer?",
    "Do you want me to send you back to PopBot?",
    "So when I say send me to Claude, what happens",
    "Do you want me to transfer to Claude",
    "Let me know if you want me to go back to Claude",
    "I'm transferring you to Claude",
    "I'll send you to Claude",
    "I'm going to send you back to Homer",
    "I'm going to send you back to PopBot",
    "Okay, I'll transfer you back to Marge now",
  ])("question or narration stays none: %s", (text) => {
    expect(parse(text)).toBe("none");
  });

  it.each([
    "Transferring you to Claude",
    "Sure thing. Transferring you to Claude now",
    "I'll send you to Homer",
    "I'm going to send you back to PopBot",
  ])("narration is never a mid-sentence transfer: %s", (text) => {
    expect(parseMidSentenceTransfer(text, ROSTER).kind).toBe("none");
  });

  it.each([
    "I'll get back to you tomorrow",
    "Let me get back to the drawing board",
    "We're going back to the office",
    "Back to work",
    "Go back to sleep",
    "Go back to Homer and tell him hi",
  ])("ordinary back to stays none: %s", (text) => {
    expect(parse(text)).toBe("none");
  });

  it("also none on the real roster", () => {
    expect(parse("I'll get back to you tomorrow", BOTS)).toBe("none");
  });
});

describe("fix34: liveLineRoute (the live-call decision, pure)", () => {
  it("consumes the real line as a transfer, so no wake is ever looked at", () => {
    const r = liveLineRoute(LINE, () => false, ROSTER);
    expect(r).toMatchObject({ via: "mid-sentence", ignoredBot: false, cmd: { kind: "transfer", botId: "popp-bot" } });
  });

  it("a wake-only line is not a transfer, so the wake check still runs for it", () => {
    expect(liveLineRoute("Hey Popp Bot, are you there", () => false, ROSTER).cmd.kind).toBe("none");
    expect(liveLineRoute("Popp Bot", () => false, ROSTER).cmd.kind).toBe("none");
  });

  it("a mid-sentence phrase heard as bot speech is ignored", () => {
    expect(liveLineRoute(LINE, () => true, ROSTER)).toMatchObject({ via: "mid-sentence", ignoredBot: true });
  });

  it("an anchored command is not ignored, a bare label heard as bot speech is", () => {
    expect(liveLineRoute("Transfer me to Claude", () => true, ROSTER)).toMatchObject({ via: "anchored", ignoredBot: false });
    expect(liveLineRoute("Mr. Smithers, Personal Assistant", () => true, ROSTER)).toMatchObject({ via: "bare-label", ignoredBot: true });
  });

  it("does not ask the bot-speech gate when the line has no transfer", () => {
    let asked = 0;
    liveLineRoute("I'll get back to you tomorrow", () => { asked += 1; return true; }, ROSTER);
    expect(asked).toBe(0);
  });
});

describe("fix34: nothing is buffered for a handled transfer", () => {
  const src = readFileSync(resolve(ROOT, "src/renderer/useSecretary.ts"), "utf8");
  const start = src.indexOf("const liveCallCommand = ");
  const end = src.indexOf("const handleFinalText = ", start);
  const body = src.slice(start, end);

  it("liveCallCommand is found", () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
  });

  it("liveCallCommand routes the transfer before it looks for a wake", () => {
    const route = body.indexOf("liveLineRoute(");
    const ignored = body.indexOf('if (cmd.kind === "transfer" && route.ignoredBot) {');
    const transfer = body.indexOf('if (cmd.kind === "transfer") {');
    const wake = body.indexOf("poppAddress(");
    expect(route).toBeGreaterThan(-1);
    expect(ignored).toBeGreaterThan(route);
    expect(transfer).toBeGreaterThan(ignored);
    expect(wake).toBeGreaterThan(transfer);
  });

  it("the ignored-bot branch and the transfer branch both consume the line (return true)", () => {
    const ignored = body.indexOf('if (cmd.kind === "transfer" && route.ignoredBot) {');
    const transfer = body.indexOf('if (cmd.kind === "transfer") {');
    const wake = body.indexOf("poppAddress(");
    expect(body.slice(ignored, transfer)).toContain("return true;");
    expect(body.slice(transfer, wake)).toContain("return true;");
  });

  it("the wake buffer is reachable only through the wake check at the bottom", () => {
    const wake = body.indexOf("poppAddress(");
    const calls = src.split("handleWakeWhileLive(").length - 1;
    expect(calls).toBe(1);
    expect(body.indexOf("handleWakeWhileLive(")).toBeGreaterThan(wake);
  });
});
