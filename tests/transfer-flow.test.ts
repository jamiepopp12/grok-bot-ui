import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { foregroundIsGrok } from "../src/core/window-cover";
import { deepLinkUrl, driveCall, planTransferDrive, shouldDeepLink, type SecretaryAction, type UiaPort } from "../src/secretary/drive";
import { localIntent, unresolvedTransfer } from "../src/secretary/intent";
import { listeningStaysActive } from "../src/secretary/race";
import type { GrokUiState } from "../src/secretary/call-signals";
import { createTransferRunner, type UiaPort as TransferPort } from "../src/secretary/transfer";

/** The action list a transfer to one bot produces: hang up, pick the chat, start, set the avatar. */
function transferActions(name: string, botId: string): SecretaryAction[] {
  return [
    { type: "hang-up" },
    { type: "select-sidebar", queries: [name] },
    { type: "start-voice-chat" },
    { type: "set-avatar", botId },
  ];
}

function port(partial: Partial<UiaPort> = {}): UiaPort {
  return {
    async focus() {
      return { ok: true };
    },
    async snapshot() {
      return { startName: "Start voice chat", hangupName: "", buttons: ["Homer", "Frink", "Smithers", "Comic Book Guy", "Popp Bot"] };
    },
    async clickHangup() {
      return { ok: true, name: "Hang up" };
    },
    async clickSidebar(queries) {
      return { ok: true, name: queries[0] ?? "" };
    },
    async clickStart() {
      return { ok: true, name: "Start voice chat" };
    },
    async wait() {
      return;
    },
    ...partial,
  };
}

function ui(partial: Partial<GrokUiState> = {}): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

/** A fake Grok Bot: every click moves the UI state the way the real app does. */
function sim(initial: Partial<GrokUiState>) {
  let clock = 0;
  let state = ui(initial);
  const calls: string[] = [];
  const port: TransferPort = {
    async snapshot() {
      return { ...state };
    },
    async clickHangup() {
      calls.push("hangup");
      state = ui({ seq: state.seq + 1 });
      return { ok: true };
    },
    async openDeepLink(url) {
      calls.push(`open:${url}`);
      state = ui({ start: true, seq: state.seq + 1 });
      return { ok: true };
    },
    async clickSidebarBot(name) {
      calls.push(`sidebar:${name}`);
      state = ui({ start: true, seq: state.seq + 1 });
      return { ok: true };
    },
    async clickEndAndChat() {
      calls.push("end-and-chat");
      return { ok: true };
    },
    async clickStartVoiceChat() {
      calls.push("start");
      state = ui({ hangup: true, mute: "off", seq: state.seq + 1 });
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
  return { port, calls };
}

describe("transfer flow", () => {
  it("recognizes Homer, Comic Book Guy, Frink, and Mr. Smithers", () => {
    expect(localIntent("transfer me to Homer")).toMatchObject({ type: "transfer", botId: "homer" });
    expect(localIntent("transfer me to Comic Book Guy")).toMatchObject({ type: "transfer", botId: "comic-book-guy" });
    expect(localIntent("talk to Frink")).toMatchObject({ type: "transfer", botId: "frink" });
    expect(localIntent("transfer me to Mr. Smithers")).toMatchObject({ type: "transfer", botId: "smithers" });
    expect(localIntent("message Homer")).toMatchObject({ type: "none" });
  });

  it("says when the named bot is not on the roster", () => {
    expect(unresolvedTransfer("transfer me to Ziggy Stardust")).toBe("I couldn't find that bot");
    expect(unresolvedTransfer("transfer me to Ziggy")).toBe("I couldn't find that bot");
    expect(unresolvedTransfer("transfer me to Homer")).toBeNull();
    expect(unresolvedTransfer("hello there")).toBeNull();
  });

  it("ends the old call, starts the new chat, and does not raise Grok Bot", async () => {
    const actions = transferActions("Homer", "homer");
    expect(actions.map((action) => action.type)).toEqual(["hang-up", "select-sidebar", "start-voice-chat", "set-avatar"]);
    expect(listeningStaysActive("transferring")).toBe(true);
    expect(listeningStaysActive("calling")).toBe(true);

    // Opening the chat link replaces the sidebar click and keeps the Start click.
    expect(planTransferDrive(actions, { ok: true, started: false }).map((action) => action.type)).toEqual(["hang-up", "start-voice-chat", "set-avatar"]);
    expect(planTransferDrive(actions, null)).toBe(actions);

    let raised = false;
    const report = await driveCall(actions, port({
      async focus() {
        raised = true;
        return { ok: true };
      },
    }));
    expect(report.ok).toBe(true);
    expect(report.clicks[0]).toBe("hang-up");
    expect(report.clicks.some((click) => click.startsWith("sidebar:"))).toBe(true);
    expect(report.clicks.at(-1)).toBe("start-voice-chat");
    expect(raised).toBe(false);
    expect(foregroundIsGrok("Popp Bot")).toBe(false);
  });

  it("stops when the target chat is not in the sidebar", async () => {
    const actions = transferActions("Frink", "frink");
    const report = await driveCall(actions, port({
      async clickSidebar() {
        return { ok: false };
      },
    }));
    expect(report.ok).toBe(false);
    expect(report.error).toBe("sidebar-miss");
    expect(report.clicks).toContain("hang-up");
    expect(report.clicks).not.toContain("start-voice-chat");

    // The transfer runner does the same: the sidebar fallback fails, so Start is never clicked.
    const fake = sim({ hangup: true, mute: "off" });
    const missing: TransferPort = { ...fake.port, async clickSidebarBot(name) {
      fake.calls.push(`sidebar:${name}`);
      return { ok: false, reason: "not-found" };
    } };
    const outcome = await createTransferRunner(missing).startCall({ botId: "frink", name: "Frink", chatUrl: null }, "popp-bot");
    expect(outcome).toMatchObject({ ok: false, botId: "frink", reason: "open-failed", stage: "opening-target", detail: "not-found" });
    expect(fake.calls).toEqual(["hangup", "sidebar:Frink"]);
    expect(fake.calls).not.toContain("start");
  });

  it("stops when the sidebar click lands on the wrong bot", async () => {
    const actions = transferActions("Frink", "frink");
    // A failed deep-link open keeps the sidebar click as the fallback.
    expect(planTransferDrive(actions, { ok: false, started: false }).some((action) => action.type === "select-sidebar")).toBe(true);
    const report = await driveCall(actions, port({
      async clickSidebar() {
        return { ok: true, name: "Homer" };
      },
    }));
    expect(report.ok).toBe(false);
    expect(report.error).toBe("sidebar-miss");
    expect(report.clicks).not.toContain("start-voice-chat");
  });

  it("uses a non-empty chatUrl as the deep link, always", () => {
    expect(deepLinkUrl({ chatUrl: "grokbot://chat/homer" })).toBe("grokbot://chat/homer");
    expect(deepLinkUrl({ chatUrl: "  grokbot://chat/homer  " })).toBe("grokbot://chat/homer");
    expect(deepLinkUrl({ chatUrl: "" })).toBeNull();
    expect(deepLinkUrl({ chatUrl: "   " })).toBeNull();
    expect(deepLinkUrl({ chatUrl: null })).toBeNull();
    expect(deepLinkUrl({})).toBeNull();
    expect(deepLinkUrl(null)).toBeNull();
    expect(deepLinkUrl(undefined)).toBeNull();
    expect(shouldDeepLink({ chatUrl: "grokbot://chat/homer" })).toBe(true);
    expect(shouldDeepLink({ chatUrl: " " })).toBe(false);
    expect(shouldDeepLink(null)).toBe(false);
  });

  it("transfer runner: hangs up, opens the deep link (no sidebar), starts, and verifies a real Hang up", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const runner = createTransferRunner(fake.port);
    const pending = runner.startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
    expect(runner.getJob()).toMatchObject({ botId: "homer", name: "Homer", stage: "queued" });
    const outcome = await pending;
    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect(outcome.ok && outcome.state?.hangup).toBe(true);
    expect(fake.calls).toEqual(["hangup", "open:grokbot://chat/homer", "start"]);
    expect(runner.getJob()).toBeNull();
  });

  it("transfer runner: falls back to the sidebar when the target has no chatUrl", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const outcome = await createTransferRunner(fake.port).startCall({ botId: "frink", name: "Frink", chatUrl: null }, "popp-bot");
    expect(outcome).toMatchObject({ ok: true, botId: "frink" });
    expect(fake.calls).toEqual(["hangup", "sidebar:Frink", "start"]);
  });

  it("transfer runner: skips the hang-up when there is no live call", async () => {
    const fake = sim({});
    const outcome = await createTransferRunner(fake.port).startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, null);
    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect(fake.calls).toEqual(["open:grokbot://chat/homer", "start"]);
  });

  it("transfer runner: is a no-op when already live on the target bot", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const outcome = await createTransferRunner(fake.port).startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "homer");
    expect(outcome).toEqual({ ok: true, noop: true, botId: "homer" });
    expect(fake.calls).toEqual([]);
  });

  it("transfer runner: clicks nothing else when ending the old call fails", async () => {
    const fake = sim({ hangup: true, mute: "off" });
    const failing: TransferPort = { ...fake.port, async clickHangup() {
      fake.calls.push("hangup");
      return { ok: false, reason: "not-invokable" };
    } };
    const outcome = await createTransferRunner(failing).startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
    expect(outcome).toMatchObject({ ok: false, botId: "homer", reason: "end-failed", stage: "ending-old-call", detail: "not-invokable" });
    expect(fake.calls).toEqual(["hangup"]);
  });

  it("transfer runner: reports open-failed and start-not-available", async () => {
    const openFail = sim({});
    const lines: string[] = [];
    const noOpen: TransferPort = {
      ...openFail.port,
      async openDeepLink(url) {
        openFail.calls.push(`open:${url}`);
        return { ok: false, reason: "protocol-missing" };
      },
      async clickSidebarBot(name) {
        openFail.calls.push(`sidebar:${name}`);
        return { ok: false, reason: "not-found" };
      },
      log(line) {
        lines.push(line);
      },
    };
    const first = await createTransferRunner(noOpen).startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, null);
    expect(first).toMatchObject({ ok: false, reason: "open-failed", stage: "opening-target", detail: "not-found" });
    // A failed deep link falls back to the sidebar click (logged); when that fails too, nothing else is clicked.
    expect(openFail.calls).toEqual(["open:grokbot://chat/homer", "sidebar:Homer"]);
    expect(lines).toContain("transfer deep link failed protocol-missing; sidebar fallback");

    const noStart = sim({});
    const blank: TransferPort = { ...noStart.port, async openDeepLink() {
      noStart.calls.push("open");
      return { ok: true };
    } };
    const second = await createTransferRunner(blank, { startTimeoutMs: 400, modalTimeoutMs: 400 }).startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, null);
    expect(second).toMatchObject({ ok: false, reason: "start-not-available", stage: "starting" });
    expect(noStart.calls).toEqual(["open"]);
  });
});

describe("crisp pictures", () => {
  it("keeps other bots unframed and plays the native sleep webm", () => {
    const emotes = readFileSync(new URL("../src/renderer/emotes/EmotePlayer.tsx", import.meta.url), "utf8");
    expect(emotes).not.toContain("is-framed");
    expect(emotes).not.toContain("side-sleep");
    const manifest = readFileSync(new URL("../assets/popbot/manifest.json", import.meta.url), "utf8");
    expect(manifest).toContain('"file_webm": "emotes/idle.webm"');
    expect(manifest).toContain('"file_webm": "emotes/sleep.webm"');
  });
});
