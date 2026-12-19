import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { callAudioActive, callAudioFromHost } from "../src/secretary/audio";
import { isSendMessage, isStartVoiceChat } from "../src/secretary/buttons";
import { secretaryChrome } from "../src/secretary/chrome";
import { driveCall, parseActions, type UiaPort } from "../src/secretary/drive";
import { classifyIntent, hangupDecisionMs, intentMessages, localIntent, parseModelIntent } from "../src/secretary/intent";
import { createSecretary, reduceSecretary, type SecretaryState } from "../src/secretary/machine";
import { figurePhase } from "../src/secretary/pose";
import { encodeCommand, publicHostLog } from "../src/secretary/protocol";
import { bestSidebarButton } from "../src/secretary/sidebar";
import { migrateSilenceDefault, SILENCE_GRACE_MS } from "../src/secretary/silence";
import { defaultSettings } from "../src/core/settings";

const TIMEOUT = 60;

function scriptedPort(): UiaPort & { call: "live" | "idle"; clicks: string[] } {
  const port = {
    call: "idle" as "live" | "idle",
    clicks: [] as string[],
    async focus() {
      return { ok: true };
    },
    async snapshot() {
      return port.call === "live"
        ? { startName: "", hangupName: "Hang up", connecting: false }
        : { startName: "Start voice chat", hangupName: "", connecting: false };
    },
    async clickStart() {
      if (!isStartVoiceChat("Start voice chat")) throw new Error("refused");
      port.clicks.push("start");
      port.call = "live";
      return { ok: true, name: "Start voice chat" };
    },
    async clickHangup() {
      port.clicks.push("hang-up");
      port.call = "idle";
      return { ok: true, name: "Hang up" };
    },
    async clickSidebar(queries: string[]) {
      const name = queries.includes("PoppBot") || queries.some((query) => query.toLowerCase() === "popp bot") ? "PoppBot" : "Homer - Designer";
      const match = bestSidebarButton([name, "Popp Custom Creations", "Send message"], queries);
      if (!match) return { ok: false, name: "" };
      port.clicks.push(`sidebar:${match.name}`);
      return { ok: true, name: match.name };
    },
    async wait() {
      return;
    },
  };
  return port;
}

describe("secretary state machine", () => {
  it("walks idle, waking, calling, transfer, then hang-up on silence", async () => {
    const port = scriptedPort();
    let state = createSecretary();
    expect(state.phase).toBe("idle");
    expect(state.pose).toBe("idle");
    expect(secretaryChrome().speaks).toBe(false);
    expect(secretaryChrome().handback).toBe(false);
    expect(secretaryChrome().alwaysOnTop).toBe(false);
    expect(secretaryChrome().frame).toBe(true);
    expect(secretaryChrome().transparent).toBe(false);
    expect(secretaryChrome().clickThrough).toBe(false);
    expect(secretaryChrome().resizable).toBe(true);
    expect(secretaryChrome().minimizable).toBe(true);
    expect(secretaryChrome().skipTaskbar).toBe(false);

    state = reduceSecretary(state, { type: "wake" }, 1_000, { timeoutSec: TIMEOUT });
    expect(state.botId).toBe("popp-bot");
    expect(state.phase).toBe("waking");
    expect(state.pose).toBe("connecting");
    expect(state.actions.map((action) => action.type)).toEqual(["focus", "select-sidebar", "start-voice-chat"]);
    const select = state.actions[1];
    expect(select?.type).toBe("select-sidebar");
    if (select?.type === "select-sidebar") expect(select.queries).toContain("PoppBot");
    expect(state.actions.some((action) => action.type === "hang-up" && action.type === "focus")).toBe(false);

    const stale = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false, liveBotId: "comic-book-guy" }, 1_400, { timeoutSec: TIMEOUT });
    expect(stale.botId).toBe("popp-bot");
    const opened = await driveCall(state.actions, port);
    expect(opened.ok).toBe(true);
    expect(opened.clicks).toEqual(["focus", "sidebar:PoppBot", "start-voice-chat"]);

    state = reduceSecretary(state, { type: "observe", call: "connecting", micSpeech: false, callAudio: false }, 1_500, { timeoutSec: TIMEOUT });
    expect(state.phase).toBe("waking");
    expect(state.pose).toBe("connecting");
    expect(figurePhase(state.pose).phase).toBe("thinking");

    state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: true, callAudio: false }, 2_000, { timeoutSec: TIMEOUT });
    expect(state.phase).toBe("calling");
    expect(state.pose).toBe("listening");
    expect(state.botId).toBe("popp-bot");

    const heard = await classifyIntent("transfer to Homer", async () => '{"intent":"transfer","bot":"Homer"}');
    expect(heard).toEqual({ type: "transfer", botId: "homer", botName: "Homer" });
    state = reduceSecretary(state, { type: "intent", intent: heard }, 3_000, { timeoutSec: TIMEOUT });
    expect(state.phase).toBe("transferring");
    expect(state.botId).toBe("homer");
    expect(state.actions.map((action) => action.type)).toEqual(["hang-up", "select-sidebar", "start-voice-chat", "set-avatar"]);
    expect(JSON.stringify(state.actions)).not.toMatch(/speak|handback/);

    const stillLeaving = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false }, 3_700, { timeoutSec: TIMEOUT });
    expect(stillLeaving.phase).toBe("transferring");
    const gap = reduceSecretary(stillLeaving, { type: "observe", call: "idle", micSpeech: false, callAudio: false }, 4_400, { timeoutSec: TIMEOUT });
    expect(gap.phase).toBe("transferring");

    port.call = "live";
    const moved = await driveCall(state.actions, port);
    expect(moved.ok).toBe(true);
    expect(moved.clicks).toEqual(["hang-up", "sidebar:Homer - Designer", "start-voice-chat"]);

    state = reduceSecretary(gap, { type: "observe", call: "live", micSpeech: false, callAudio: true }, 9_100, { timeoutSec: TIMEOUT });
    expect(state.phase).toBe("calling");
    expect(state.pose).toBe("talking");
    expect(state.botId).toBe("homer");
    expect(figurePhase("talking")).toEqual({ phase: "speaking", lineSpeaking: true });

    state = quiet(state, 4_000);
    expect(state.phase).toBe("calling");
    state = quiet(state, 4_000 + TIMEOUT * 1000);
    expect(state.phase).toBe("calling");
    expect(state.hangupIn).toBe(SILENCE_GRACE_MS / 1000);
    state = quiet(state, 4_000 + TIMEOUT * 1000 + SILENCE_GRACE_MS);
    expect(state.phase).toBe("hanging-up");
    expect(state.actions).toEqual([{ type: "hang-up" }]);

    port.call = "live";
    const ended = await driveCall(state.actions, port);
    expect(ended.ok).toBe(true);
    expect(ended.clicks).toContain("hang-up");
    state = reduceSecretary(state, { type: "observe", call: "idle", micSpeech: false, callAudio: false }, 80_000, { timeoutSec: TIMEOUT });
    expect(state.phase).toBe("idle");
    expect(state.botId).toBe("popp-bot");
    expect(state.pose).toBe("idle");
  });

  it("keeps the call while either the mic or the call audio is active, and cancels grace", () => {
    let state = calling();
    state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false }, 0, { timeoutSec: TIMEOUT });
    state = quiet(state, TIMEOUT * 1000);
    expect(state.phase).toBe("calling");
    state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: true, callAudio: false }, TIMEOUT * 1000 + 500, { timeoutSec: TIMEOUT });
    expect(state.phase).toBe("calling");
    expect(state.pose).toBe("listening");
    state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: true }, TIMEOUT * 1000 + 800, { timeoutSec: TIMEOUT });
    expect(state.pose).toBe("talking");
    state = quiet(state, TIMEOUT * 1000 + 800 + TIMEOUT * 1000 + SILENCE_GRACE_MS - 1);
    expect(state.phase).toBe("calling");
  });

  it("does not click Send message and does not wake during a call", async () => {
    const clicks: string[] = [];
    const port: UiaPort = {
      async focus() {
        return { ok: true };
      },
      async snapshot() {
        return { startName: "Send message", hangupName: "", connecting: false };
      },
      async clickStart() {
        clicks.push("start");
        return { ok: true, name: "Send message" };
      },
      async clickHangup() {
        return { ok: false };
      },
      async clickSidebar() {
        return { ok: true, name: "PoppBot" };
      },
      async wait() {
        return;
      },
    };
    const report = await driveCall(
      [
        { type: "focus" },
        { type: "select-sidebar", queries: ["PoppBot"] },
        { type: "start-voice-chat" },
      ],
      port,
    );
    expect(report.ok).toBe(false);
    expect(report.error).toBe("start-not-available");
    expect(clicks).toEqual(["start"]);
    expect(isSendMessage("Send message")).toBe(true);
    expect(isStartVoiceChat("Send message")).toBe(false);

    const modalClicks: string[] = [];
    let modalSnaps = 0;
    const modalPort: UiaPort = {
      async focus() {
        return { ok: true };
      },
      async snapshot() {
        modalSnaps += 1;
        if (modalSnaps < 2) return { startName: "", hangupName: "", endChat: true, connecting: false };
        return { startName: "", hangupName: "Hang up", connecting: false };
      },
      async clickStart() {
        modalClicks.push("start");
        return { ok: true, name: "Start voice chat" };
      },
      async clickHangup() {
        return { ok: false };
      },
      async clickSidebar() {
        return { ok: false, name: "" };
      },
      async wait() {
        modalClicks.push("wait");
      },
    };
    const recovered = await driveCall([{ type: "start-voice-chat" }], modalPort);
    expect(recovered.ok).toBe(true);
    expect(modalClicks).toEqual(["start"]);

    const live = calling();
    const ignored = reduceSecretary(live, { type: "wake" }, 10, { timeoutSec: TIMEOUT });
    expect(ignored.phase).toBe("calling");
    expect(ignored.actions).toEqual([]);
  });
});

describe("sidebar and audio", () => {
  it("prefix-matches the diagnostic button names", () => {
    const buttons = [
      "PoppBot",
      "PoppBot, Working",
      "Comic Book Guy - Technology, Unread activity, Working",
      "Homer - Designer",
      "Marge - Printer",
      "Popp Custom Creations",
      "Open exchange with PoppBot",
      "Send message",
    ];
    expect(bestSidebarButton(buttons, ["PoppBot", "Popp Bot"])?.name).toBe("PoppBot");
    expect(bestSidebarButton(buttons, ["Comic Book Guy"])?.name).toBe("Comic Book Guy - Technology, Unread activity, Working");
    expect(bestSidebarButton(buttons, ["Homer"])?.name).toBe("Homer - Designer");
    expect(bestSidebarButton(["PoppBot", "Open exchange with PoppBot"], ["Popp"])).toBeNull();
    expect(bestSidebarButton(["PoppBot, Working"], ["PoppBot"])?.name).toBe("PoppBot, Working");
  });

  it("uses a Grok Bot session peak and falls back to the default render meter", () => {
    expect(callAudioFromHost({ sessions: [{ name: "Grok Bot", peak: 0.55, pid: 12 }], renderPeak: 0.1 })).toEqual({
      peak: 0.55,
      source: "session",
    });
    expect(callAudioFromHost({ sessions: [], renderPeak: 0.42 })).toEqual({ peak: 0.42, source: "render" });
    expect(callAudioFromHost({ sessions: [{ name: "Grok Bot UI", peak: 0.9 }], renderPeak: 0.2 })).toEqual({
      peak: 0.2,
      source: "render",
    });
    expect(callAudioActive(0)).toBe(false);
    expect(callAudioActive(0.2)).toBe(true);
  });
});

describe("intent", () => {
  it("understands a transfer from the model and from the phrase list", async () => {
    expect(localIntent("transfer to Homer")).toEqual({ type: "transfer", botId: "homer", botName: "Homer" });
    expect(localIntent("hang up")).toEqual({ type: "hangup" });
    expect(parseModelIntent('Sure {"intent":"transfer","bot":"PoppBot"}')).toMatchObject({ type: "transfer", botId: "popp-bot" });
    const messages = intentMessages("can you get me Homer");
    expect(JSON.stringify(messages)).not.toMatch(/xai-|Bearer|apiKey/i);
    const parsed = await classifyIntent("can you get me Homer", async () => '{"intent":"transfer","bot":"Homer"}');
    expect(parsed).toEqual({ type: "transfer", botId: "homer", botName: "Homer" });
    const offline = await classifyIntent("transfer to Homer", async () => {
      throw new Error("no key");
    });
    expect(offline).toEqual({ type: "transfer", botId: "homer", botName: "Homer" });
  });

  it("hangs up a clear transfer before the model is asked", async () => {
    let called = false;
    const phraseAt = Date.now();
    const intent = await classifyIntent("transfer to Homer", async () => {
      called = true;
      return '{"intent":"none"}';
    });
    const decided = Date.now();
    expect(called).toBe(false);
    expect(intent).toEqual({ type: "transfer", botId: "homer", botName: "Homer" });
    expect(hangupDecisionMs(phraseAt, decided)).toBeLessThan(300);
    expect(localIntent("get me Homer")).toEqual({ type: "transfer", botId: "homer", botName: "Homer" });
  });

  it("keeps secrets out of the helper channel", () => {
    const line = encodeCommand({ id: 4, cmd: "click", target: "sidebar", queries: ["Homer"] });
    expect(line).not.toMatch(/xai-|Bearer|apiKey/i);
    expect(publicHostLog("Authorization: Bearer xai-secretvalue")).not.toContain("secretvalue");
    expect(parseActions([{ type: "type", text: "hello" }, { type: "click", name: "Send message" }, { type: "hang-up" }])).toEqual([
      { type: "hang-up" },
    ]);
  });
});

describe("settings", () => {
  it("defaults the quiet hang-up to 60 seconds and moves a saved 30 once", () => {
    expect(defaultSettings().silenceSeconds).toBe(60);
    expect(defaultSettings().alwaysOnTop).toBe(false);
    expect(defaultSettings().stayAboveGrok).toBe(true);
    expect(defaultSettings().funEmotes).toBe(false);
    expect(migrateSilenceDefault({ silenceSeconds: 30 })).toEqual({ silenceSeconds: 60, silenceDefault60: true, changed: true });
    expect(migrateSilenceDefault({ silenceSeconds: 30, silenceDefault60: true }).changed).toBe(false);
    expect(migrateSilenceDefault({ silenceSeconds: 45 }).silenceSeconds).toBeUndefined();
  });
});

describe("uia host", () => {
  it("stays running and only names the call controls", () => {
    const text = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");
    expect(text).toMatch(/SetApartmentState\(ApartmentState\.MTA\)/);
    expect(text).toMatch(/ReadLine/);
    expect(text).toMatch(/Start voice chat/);
    expect(text).toMatch(/send message/);
    expect(text).not.toMatch(/xai-[A-Za-z0-9_-]{8,}/);
  });
});

function calling(): SecretaryState {
  const woken = reduceSecretary(createSecretary(), { type: "wake" }, 0, { timeoutSec: TIMEOUT });
  return reduceSecretary(woken, { type: "observe", call: "live", micSpeech: false, callAudio: false }, 0, { timeoutSec: TIMEOUT });
}

function quiet(state: SecretaryState, now: number): SecretaryState {
  return reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false }, now, { timeoutSec: TIMEOUT });
}
