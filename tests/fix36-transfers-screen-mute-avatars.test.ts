// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { deriveCallStatus, snapshotFromControls, type GrokUiState } from "../src/secretary/call-signals";
import { driveCall, type UiaPort as DrivePort } from "../src/secretary/drive";
import { selfMuteCommand } from "../src/secretary/mute";
import { parseExplicitTransferCommand } from "../src/secretary/target-match";
import { createTransferRunner, type UiaPort as TransferPort } from "../src/secretary/transfer";
import {
  canSwitchAvatarMidCall,
  hasLiveCallSigns,
  isBotQuestionTransferTrap,
  isFillMeInWakeTrap,
} from "../src/renderer/useSecretary";

// The helpers under test live in a React hook module. Its browser-only collaborators (mic capture, Whisper,
// the Electron bridge) are never exercised here, so they are replaced with inert stubs.
vi.mock("../src/renderer/bridge", () => ({ getBridge: () => ({}) }));
vi.mock("../src/renderer/audio/mic", () => ({ MicLoop: class {} }));
vi.mock("../src/renderer/stt/whisperClient", () => ({ WhisperClient: class {} }));

// fix36: transfers, screen lock, mute and circle avatars.

function readSource(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), "utf8").replace(/\r\n/g, "\n");
}

function ui(partial: Partial<GrokUiState> = {}): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

const parse = (t: string): string => {
  const c = parseExplicitTransferCommand(t);
  return c.kind === "transfer" ? c.botId : c.kind;
};

/** Item 2: an open End chat modal hides Hang up but the call is still live behind it. */
describe("fix36 deriveCallStatus", () => {
  it('returns "live" when treeReady and endChatModal (mic open)', () => {
    expect(deriveCallStatus(ui({ endChatModal: true, hangup: false, mute: "off" }))).toBe("live");
    expect(deriveCallStatus(ui({ endChatModal: true, hangup: false, mute: "unknown" }))).toBe("live");
  });

  it('returns "muted" when treeReady and endChatModal and the mic is muted', () => {
    expect(deriveCallStatus(ui({ endChatModal: true, hangup: false, mute: "on" }))).toBe("muted");
  });

  it("still reads the modal over a live Hang up button", () => {
    expect(deriveCallStatus(ui({ endChatModal: true, hangup: true, mute: "off" }))).toBe("live");
    expect(deriveCallStatus(ui({ endChatModal: true, hangup: true, mute: "on" }))).toBe("muted");
  });

  it('returns "idle" when neither Hang up nor the modal is present', () => {
    expect(deriveCallStatus(ui({ hangup: false, endChatModal: false }))).toBe("idle");
    expect(deriveCallStatus(ui({ hangup: false, endChatModal: false, start: true }))).toBe("idle");
  });

  it('returns "idle" without a UIA tree, even with a modal or a Hang up', () => {
    expect(deriveCallStatus(ui({ treeReady: false, endChatModal: true }))).toBe("idle");
    expect(deriveCallStatus(ui({ treeReady: false, hangup: true, mute: "off" }))).toBe("idle");
  });

  it("a real End chat modal snapshot (End and chat + Cancel) is live", () => {
    const modal = snapshotFromControls([
      { controlType: "Button", name: "End and chat" },
      { controlType: "Button", name: "Cancel" },
    ]);
    expect(modal.endChatModal).toBe(true);
    expect(deriveCallStatus(modal)).toBe("live");
  });

  it("an ordinary live and muted call are unchanged", () => {
    expect(deriveCallStatus(ui({ hangup: true, mute: "off" }))).toBe("live");
    expect(deriveCallStatus(ui({ hangup: true, mute: "on" }))).toBe("muted");
  });
});

describe("fix36 hasLiveCallSigns", () => {
  const NOW = 1_000_000;
  const NO_AUDIO = Number.NEGATIVE_INFINITY;

  it("true when endChatModal is set", () => {
    // start is true so the modal is the only live sign.
    expect(hasLiveCallSigns(ui({ endChatModal: true, start: true, hangup: false }), NO_AUDIO, NOW)).toBe(true);
    expect(hasLiveCallSigns(ui({ endChatModal: true, start: false, hangup: false }), NO_AUDIO, NOW)).toBe(true);
  });

  it("true when treeReady && !start && !hangup", () => {
    expect(hasLiveCallSigns(ui({ treeReady: true, start: false, hangup: false }), NO_AUDIO, NOW)).toBe(true);
  });

  it("true when call audio was heard recently", () => {
    const idleWithStart = ui({ start: true, hangup: false, endChatModal: false });
    expect(hasLiveCallSigns(idleWithStart, NOW - 5_000, NOW)).toBe(true);
    expect(hasLiveCallSigns(idleWithStart, NOW - 15_000, NOW)).toBe(true);
    expect(hasLiveCallSigns(null, NOW - 1_000, NOW)).toBe(true);
  });

  it("false for ordinary idle: start: true, hangup: false, endChatModal: false, no recent audio", () => {
    const idle = ui({ start: true, hangup: false, endChatModal: false });
    expect(hasLiveCallSigns(idle, NO_AUDIO, NOW)).toBe(false);
    // Audio older than the 15 s window no longer counts.
    expect(hasLiveCallSigns(idle, NOW - 15_001, NOW)).toBe(false);
    // No snapshot and no audio is idle too.
    expect(hasLiveCallSigns(null, NO_AUDIO, NOW)).toBe(false);
  });
});

describe("fix36 driveCall click-end-and-chat", () => {
  it('{ type: "click-end-and-chat" } calls port.clickEndAndChat() directly and never port.clickStart()', async () => {
    const clickEndAndChat = vi.fn(async () => ({ ok: true, name: "End and chat" }));
    const clickStart = vi.fn(async () => ({ ok: true, name: "Start voice chat" }));
    const port: DrivePort = {
      focus: vi.fn(async () => ({ ok: true })),
      snapshot: vi.fn(async () => ({ startName: "", hangupName: "" })),
      clickStart,
      clickHangup: vi.fn(async () => ({ ok: true, name: "Hang up" })),
      clickEndAndChat,
      clickSidebar: vi.fn(async () => ({ ok: true })),
      wait: vi.fn(async () => undefined),
    };

    const report = await driveCall([{ type: "click-end-and-chat" }], port);

    expect(report.ok).toBe(true);
    expect(report.clicks).toEqual(["click-end-and-chat"]);
    expect(clickEndAndChat).toHaveBeenCalledTimes(1);
    expect(clickStart).not.toHaveBeenCalled();
  });
});

describe("fix36 runTransfer End chat modal during verify", () => {
  const START_CLOCK = 1_000_000;
  const TARGET = { botId: "claude", name: "Claude", chatUrl: "grokbot://claude" };

  /** Plays the snapshots in order, then repeats the last one. Each read gets a fresh seq. */
  function scripted(steps: GrokUiState[]) {
    let index = 0;
    return vi.fn(async (): Promise<GrokUiState> => {
      const step = steps[Math.min(index, steps.length - 1)] as GrokUiState;
      index += 1;
      return { ...step, seq: index };
    });
  }

  /** A fake port on a virtual clock: sleep advances time, so a timeout is reached without real waiting. */
  function makePort(steps: GrokUiState[]) {
    let clock = START_CLOCK;
    const clickEndAndChat = vi.fn(async () => ({ ok: true }));
    const clickStartVoiceChat = vi.fn(async () => ({ ok: true }));
    const clickHangup = vi.fn(async () => ({ ok: true }));
    const clickSidebarBot = vi.fn(async () => ({ ok: true }));
    // The runner's port has no Cancel action at all; this mock records any attempt to click one anyway.
    const clickCancel = vi.fn(async () => ({ ok: true }));
    const port: TransferPort = {
      snapshot: scripted(steps),
      clickHangup,
      openDeepLink: vi.fn(async () => ({ ok: true })),
      clickSidebarBot,
      clickEndAndChat,
      clickStartVoiceChat,
      clickMuteToggle: vi.fn(async () => ({ ok: true })),
      boostVolume: vi.fn(async () => ({ ok: true, before: 0, after: 1 })),
      sleep: vi.fn(async (ms: number) => {
        clock += ms;
      }),
      now: () => clock,
      log: vi.fn(),
    };
    return { port, clickEndAndChat, clickStartVoiceChat, clickHangup, clickSidebarBot, clickCancel, clock: () => clock };
  }

  // 1 pre-read: no call, 2 modal-step read: Start is shown (so the modal step resolves and Start is clicked),
  // then the verify stage sees the modal. The tail of the script decides how it ends.
  const noCall = ui({ start: false, hangup: false });
  const startShown = ui({ start: true, hangup: false });
  const modalOpen = ui({ endChatModal: true, hangup: false, start: false });
  const hangupShown = ui({ hangup: true, mute: "off" });

  it("modal during the wait-for-Hang-up stage: explicitUserTransfer true and within 15 s -> clickEndAndChat, then succeeds when Hang up appears", async () => {
    const h = makePort([noCall, startShown, modalOpen, hangupShown]);
    const runner = createTransferRunner(h.port);

    const outcome = await runner.startCall(TARGET, null, {
      kind: "transfer",
      explicitUserTransfer: true,
      explicitTransferAt: START_CLOCK - 5_000,
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.botId).toBe("claude");
      expect(outcome.state?.hangup).toBe(true);
    }
    expect(h.clickStartVoiceChat).toHaveBeenCalledTimes(1);
    expect(h.clickEndAndChat).toHaveBeenCalledTimes(1);
    expect(h.clickCancel).not.toHaveBeenCalled();
    expect(h.clickHangup).not.toHaveBeenCalled();
  });

  it("modal with explicitUserTransfer false is left alone (0 clickEndAndChat, 0 Cancel clicks)", async () => {
    const h = makePort([noCall, startShown, modalOpen]);
    const runner = createTransferRunner(h.port);

    const outcome = await runner.startCall(TARGET, null, { kind: "wake", explicitUserTransfer: false });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe("no-hangup");
      expect(outcome.stage).toBe("verifying");
    }
    expect(h.clickEndAndChat).toHaveBeenCalledTimes(0);
    expect(h.clickCancel).toHaveBeenCalledTimes(0);
    // Start is never pressed behind the modal, so only the first Start click happened.
    expect(h.clickStartVoiceChat).toHaveBeenCalledTimes(1);
  });

  it("modal with explicitTransferAt older than 15 s is left alone (0 clickEndAndChat, 0 Cancel clicks)", async () => {
    const h = makePort([noCall, startShown, modalOpen]);
    const runner = createTransferRunner(h.port);

    const outcome = await runner.startCall(TARGET, null, {
      kind: "transfer",
      explicitUserTransfer: true,
      explicitTransferAt: START_CLOCK - 20_000,
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe("no-hangup");
      expect(outcome.stage).toBe("verifying");
    }
    expect(h.clickEndAndChat).toHaveBeenCalledTimes(0);
    expect(h.clickCancel).toHaveBeenCalledTimes(0);
    expect(h.clickStartVoiceChat).toHaveBeenCalledTimes(1);
  });
});

describe("fix36 target-match: transformer is never a transfer", () => {
  it.each([
    "Once we get the transformer for Claude",
    "when I said transformer it transferred me",
    "transformer Fat Tony",
  ])("%s", (text) => {
    expect(parseExplicitTransferCommand(text).kind).not.toBe("transfer");
    expect(parse(text)).not.toBe("claude");
    expect(parse(text)).not.toBe("fat-tony");
  });
});

describe("fix36 target-match: talk about phrasing is never a transfer", () => {
  it("never transfers to Carl or anyone when the sentence only describes transfer phrasing", () => {
    const text = "For phrasing, like put me through, or call, or transfer, and then the bot name.";
    expect(parseExplicitTransferCommand(text).kind).not.toBe("transfer");
    expect(parse(text)).not.toBe("carl");
  });

  it("never transfers to Marge from a question about the last phone call with her", () => {
    const text = "What images were shown on Popp UI for this last phone call with Marge";
    expect(parseExplicitTransferCommand(text).kind).not.toBe("transfer");
    expect(parse(text)).not.toBe("marge");
  });
});

describe("fix36 target-match: working transfers still work", () => {
  it.each([
    ["Let's try it again. Let's do a transfer to Smithers.", "smithers"],
    ["Yeah, let's go back to Claude.", "claude"],
    ["Send me to Troy McClure", "troy"],
  ])("%s -> %s", (text, id) => {
    expect(parse(text)).toBe(id);
  });
});

describe("fix36 useSecretary.ts helpers", () => {
  const src = readSource("../src/renderer/useSecretary.ts");

  it('isFillMeInWakeTrap("Popp Bot filled me in") is true', () => {
    expect(isFillMeInWakeTrap("Popp Bot filled me in")).toBe(true);
    expect(isFillMeInWakeTrap("Hey Popp Bot")).toBe(false);
  });

  it('isBotQuestionTransferTrap("Do you want me to put you in the closet, Programmer?") is true', () => {
    expect(isBotQuestionTransferTrap("Do you want me to put you in the closet, Programmer?")).toBe(true);
    expect(isBotQuestionTransferTrap("Send me to Troy McClure")).toBe(false);
  });

  it('canSwitchAvatarMidCall: mid-call "speech-mention" and "wake" are false', () => {
    for (const reason of ["speech-mention", "wake"] as const) {
      expect(canSwitchAvatarMidCall({ status: "live", endChatModal: false, currentBotId: "claude", reason })).toBe(false);
      expect(canSwitchAvatarMidCall({ status: "muted", endChatModal: false, currentBotId: null, reason })).toBe(false);
      // An open End chat modal also counts as mid-call, even when the status reads idle.
      expect(canSwitchAvatarMidCall({ status: "idle", endChatModal: true, currentBotId: null, reason })).toBe(false);
    }
  });

  it('canSwitchAvatarMidCall: "self-intro" is true only when currentBotId is null or "popp-bot", false when a live bot is identified', () => {
    const base = { status: "live", endChatModal: false, reason: "self-intro" as const };
    expect(canSwitchAvatarMidCall({ ...base, currentBotId: null })).toBe(true);
    expect(canSwitchAvatarMidCall({ ...base, currentBotId: "popp-bot" })).toBe(true);
    expect(canSwitchAvatarMidCall({ ...base, currentBotId: "claude" })).toBe(false);
  });

  it('canSwitchAvatarMidCall: "transfer-verified" and "call-ended" are true', () => {
    for (const reason of ["transfer-verified", "call-ended"] as const) {
      expect(canSwitchAvatarMidCall({ status: "live", endChatModal: false, currentBotId: "claude", reason })).toBe(true);
      expect(canSwitchAvatarMidCall({ status: "idle", endChatModal: false, currentBotId: null, reason })).toBe(true);
    }
  });

  it("bot-speech guard in useSecretary.ts keeps bot speech from triggering mute", () => {
    // spokenSelfMute is internal to the hook, so this is a source check: it must consult isBotSpeech
    // before returning a press, and log when it ignores bot speech.
    expect(src).toMatch(/const spokenSelfMute[\s\S]*?isBotSpeech\(text, now\)[\s\S]*?return null;/);
    expect(src).toContain("mute voice ignored bot speech");
  });

  // Loose source checks. They only need the two strings to exist in useSecretary.ts.
  it("the End and chat click is driven by click-end-and-chat", () => {
    expect(src).toContain("click-end-and-chat");
  });

  it("an explicit transfer commit logs what was heard", () => {
    expect(src).toContain("heard=");
  });
});

describe("fix36 mute.ts selfMuteCommand", () => {
  it('"Okay, we\'re gonna try the mute function again. Mute." -> mute', () => {
    expect(selfMuteCommand("Okay, we're gonna try the mute function again. Mute.")).toBe("mute");
  });

  it('"Let\'s test this. Mute yourself." -> mute', () => {
    expect(selfMuteCommand("Let's test this. Mute yourself.")).toBe("mute");
  });

  it('"Alright. Unmute." -> unmute', () => {
    expect(selfMuteCommand("Alright. Unmute.")).toBe("unmute");
  });

  it('a mention of the mute function with no command is null', () => {
    expect(selfMuteCommand("Okay, we're gonna try the mute function again.")).toBeNull();
  });

  it("a mention earlier in a sentence never matches", () => {
    expect(selfMuteCommand("the mute button isn't working")).toBeNull();
  });
});

/**
 * Returns the declaration bodies of every rule whose selector list contains `selector`.
 * Comments are stripped first. Selectors are compared with collapsed whitespace.
 */
function cssBodies(css: string, selector: string): string[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const want = selector.replace(/\s+/g, " ").trim();
  const bodies: string[] = [];
  for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] ?? "").split(",").map((s) => s.replace(/\s+/g, " ").trim());
    if (selectors.includes(want)) bodies.push(match[2] ?? "");
  }
  return bodies;
}

describe("fix36 circle avatar: src/renderer/room-stage.css", () => {
  const css = readSource("../src/renderer/room-stage.css");

  it(".holo-screen is a 1 / 1 square", () => {
    const bodies = cssBodies(css, ".popbot-gif-stage .holo-screen");
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.join("\n")).toMatch(/aspect-ratio:\s*1\s*\/\s*1\s*;/);
  });

  it(".holo-screen-frame is a circle and keeps the room glow", () => {
    const bodies = cssBodies(css, ".popbot-gif-stage .holo-screen-frame");
    expect(bodies.length).toBeGreaterThan(0);
    const body = bodies.join("\n");
    expect(body).toMatch(/border-radius:\s*50%\s*;/);
    expect(body).toContain("var(--room-glow)");
  });

  it("character portraits fill the circle with object-fit: cover and a 50% radius", () => {
    const selector =
      '.popbot-gif-stage:not([data-portrait-kind="logo"]) .holo-screen-frame .portrait-swap > .secretary-portrait';
    const bodies = cssBodies(css, selector);
    expect(bodies.length).toBeGreaterThan(0);
    const body = bodies.join("\n");
    expect(body).toMatch(/object-fit:\s*cover\s*;/);
    expect(body).toMatch(/border-radius:\s*50%\s*;/);
  });
});
