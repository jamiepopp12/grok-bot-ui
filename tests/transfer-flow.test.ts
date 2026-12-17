import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { foregroundIsGrok } from "../src/core/window-cover";
import { driveCall, type UiaPort } from "../src/secretary/drive";
import { localIntent, unresolvedTransfer } from "../src/secretary/intent";
import { createSecretary, reduceSecretary } from "../src/secretary/machine";
import { listeningStaysActive } from "../src/secretary/race";

function calling() {
  return { ...createSecretary(), phase: "calling" as const, pose: "listening" as const };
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
    const state = reduceSecretary(calling(), { type: "intent", intent: localIntent("transfer me to Homer") }, 5_000);
    expect(state.phase).toBe("transferring");
    expect(state.botId).toBe("homer");
    expect(state.actions.map((action) => action.type)).toEqual(["hang-up", "select-sidebar", "start-voice-chat", "set-avatar"]);
    expect(listeningStaysActive("transferring")).toBe(true);
    expect(listeningStaysActive("calling")).toBe(true);
    const sidebar = state.actions.find((action) => action.type === "select-sidebar");
    expect(sidebar && sidebar.type === "select-sidebar" ? sidebar.queries : []).toEqual(expect.arrayContaining(["Homer"]));

    let raised = false;
    const report = await driveCall(state.actions, port({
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
    const state = reduceSecretary(calling(), { type: "intent", intent: localIntent("transfer me to Frink") }, 5_000);
    const report = await driveCall(state.actions, port({
      async clickSidebar() {
        return { ok: false };
      },
    }));
    expect(report.ok).toBe(false);
    expect(report.error).toBe("sidebar-miss");
    expect(report.clicks).toContain("hang-up");
    expect(report.clicks).not.toContain("start-voice-chat");
  });
});

describe("crisp pictures", () => {
  it("keeps other bots unframed and plays the native sleep webm", () => {
    const overlay = readFileSync(new URL("../src/renderer/components/SecretaryOverlay.tsx", import.meta.url), "utf8");
    expect(overlay).not.toContain("is-framed");
    expect(overlay).not.toContain("side-sleep");
    const css = readFileSync(new URL("../src/renderer/styles.css", import.meta.url), "utf8");
    expect(css).toContain("width: 480px");
    expect(css).toContain("height: 640px");
    expect(css).toContain("width: 570px");
    expect(css).toContain("height: 310px");
    const manifest = readFileSync(new URL("../assets/popbot/manifest.json", import.meta.url), "utf8");
    expect(manifest).toContain('"file_webm": "emotes/idle.webm"');
    expect(manifest).toContain('"file_webm": "emotes/sleep.webm"');
  });
});
