import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  HANGUP_BUTTONS,
  START_BUTTONS,
  acceptedCallControl,
  deriveCallStatus,
  snapshotFromControls,
  type GrokUiState,
} from "../src/secretary/call-signals";
import { deepLinkUrl, grokbotProtocolReady, offscreenSidebarPlan, planTransferDrive, withoutSidebar, type SecretaryAction } from "../src/secretary/drive";
import { createTransferRunner, type UiaPort as TransferPort } from "../src/secretary/transfer";

function ui(partial: Partial<GrokUiState> = {}): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

/**
 * A fake Grok Bot on a virtual clock. `sim.state` is what the next snapshot returns and
 * `sim.calls` records every click in order. Tests replace single port methods to change behavior.
 * `next` keeps the current `treeReady` unless the partial sets it, so an unknown UIA tree stays unknown.
 */
function makeSim(initial: GrokUiState) {
  let clock = 0;
  const sim = { state: initial, calls: [] as string[] };
  const next = (partial: Partial<GrokUiState>): void => {
    sim.state = ui({ treeReady: sim.state.treeReady, ...partial, seq: sim.state.seq + 1 });
  };
  const port: TransferPort = {
    async snapshot() {
      return { ...sim.state };
    },
    async clickHangup() {
      sim.calls.push("hangup");
      next({});
      return { ok: true };
    },
    async openDeepLink(url) {
      sim.calls.push(`open:${url}`);
      next({ start: true });
      return { ok: true };
    },
    async clickSidebarBot(name) {
      sim.calls.push(`sidebar:${name}`);
      next({ start: true });
      return { ok: true };
    },
    async clickEndAndChat() {
      sim.calls.push("end-and-chat");
      next({ start: true });
      return { ok: true };
    },
    async clickStartVoiceChat() {
      sim.calls.push("start");
      next({ hangup: true, mute: "off" });
      return { ok: true };
    },
    async clickMuteToggle() {
      sim.calls.push("mute-toggle");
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
  return { sim, port, next };
}

const liveCall = () => ui({ hangup: true, mute: "off" });
const HOMER = { botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" };

describe("transfer restore (2.5.0)", () => {
  it("windows/uia-host.ps1 keeps Popp Bot on top without stealing focus or moving the window", () => {
    const host = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");
    expect(host).toMatch(/SWP_NOSIZE\s*=\s*0x0001/i);
    expect(host).toMatch(/SWP_NOMOVE\s*=\s*0x0002/i);
    expect(host).toMatch(/SWP_NOACTIVATE\s*=\s*0x0010/i);
    expect(host).toContain("IsIconic");
  });

  it("an unknown poll never becomes a live call", async () => {
    // Only modal button names with no real controls around them: no Hang up button, so no call hangup.
    // fix36 Item 2: an open End chat modal counts as a live call (the call is still up behind it).
    const modalOnly = snapshotFromControls([
      { controlType: "Button", name: "End and chat" },
      { controlType: "Button", name: "Cancel" },
    ]);
    expect(modalOnly.hangup).toBe(false);
    expect(deriveCallStatus(modalOnly)).toBe("live");

    // No UIA tree yet: nothing is trustworthy.
    expect(deriveCallStatus(ui({ treeReady: false, hangup: true, mute: "off" }))).toBe("idle");
    expect(deriveCallStatus(snapshotFromControls([]))).toBe("idle");

    // A hangup request against an unknown poll clicks nothing and reports no call.
    const idle = makeSim(modalOnly);
    expect(await createTransferRunner(idle.port).hangup()).toEqual({ ok: true, reason: "no-active-call" });
    expect(idle.sim.calls).toEqual([]);

    // A transfer whose polls stay unknown must fail rather than report live.
    const unknown = makeSim(ui({ treeReady: false }));
    const outcome = await createTransferRunner(unknown.port, { pollMs: 100, modalTimeoutMs: 300, startTimeoutMs: 500 }).startCall(HOMER, null);
    expect(outcome).toMatchObject({ ok: false, reason: "start-not-available", stage: "starting" });
    expect(unknown.sim.calls).toEqual([`open:${HOMER.chatUrl}`]);
  });

  it("deep link skips the sidebar when chatUrl is set, and uses the sidebar when it is not", async () => {
    const linked = makeSim(liveCall());
    const done = await createTransferRunner(linked.port).startCall(HOMER, "popp-bot");
    expect(done).toMatchObject({ ok: true, botId: "homer" });
    expect(linked.sim.calls).toEqual(["hangup", "open:grokbot://chat/homer", "start"]);
    expect(linked.sim.calls.some((call) => call.startsWith("sidebar:"))).toBe(false);

    for (const chatUrl of [undefined, null, "", "   "]) {
      const plain = makeSim(liveCall());
      const result = await createTransferRunner(plain.port).startCall({ botId: "homer", name: "Homer", chatUrl }, "popp-bot");
      expect(result).toMatchObject({ ok: true, botId: "homer" });
      expect(plain.sim.calls).toEqual(["hangup", "sidebar:Homer", "start"]);
    }

    // When the open itself fails (no grokbot:// handler), the sidebar click is the logged fallback.
    const refused = makeSim(liveCall());
    const lines: string[] = [];
    refused.port.log = (line) => lines.push(line);
    refused.port.openDeepLink = async (url) => {
      refused.sim.calls.push(`open:${url}`);
      return { ok: false, reason: "no-handler" };
    };
    const fellBack = await createTransferRunner(refused.port).startCall(HOMER, "popp-bot");
    expect(fellBack).toMatchObject({ ok: true, botId: "homer" });
    expect(refused.sim.calls).toEqual(["hangup", "open:grokbot://chat/homer", "sidebar:Homer", "start"]);
    expect(lines).toContain("transfer deep link failed no-handler; sidebar fallback");

    // When the sidebar fallback fails too, open-failed is reported and nothing else is clicked.
    const blocked = makeSim(liveCall());
    blocked.port.openDeepLink = async () => ({ ok: false, reason: "no-handler" });
    blocked.port.clickSidebarBot = async (name) => {
      blocked.sim.calls.push(`sidebar:${name}`);
      return { ok: false, reason: "not-found" };
    };
    const failed = await createTransferRunner(blocked.port).startCall(HOMER, "popp-bot");
    expect(failed).toMatchObject({ ok: false, reason: "open-failed", stage: "opening-target", detail: "not-found" });
    expect(blocked.sim.calls).toEqual(["hangup", "sidebar:Homer"]);
  });

  it("planTransferDrive strips the sidebar only after the deep link actually opened", () => {
    const actions: SecretaryAction[] = [
      { type: "select-sidebar", queries: ["Homer"] },
      { type: "start-voice-chat" },
    ];
    const kinds = (list: SecretaryAction[]) => list.map((action) => action.type);
    expect(kinds(planTransferDrive(actions, null))).toEqual(["select-sidebar", "start-voice-chat"]);
    expect(kinds(planTransferDrive(actions, { ok: false, started: false }))).toEqual(["select-sidebar", "start-voice-chat"]);
    expect(kinds(planTransferDrive(actions, { ok: false, started: true }))).toEqual(["select-sidebar", "start-voice-chat"]);
    expect(kinds(planTransferDrive(actions, { ok: true, started: false }))).toEqual(["start-voice-chat"]);
    expect(kinds(planTransferDrive(actions, { ok: true, started: true }))).toEqual([]);

    expect(kinds(withoutSidebar(actions, true))).toEqual(["start-voice-chat"]);
    expect(withoutSidebar(actions, false)).toBe(actions);

    // A non-empty chatUrl is always honored. Nothing else vetoes it.
    expect(deepLinkUrl({ chatUrl: "grokbot://chat/homer" })).toBe("grokbot://chat/homer");
    expect(deepLinkUrl({ chatUrl: "  grokbot://chat/homer  " })).toBe("grokbot://chat/homer");
    expect(deepLinkUrl({ chatUrl: "" })).toBeNull();
    expect(deepLinkUrl({ chatUrl: null })).toBeNull();
    expect(deepLinkUrl(null)).toBeNull();

    expect(grokbotProtocolReady({ hkcu: false, hkcr: false })).toBe(false);
    expect(grokbotProtocolReady({ hkcu: true, hkcr: false })).toBe(true);
    expect(grokbotProtocolReady({ hkcu: false, hkcr: true })).toBe(true);

    expect(offscreenSidebarPlan(true, true)).toBe("scroll-then-invoke");
    expect(offscreenSidebarPlan(true, false)).toBe("invoke");
    expect(offscreenSidebarPlan(false, true)).toBe("invoke");
  });

  it("resolves an End and chat modal, retries a swallowed click, and gives up when it never resolves", async () => {
    const options = { pollMs: 100, modalTimeoutMs: 600 };

    // The modal opens and one click resolves it.
    const good = makeSim(liveCall());
    good.port.openDeepLink = async (url) => {
      good.sim.calls.push("open");
      good.next({ endChatModal: true });
      return { ok: true, reason: url ? undefined : "no-url" };
    };
    const done = await createTransferRunner(good.port, options).startCall(HOMER, "popp-bot");
    expect(done).toMatchObject({ ok: true, botId: "homer" });
    expect(good.sim.calls).toEqual(["hangup", "open", "end-and-chat", "start"]);

    // The first click is swallowed. The runner clicks again and the second one lands.
    const swallowed = makeSim(liveCall());
    let endClicks = 0;
    swallowed.port.openDeepLink = async () => {
      swallowed.sim.calls.push("open");
      swallowed.next({ endChatModal: true });
      return { ok: true };
    };
    swallowed.port.clickEndAndChat = async () => {
      swallowed.sim.calls.push("end-and-chat");
      endClicks += 1;
      if (endClicks >= 2) swallowed.next({ start: true });
      return { ok: true };
    };
    const retried = await createTransferRunner(swallowed.port, options).startCall(HOMER, "popp-bot");
    expect(retried).toMatchObject({ ok: true, botId: "homer" });
    expect(swallowed.sim.calls.filter((call) => call === "end-and-chat")).toHaveLength(2);

    // The modal never goes away. Clicks are capped at three and no Start click follows.
    const bad = makeSim(liveCall());
    bad.port.openDeepLink = async () => {
      bad.sim.calls.push("open");
      bad.next({ endChatModal: true });
      return { ok: true };
    };
    bad.port.clickEndAndChat = async () => {
      bad.sim.calls.push("end-and-chat");
      return { ok: true };
    };
    const stuck = await createTransferRunner(bad.port, options).startCall(HOMER, "popp-bot");
    expect(stuck).toMatchObject({ ok: false, reason: "modal-stuck", stage: "resolving-modal" });
    const badClicks = bad.sim.calls.filter((call) => call === "end-and-chat").length;
    expect(badClicks).toBeGreaterThanOrEqual(1);
    expect(badClicks).toBeLessThanOrEqual(3);
    expect(bad.sim.calls).not.toContain("start");

    // A refused End and chat click fails right away.
    const refused = makeSim(liveCall());
    refused.port.openDeepLink = async () => {
      refused.next({ endChatModal: true });
      return { ok: true };
    };
    refused.port.clickEndAndChat = async () => ({ ok: false, reason: "click-refused" });
    const refusedOutcome = await createTransferRunner(refused.port, options).startCall(HOMER, "popp-bot");
    expect(refusedOutcome).toMatchObject({ ok: false, reason: "modal-stuck", detail: "click-refused" });
  });

  it("verifies hang up: the old call must go, and the new call must show a real Hang up", async () => {
    // The old call never ends: fail before opening anything else.
    const sticky = makeSim(liveCall());
    sticky.port.clickHangup = async () => {
      sticky.sim.calls.push("hangup");
      return { ok: true };
    };
    const endFailed = await createTransferRunner(sticky.port, { pollMs: 100, endTimeoutMs: 500 }).startCall(HOMER, "popp-bot");
    expect(endFailed).toMatchObject({ ok: false, reason: "end-failed", stage: "ending-old-call" });
    // fix31: a stuck hang-up is retried (3 clicks in total), still ends end-failed, and the target is never opened.
    expect(sticky.sim.calls).toEqual(["hangup", "hangup", "hangup"]);

    // Start is clicked but Hang up never appears: no-hangup, never assumed live.
    const never = makeSim(ui({ start: true }));
    never.port.clickStartVoiceChat = async () => {
      never.sim.calls.push("start");
      never.next({});
      return { ok: true };
    };
    const noHangup = await createTransferRunner(never.port, { verifyTimeoutMs: 1000 }).startCall(HOMER, null);
    expect(noHangup).toMatchObject({ ok: false, reason: "no-hangup", stage: "verifying" });
    expect(never.sim.calls).toEqual([`open:${HOMER.chatUrl}`, "start"]);

    // Already live on the target: nothing is clicked.
    const same = makeSim(liveCall());
    expect(await createTransferRunner(same.port).startCall(HOMER, "homer")).toEqual({ ok: true, noop: true, botId: "homer" });
    expect(same.sim.calls).toEqual([]);

    // runner.hangup(): Return-to-call is not a visible call, a mounted Hang up is clicked at once, and a stuck call is reported.
    const hangupLabel = HANGUP_BUTTONS[0];
    const away = makeSim(snapshotFromControls([{ controlType: "Hyperlink", name: "Return to the voice chat with PoppBot" }]));
    const runner = createTransferRunner(away.port, { pollMs: 100, endTimeoutMs: 500 });
    expect(await runner.hangup()).toEqual({ ok: false, reason: "call-not-visible" });
    expect(away.sim.calls).toEqual([]);

    away.sim.state = snapshotFromControls([
      { controlType: "Button", name: hangupLabel },
      { controlType: "Button", name: "Mute" },
    ]);
    expect(await runner.hangup()).toEqual({ ok: true });
    expect(away.sim.calls).toEqual(["hangup"]);

    const stuckCall = makeSim(liveCall());
    stuckCall.port.clickHangup = async () => ({ ok: true });
    expect(await createTransferRunner(stuckCall.port, { pollMs: 100, endTimeoutMs: 500 }).hangup()).toEqual({ ok: false, reason: "end-failed" });
  });

  it("call-signals: a real Hang up button is hangup, a Return hyperlink is return-to-call only", () => {
    const hangupLabel = HANGUP_BUTTONS[0];
    const startLabel = START_BUTTONS[0];
    expect(hangupLabel).toBeTruthy();
    expect(startLabel).toBeTruthy();
    expect(acceptedCallControl({ controlType: "Button", name: hangupLabel })).toBe("hangup");
    expect(acceptedCallControl({ controlType: "ControlType.Button", name: `  ${hangupLabel.toUpperCase()}  ` })).toBe("hangup");
    expect(acceptedCallControl({ controlType: "Button", name: startLabel })).toBe("start");
    expect(acceptedCallControl({ controlType: "Button", name: "Mute" })).toBe("mute");
    expect(acceptedCallControl({ controlType: "Button", name: "Unmute" })).toBe("unmute");
    expect(acceptedCallControl({ controlType: "Hyperlink", name: "Return to the voice chat" })).toBe("return");
    expect(acceptedCallControl({ controlType: "Hyperlink", name: "Return to the voice chat with PoppBot" })).toBe("return");
    expect(acceptedCallControl({ controlType: "Button", name: "Return to the voice chat PoppBot" })).toBe("return");
    // Look-alikes and wrong control types are not controls.
    expect(acceptedCallControl({ controlType: "Hyperlink", name: hangupLabel })).toBeNull();
    expect(acceptedCallControl({ controlType: "Text", name: hangupLabel })).toBeNull();
    expect(acceptedCallControl({ controlType: "Group", name: "Return to the voice chat" })).toBeNull();
    expect(acceptedCallControl({ controlType: "Button", name: "Return to the voice chatter" })).toBeNull();
    expect(acceptedCallControl({ controlType: "Button", name: `${hangupLabel} now` })).toBeNull();
    expect(acceptedCallControl({ controlType: "Button", name: "" })).toBeNull();
    // Anything inside the transcript is never a control, even when it quotes one.
    expect(acceptedCallControl({ controlType: "Button", name: hangupLabel, inTranscript: true })).toBeNull();
    expect(acceptedCallControl({ controlType: "Hyperlink", name: "Return to the voice chat", inTranscript: true })).toBeNull();
  });

  it("call-signals: snapshots come from real controls only", () => {
    const hangupLabel = HANGUP_BUTTONS[0];
    const startLabel = START_BUTTONS[0];
    const live = snapshotFromControls([{ controlType: "Button", name: hangupLabel }, { controlType: "Button", name: "Mute" }], 7);
    expect(live).toMatchObject({ hangup: true, mute: "off", muteName: "Mute", hangupName: hangupLabel, start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 7 });
    const muted = snapshotFromControls([{ controlType: "Button", name: hangupLabel }, { controlType: "Button", name: "Unmute" }]);
    expect(muted).toMatchObject({ hangup: true, mute: "on", muteName: "Unmute" });

    const away = snapshotFromControls([{ controlType: "Hyperlink", name: "Return to the voice chat with PoppBot" }, { controlType: "Button", name: startLabel }]);
    expect(away).toMatchObject({ hangup: false, returnToCall: true, start: true, startName: startLabel, mute: "unknown", muteName: null });

    // Mute is only meaningful while a call is up.
    const noCall = snapshotFromControls([{ controlType: "Button", name: "Mute" }, { controlType: "Button", name: startLabel }]);
    expect(noCall).toMatchObject({ hangup: false, mute: "unknown", muteName: null, start: true });

    const quoted = snapshotFromControls([
      { controlType: "Button", name: hangupLabel, inTranscript: true },
      { controlType: "Button", name: startLabel },
    ]);
    expect(quoted.hangup).toBe(false);
    expect(quoted.hangupName).toBeNull();
    expect(quoted.start).toBe(true);

    const modal = snapshotFromControls([
      { controlType: "Button", name: "End and chat", inModal: true },
      { controlType: "Button", name: "Cancel", inModal: true },
      { controlType: "Text", name: "Ignored", inModal: true },
      { controlType: "Button", name: hangupLabel, inModal: true },
    ]);
    expect(modal.endChatModal).toBe(true);
    expect(modal.modalNames).toEqual(["End and chat", "Cancel", hangupLabel]);
    expect(modal.hangup).toBe(false);

    const empty = snapshotFromControls([]);
    expect(empty).toMatchObject({ treeReady: false, hangup: false, start: false, endChatModal: false, mute: "unknown" });
  });

  it("call-signals: End and chat is a live hang-up only when no Cancel button is beside it", () => {
    const alone = snapshotFromControls([
      { controlType: "Button", name: "End and chat" },
      { controlType: "Button", name: "Mute" },
    ]);
    expect(alone).toMatchObject({ hangup: true, hangupName: "End and chat", mute: "off", endChatModal: false });
    expect(deriveCallStatus(alone)).toBe("live");
    expect(deriveCallStatus(snapshotFromControls([{ controlType: "Button", name: "End and chat" }]))).toBe("live");

    const modal = snapshotFromControls([
      { controlType: "Button", name: "End and chat" },
      { controlType: "Button", name: "Cancel" },
    ]);
    expect(modal).toMatchObject({ hangup: false, hangupName: null, endChatModal: true });
    // fix36 Item 2: the open End chat modal is a live call (it hides Hang up, the call is still up behind it).
    expect(deriveCallStatus(modal)).toBe("live");

    const overCall = snapshotFromControls([
      { controlType: "Button", name: "Hang up" },
      { controlType: "Button", name: "End and chat" },
      { controlType: "Button", name: "Cancel" },
    ]);
    expect(overCall).toMatchObject({ hangup: true, hangupName: "Hang up", endChatModal: true });

    const quoted = snapshotFromControls([
      { controlType: "Button", name: "End and chat", inTranscript: true },
      { controlType: "Button", name: "Start voice chat" },
    ]);
    expect(quoted).toMatchObject({ hangup: false, start: true });
  });

  it("windows/uia-host.ps1 treats End and chat as hang-up only through Find-HangupButton and the snapshot Cancel check", () => {
    const host = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");
    expect(host).toContain('$script:HangupButtons = @("Hang up", "End and chat")');
    expect(host).toContain("function Find-HangupButton");
    expect(host).toContain("$endAndChatHangup");
    expect(host).not.toContain("Find-ButtonByName $script:HangupButtons");
  });
});
