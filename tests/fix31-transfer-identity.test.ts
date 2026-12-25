// @vitest-environment node
//
// fix31: live-bot identity from speech, explicit transfer command parsing, the Claude roster entry,
// the verified/retried hang-up in the transfer runner, and the "no text sent to the target bot" handoff.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type { GrokUiState } from "../src/secretary/call-signals";
import { detectLiveBotFromSpeech } from "../src/secretary/live-identity";
import { parseExplicitTransferCommand } from "../src/secretary/target-match";
import { createTransferRunner, type HangupMethod, type UiaPort } from "../src/secretary/transfer";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface WakeBot {
  id: string;
  name: string;
  wakePhrase: string;
  aliases: string[];
  chatUrl?: string | null;
}

function loadRoster(): WakeBot[] {
  const raw = readFileSync(resolve(ROOT, "bots/wake-map.json"), "utf8");
  return (JSON.parse(raw) as { bots: WakeBot[] }).bots;
}

describe("fix31: detectLiveBotFromSpeech", () => {
  it.each([
    ["This is Claude, Consultant.", "claude", "self-intro"],
    ["it's Claude", "claude", "self-intro"],
    ["it\u2019s Claude", "claude", "self-intro"],
    ["Claude here", "claude", "self-intro"],
    ["This is Elizabeth Hoover, teacher.", "elizabeth", "self-intro"],
    ["Putting you through to Claude Programmer", "claude", "native-transfer"],
    ["Hey Jamie, it's Claude, programmer, Elizabeth Hoover, teacher filled me in.", "claude", "self-intro"],
  ] as const)("positive: %s", (speech, botId, kind) => {
    const hit = detectLiveBotFromSpeech(speech);
    expect(hit).not.toBeNull();
    expect(hit?.botId).toBe(botId);
    expect(hit?.kind).toBe(kind);
  });

  it("returns the roster bot name, not what was heard", () => {
    const claude = loadRoster().find((b) => b.id === "claude");
    expect(claude).toBeDefined();
    expect(detectLiveBotFromSpeech("This is Claude, Consultant.")?.botName).toBe(claude?.name);
  });

  it("the latest announcement in the transcript wins", () => {
    const hit = detectLiveBotFromSpeech("This is Claude. Putting you through to Elizabeth.");
    expect(hit).toMatchObject({ botId: "elizabeth", kind: "native-transfer" });
  });

  it.each([
    "Transfer Media, Claude",
    "ask Claude",
    "Claude wrote that code",
    "what did Claude say",
    "I like Claude",
  ])("negative (command or plain mention): %s", (speech) => {
    expect(detectLiveBotFromSpeech(speech)).toBeNull();
  });

  it("empty speech detects nothing", () => {
    expect(detectLiveBotFromSpeech("")).toBeNull();
  });
});

describe("fix31: parseExplicitTransferCommand", () => {
  it('"Transfer to Miss Hoover" resolves to Elizabeth', () => {
    expect(parseExplicitTransferCommand("Transfer to Miss Hoover")).toMatchObject({
      kind: "transfer",
      botId: "elizabeth",
    });
  });

  it('"Transfer Media, Claude" (ASR mangling of "transfer me to") resolves to Claude', () => {
    expect(parseExplicitTransferCommand("Transfer Media, Claude")).toMatchObject({
      kind: "transfer",
      botId: "claude",
    });
  });

  it('"Okay, transfer me back to Claude." resolves to Claude', () => {
    expect(parseExplicitTransferCommand("Okay, transfer me back to Claude.")).toMatchObject({
      kind: "transfer",
      botId: "claude",
    });
  });

  it.each(["Transfer to the programmer", "Transfer to Claude - Consultant", "transfer to Claude Programmer"])(
    "Claude roster aliases resolve: %s",
    (speech) => {
      expect(parseExplicitTransferCommand(speech)).toMatchObject({ kind: "transfer", botId: "claude" });
    },
  );

  it("a long sentence that only mentions Upwork is not a command", () => {
    const speech = "when I talk to Upwork about a specific job, I'd like it to pull up that job inform";
    expect(parseExplicitTransferCommand(speech)).toEqual({ kind: "none" });
  });

  it("a bare bot name is not a command", () => {
    expect(parseExplicitTransferCommand("Claude")).toEqual({ kind: "none" });
  });
});

describe("fix31: roster entry for Claude (bots/wake-map.json)", () => {
  const claude = loadRoster().find((b) => b.id === "claude");

  it('is named "Claude - Programmer"', () => {
    expect(claude).toBeDefined();
    expect(claude?.name).toBe("Claude - Programmer");
  });

  it("answers to Claude and the programmer/consultant spellings", () => {
    const aliases = (claude?.aliases ?? []).map((a) => a.toLowerCase());
    // The plain "Claude" lives in wakePhrase, the rest are aliases.
    const phrases = [claude?.wakePhrase ?? "", ...(claude?.aliases ?? [])].map((a) => a.toLowerCase());
    expect(phrases).toContain("claude");
    expect(aliases).toContain("claude programmer");
    expect(aliases).toContain("claude-programmer");
    expect(aliases).toContain("the programmer");
    expect(aliases).toContain("claude - consultant");
  });
});

// ---------------------------------------------------------------- transfer runner

function ui(partial: Partial<GrokUiState> = {}): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

const HOMER = { botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" };
const OPTS = { pollMs: 100, endTimeoutMs: 500, modalTimeoutMs: 500, startTimeoutMs: 500, verifyTimeoutMs: 2000 };

/**
 * Fake Grok Bot on a virtual clock. A live call is up at the start.
 * `endsOnAttempt`: the Hang up click number (1-based) that really ends the call. Earlier clicks report ok
 * but leave the call live. null means the call never ends.
 */
function makeSim(endsOnAttempt: number | null) {
  let clock = 0;
  let state = ui({ hangup: true, mute: "off" });
  let hangupClicks = 0;
  const calls: string[] = [];
  const hangupVisibleAtOpen: boolean[] = [];
  const next = (partial: Partial<GrokUiState>): void => {
    state = ui({ ...partial, seq: state.seq + 1 });
  };
  const port: UiaPort = {
    async snapshot() {
      return { ...state };
    },
    async clickHangup(method?: HangupMethod) {
      hangupClicks += 1;
      calls.push(`hangup:${method ?? "invoke"}`);
      if (endsOnAttempt !== null && hangupClicks >= endsOnAttempt) next({});
      return { ok: true };
    },
    async openDeepLink(url) {
      calls.push(`open:${url}`);
      hangupVisibleAtOpen.push(state.hangup);
      next({ start: true });
      return { ok: true };
    },
    async clickSidebarBot(name) {
      calls.push(`sidebar:${name}`);
      hangupVisibleAtOpen.push(state.hangup);
      next({ start: true });
      return { ok: true };
    },
    async clickEndAndChat() {
      calls.push("end-and-chat");
      return { ok: true };
    },
    async clickStartVoiceChat() {
      calls.push("start");
      next({ hangup: true, mute: "off" });
      return { ok: true };
    },
    async clickMuteToggle() {
      calls.push("mute-toggle");
      return { ok: true };
    },
    async boostVolume() {
      return { ok: true, before: 1, after: 1 };
    },
    async sleep(ms) {
      clock += ms;
    },
    now() {
      return clock;
    },
  };
  return { port, calls, hangupVisibleAtOpen };
}

describe("fix31: transfer runner retries a stuck hang-up", () => {
  it("first hang-up leaves the call live, the legacy retry ends it, and the target opens only after Hang up is gone", async () => {
    const sim = makeSim(2);
    const outcome = await createTransferRunner(sim.port, OPTS).startCall(HOMER, "popp-bot");
    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect(sim.calls).toEqual(["hangup:invoke", "hangup:legacy", `open:${HOMER.chatUrl}`, "start"]);
    expect(sim.hangupVisibleAtOpen).toEqual([false]);
  });

  it("the third attempt (plain invoke again) can still end the call", async () => {
    const sim = makeSim(3);
    const outcome = await createTransferRunner(sim.port, OPTS).startCall(HOMER, "popp-bot");
    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect(sim.calls).toEqual(["hangup:invoke", "hangup:legacy", "hangup:invoke", `open:${HOMER.chatUrl}`, "start"]);
    expect(sim.hangupVisibleAtOpen).toEqual([false]);
  });

  it("a call that ends on the first click needs no retry", async () => {
    const sim = makeSim(1);
    const outcome = await createTransferRunner(sim.port, OPTS).startCall(HOMER, "popp-bot");
    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect(sim.calls).toEqual(["hangup:invoke", `open:${HOMER.chatUrl}`, "start"]);
  });

  it("all attempts failing ends end-failed and the target is never opened", async () => {
    const sim = makeSim(null);
    const outcome = await createTransferRunner(sim.port, OPTS).startCall(HOMER, "popp-bot");
    expect(outcome).toMatchObject({ ok: false, botId: "homer", reason: "end-failed", stage: "ending-old-call" });
    expect(sim.calls).toEqual(["hangup:invoke", "hangup:legacy", "hangup:invoke"]);
    expect(sim.calls.some((c) => c.startsWith("open:") || c.startsWith("sidebar:") || c === "start")).toBe(false);
    expect(sim.hangupVisibleAtOpen).toEqual([]);
  });
});

describe("fix31: handoff sends no text to the target bot", () => {
  const ALLOWED_CLICKS = ["clickHangup", "openDeepLink", "clickSidebarBot", "clickStartVoiceChat"];

  /** Wraps every port method so each call is recorded by name. */
  function recorded(port: UiaPort) {
    const names: string[] = [];
    const wrapped = Object.fromEntries(
      Object.entries(port).map(([key, fn]) => [
        key,
        (...args: unknown[]) => {
          names.push(key);
          return (fn as (...a: unknown[]) => unknown)(...args);
        },
      ]),
    ) as unknown as UiaPort;
    return { port: wrapped, names };
  }

  const cases: Array<[string, { botId: string; name: string; chatUrl: string | null }, string]> = [
    ["deep link", HOMER, "openDeepLink"],
    ["sidebar", { botId: "homer", name: "Homer", chatUrl: null }, "clickSidebarBot"],
  ];

  it.each(cases)("port calls on a %s transfer are only hang-up, open, start (plus reads)", async (_label, target, opener) => {
    const sim = makeSim(1);
    const rec = recorded(sim.port);
    const outcome = await createTransferRunner(rec.port, OPTS).startCall(target, "popp-bot");
    expect(outcome).toMatchObject({ ok: true, botId: "homer" });

    const clicks = rec.names.filter((n) => n.startsWith("click") || n.startsWith("open"));
    expect(new Set(clicks)).toEqual(new Set(["clickHangup", opener, "clickStartVoiceChat"]));
    for (const name of clicks) expect(ALLOWED_CLICKS).toContain(name);
    expect(rec.names.some((n) => /send|message|text|paste|type/i.test(n))).toBe(false);
  });

  it("source: transfer.ts only ever calls known UiaPort methods (no send/message method)", () => {
    const src = readFileSync(resolve(ROOT, "src/secretary/transfer.ts"), "utf8");
    const used = new Set<string>();
    for (const m of src.matchAll(/\bport\.(\w+)/g)) used.add(m[1] ?? "");
    const allowed = new Set([
      "snapshot",
      "clickHangup",
      "openDeepLink",
      "clickSidebarBot",
      "clickEndAndChat",
      "clickStartVoiceChat",
      "clickMuteToggle",
      "boostVolume",
      "sleep",
      "now",
      "log",
    ]);
    for (const name of used) expect(allowed.has(name), `unexpected port.${name}`).toBe(true);
    expect([...used].some((n) => /send|message|text|paste|type/i.test(n))).toBe(false);
  });
});
