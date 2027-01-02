import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  acceptedCallControl,
  deriveCallStatus,
  HANGUP_BUTTONS,
  snapshotFromControls,
  START_BUTTONS,
  type GrokUiState,
  type UiaControl,
} from "../src/secretary/call-signals";
import {
  classifyIntent,
  hasTransferLead,
  intentLog,
  isMessageCommand,
  localIntent,
  matchRosterBot,
  parseTransferTail,
  resolveTransferTail,
  transferMissReady,
  unresolvedTransfer,
} from "../src/secretary/intent";
import { initialSilenceState, stepSilenceBookkeeping } from "../src/secretary/machine";

const BUTTON = "ControlType.Button";
const LINK = "ControlType.Hyperlink";

function button(name: string, extra: Partial<UiaControl> = {}): UiaControl {
  return { controlType: BUTTON, name, ...extra };
}

function ui(partial: Partial<GrokUiState>): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

describe("Popp Bot UI 2.5.0 shared call-signal table", () => {
  const json = JSON.parse(readFileSync(new URL("../windows/call-signals.json", import.meta.url), "utf8")) as {
    hangup: string[];
    start: string[];
  };

  it("exports the same lists the Windows host reads from the JSON file", () => {
    expect(HANGUP_BUTTONS).toEqual(json.hangup);
    expect(START_BUTTONS).toEqual(json.start);
    expect(json.hangup.length).toBeGreaterThan(0);
    expect(json.start.length).toBeGreaterThan(0);
    // 2.5.0 intentionally lists only "Hang up". "End call" is not a call-control label.
    expect(json.hangup).toContain("Hang up");
    expect(json.hangup).not.toContain("End call");
    expect(json.start).toContain("Start voice chat");
    for (const name of json.hangup) expect(json.start).not.toContain(name);
    for (const name of [...json.hangup, ...json.start]) {
      expect(name.toLowerCase()).not.toBe("mute");
      expect(name.toLowerCase()).not.toBe("unmute");
    }
  });

  it("accepts every listed button by exact name", () => {
    for (const name of json.hangup) expect(acceptedCallControl(button(name))).toBe("hangup");
    for (const name of json.start) expect(acceptedCallControl(button(name))).toBe("start");
  });
});

describe("deriveCallStatus", () => {
  it("is idle without a hang-up control, muted when the mic is muted, live otherwise", () => {
    expect(deriveCallStatus(ui({}))).toBe("idle");
    expect(deriveCallStatus(ui({ mute: "on" }))).toBe("idle");
    expect(deriveCallStatus(ui({ start: true }))).toBe("idle");
    expect(deriveCallStatus(ui({ returnToCall: true }))).toBe("idle");
    expect(deriveCallStatus(ui({ hangup: true, mute: "on" }))).toBe("muted");
    expect(deriveCallStatus(ui({ hangup: true, mute: "off" }))).toBe("live");
    expect(deriveCallStatus(ui({ hangup: true, mute: "unknown" }))).toBe("live");
  });
});

describe("acceptedCallControl", () => {
  it("accepts call buttons by exact name, ignoring case and outer spaces", () => {
    expect(acceptedCallControl(button("Hang up"))).toBe("hangup");
    expect(acceptedCallControl(button("  hang UP "))).toBe("hangup");
    expect(acceptedCallControl(button("Start voice chat"))).toBe("start");
    expect(acceptedCallControl(button("Mute"))).toBe("mute");
    expect(acceptedCallControl(button("Unmute"))).toBe("unmute");
    expect(acceptedCallControl({ controlType: "Button", name: "Hang up" })).toBe("hangup");
  });

  it("does not accept End call as a hang-up button in 2.5.0", () => {
    expect(acceptedCallControl(button("End call"))).toBeNull();
    expect(acceptedCallControl(button("  END CALL "))).toBeNull();
    expect(acceptedCallControl({ controlType: "Button", name: "End call" })).toBeNull();
  });

  it("rejects near matches, labels, and the wrong control types", () => {
    expect(acceptedCallControl(button("Hang up now"))).toBeNull();
    expect(acceptedCallControl(button("Mute microphone"))).toBeNull();
    expect(acceptedCallControl(button("Call"))).toBeNull();
    expect(acceptedCallControl(button("Voice chat"))).toBeNull();
    expect(acceptedCallControl(button("Voice chat in progress"))).toBeNull();
    expect(acceptedCallControl(button("Send message"))).toBeNull();
    expect(acceptedCallControl(button(""))).toBeNull();
    expect(acceptedCallControl({ controlType: "ControlType.Text", name: "Hang up" })).toBeNull();
    expect(acceptedCallControl({ controlType: "ControlType.Group", name: "Voice chat" })).toBeNull();
    expect(acceptedCallControl({ controlType: "ControlType.Text", name: "Return to the voice chat" })).toBeNull();
  });

  it("accepts a Hyperlink only as return-to-call, and matches the bot-name suffix", () => {
    expect(acceptedCallControl({ controlType: LINK, name: "Return to the voice chat" })).toBe("return");
    expect(acceptedCallControl({ controlType: LINK, name: "Return to the voice chat with Homer" })).toBe("return");
    expect(acceptedCallControl(button("Return to the voice chat"))).toBe("return");
    expect(acceptedCallControl(button("Return to the voice chat PoppBot"))).toBe("return");
    expect(acceptedCallControl({ controlType: LINK, name: "Return to the voice chatter" })).toBeNull();
    expect(acceptedCallControl(button("Return to the voice chatter"))).toBeNull();
    expect(acceptedCallControl({ controlType: LINK, name: "Hang up" })).toBeNull();
    expect(acceptedCallControl({ controlType: LINK, name: "Mute" })).toBeNull();
    expect(acceptedCallControl({ controlType: LINK, name: "Start voice chat" })).toBeNull();
  });

  it("never accepts anything inside the transcript, even when it quotes a control", () => {
    expect(acceptedCallControl(button("Hang up", { inTranscript: true }))).toBeNull();
    expect(acceptedCallControl(button("Start voice chat", { inTranscript: true }))).toBeNull();
    expect(acceptedCallControl({ controlType: LINK, name: "Return to the voice chat with PoppBot", inTranscript: true })).toBeNull();
  });
});

describe("snapshotFromControls", () => {
  it("reports an empty tree as not ready and idle", () => {
    expect(snapshotFromControls([])).toEqual({
      hangup: false,
      mute: "unknown",
      start: false,
      returnToCall: false,
      endChatModal: false,
      treeReady: false,
      seq: 0,
      hangupName: null,
      startName: null,
      muteName: null,
      modalNames: [],
    });
    expect(snapshotFromControls([], 7).seq).toBe(7);
  });

  it("ignores transcript text and labels that only look like call controls", () => {
    const state = snapshotFromControls([
      { controlType: "ControlType.Text", name: "Return to the voice chat with PoppBot", inTranscript: true },
      { controlType: "ControlType.Text", name: "Start voice chat", inTranscript: true },
      button("Hang up", { inTranscript: true }),
      { controlType: "ControlType.Group", name: "Voice chat" },
      button("Call"),
    ]);
    expect(state).toEqual({
      hangup: false,
      mute: "unknown",
      start: false,
      returnToCall: false,
      endChatModal: false,
      treeReady: true,
      seq: 0,
      hangupName: null,
      startName: null,
      muteName: null,
      modalNames: [],
    });
    expect(deriveCallStatus(state)).toBe("idle");
  });

  it("is live when Hang up and an open-mic Mute button are present", () => {
    const state = snapshotFromControls([button(" Hang up "), button("Mute")], 3);
    expect(state.hangup).toBe(true);
    expect(state.hangupName).toBe("Hang up");
    expect(state.mute).toBe("off");
    expect(state.muteName).toBe("Mute");
    expect(state.start).toBe(false);
    expect(state.seq).toBe(3);
    expect(deriveCallStatus(state)).toBe("live");
  });

  it("is muted when the button says Unmute", () => {
    const state = snapshotFromControls([button("Hang up"), button("Unmute")]);
    expect(state.hangupName).toBe("Hang up");
    expect(state.mute).toBe("on");
    expect(state.muteName).toBe("Unmute");
    expect(deriveCallStatus(state)).toBe("muted");
  });

  it("keeps the first match for each control and ignores the rest, including End call", () => {
    const state = snapshotFromControls([button("End call"), button("Hang up"), button("Mute"), button("Unmute")]);
    expect(state.hangup).toBe(true);
    expect(state.hangupName).toBe("Hang up");
    expect(state.muteName).toBe("Mute");
    expect(state.mute).toBe("off");

    const onlyEndCall = snapshotFromControls([button("End call"), button("Mute")]);
    expect(onlyEndCall.hangup).toBe(false);
    expect(onlyEndCall.hangupName).toBeNull();
    expect(deriveCallStatus(onlyEndCall)).toBe("idle");
  });

  it("does not report a mute state without a hang-up control", () => {
    const state = snapshotFromControls([button("Mute")]);
    expect(state.hangup).toBe(false);
    expect(state.mute).toBe("unknown");
    expect(state.muteName).toBeNull();
    expect(deriveCallStatus(state)).toBe("idle");
  });

  it("sees the Start button and the return-to-call link without calling it live", () => {
    const idle = snapshotFromControls([button("Start voice chat")]);
    expect(idle.start).toBe(true);
    expect(idle.startName).toBe("Start voice chat");
    expect(deriveCallStatus(idle)).toBe("idle");

    const back = snapshotFromControls([{ controlType: LINK, name: "Return to the voice chat with PoppBot" }]);
    expect(back.returnToCall).toBe(true);
    expect(back.hangup).toBe(false);
    expect(back.hangupName).toBeNull();
    expect(deriveCallStatus(back)).toBe("idle");

    const mixed = snapshotFromControls([
      { controlType: "ControlType.Text", name: "please return to the voice chat", inTranscript: true },
      button("Hang up"),
      { controlType: LINK, name: "Return to the voice chat with Homer" },
    ]);
    expect(mixed.hangup).toBe(true);
    expect(mixed.returnToCall).toBe(true);
  });

  it("collects end-chat modal buttons as modal names, never as call controls", () => {
    const state = snapshotFromControls([
      button("Hang up"),
      button("End and chat", { inModal: true }),
      button("Cancel", { inModal: true }),
      { controlType: "ControlType.Text", name: "End this chat?", inModal: true },
    ]);
    expect(state.endChatModal).toBe(true);
    expect(state.modalNames).toEqual(["End and chat", "Cancel"]);
    expect(state.hangupName).toBe("Hang up");

    const onlyModal = snapshotFromControls([button("Hang up", { inModal: true })]);
    expect(onlyModal.hangup).toBe(false);
    expect(onlyModal.modalNames).toEqual(["Hang up"]);
    expect(onlyModal.endChatModal).toBe(true);
  });
});

describe("silence bookkeeping follows the derived call status", () => {
  const base = { runnerIdle: true, micTalking: false, grokTalking: false, hangupAfterMs: 20_000 };

  it("resets everything while idle and never requests a hang-up", () => {
    const dirty = { quietSince: 10, hangupIn: 3, hangupRequested: true };
    const out = stepSilenceBookkeeping(dirty, { ...base, status: "idle", now: 500_000 });
    expect(out.state).toEqual(initialSilenceState());
    expect(out.requestHangup).toBe(false);
  });

  it("starts from an empty state", () => {
    expect(initialSilenceState()).toEqual({ quietSince: null, hangupIn: null, hangupRequested: false });
  });

  it("requests the hang-up at most once for a live call that stays quiet", () => {
    const status = deriveCallStatus(snapshotFromControls([button("Hang up"), button("Mute")]));
    expect(status).toBe("live");
    let state = initialSilenceState();
    const times: number[] = [];
    const t0 = 1_000;
    for (let now = t0; now <= t0 + base.hangupAfterMs + 120_000; now += 1_000) {
      const step = stepSilenceBookkeeping(state, { ...base, status, now });
      state = step.state;
      if (step.requestHangup) times.push(now);
    }
    expect(times).toHaveLength(1);
    expect(times[0]).toBeGreaterThanOrEqual(t0 + base.hangupAfterMs);
    expect(state.hangupRequested).toBe(true);
  });

  it("does not request while Jamie or Grok Bot is talking", () => {
    for (const talker of ["micTalking", "grokTalking"] as const) {
      let state = initialSilenceState();
      for (let now = 0; now <= 200_000; now += 1_000) {
        const step = stepSilenceBookkeeping(state, { ...base, status: "live", now, [talker]: true });
        state = step.state;
        expect(step.requestHangup).toBe(false);
        expect(state.hangupRequested).toBe(false);
      }
    }
  });
});

describe("transfer and hang-up intent", () => {
  it("hangs up on clear standalone phrases", () => {
    expect(localIntent("hang up")).toEqual({ type: "hangup" });
    expect(localIntent("end call")).toEqual({ type: "hangup" });
    expect(localIntent("go idle")).toEqual({ type: "hangup" });
  });

  it("transfers on a lead followed by a whole roster name", () => {
    const homer = { type: "transfer", botId: "homer", botName: "Homer" };
    expect(localIntent("transfer me to Homer")).toEqual(homer);
    expect(localIntent("transfer to Homer")).toEqual(homer);
    expect(localIntent("switch to Homer")).toEqual(homer);
    expect(localIntent("send me to Homer")).toEqual(homer);
    expect(localIntent("please transfer me to Homer")).toEqual(homer);
    expect(localIntent("transfer me to the Homer")).toEqual(homer);
    expect(localIntent("transfer me to Homer please")).toEqual(homer);
    expect(localIntent("put Homer on")).toEqual(homer);
    expect(localIntent("get me Marge")).toMatchObject({ type: "transfer", botId: "marge" });
  });

  it("does not guess: partial names, misspellings, and empty tails are not transfers", () => {
    expect(localIntent("transfer me to").type).toBe("none");
    expect(localIntent("transfer to homr").type).toBe("none");
    expect(localIntent("transfer me to Hom").type).toBe("none");
    expect(localIntent("put me on hold").type).toBe("none");
    expect(localIntent("good morning").type).toBe("none");
    expect(resolveTransferTail("")).toBeNull();
    expect(resolveTransferTail("homr")).toBeNull();
    expect(resolveTransferTail("Homer")?.id).toBe("homer");
    expect(resolveTransferTail("the Homer")?.id).toBe("homer");
  });

  it("treats message commands as messages, never transfers", () => {
    expect(isMessageCommand("text Homer hello")).toBe(true);
    expect(isMessageCommand("please email Marge the file")).toBe(true);
    expect(isMessageCommand("tell Homer I am late")).toBe(true);
    expect(isMessageCommand("send Homer a message")).toBe(true);
    expect(isMessageCommand("send me to Homer")).toBe(false);
    expect(isMessageCommand("send me back to Homer")).toBe(false);
    expect(isMessageCommand("transfer me to Homer")).toBe(false);
    expect(localIntent("text Homer hello").type).toBe("none");
    expect(localIntent("tell Homer to switch to Marge").type).toBe("none");
    expect(parseTransferTail("text Homer")).toBeNull();
    expect(unresolvedTransfer("message Homer to transfer me to Marge")).toBeNull();
  });

  it("parses the tail after a lead and detects a lead before the name arrives", () => {
    expect(parseTransferTail("transfer me to Homer")).toBe("homer");
    expect(parseTransferTail("transfer me to")).toBe("");
    expect(parseTransferTail("what a nice day")).toBeNull();
    expect(hasTransferLead("transfer me to")).toBe(true);
    expect(hasTransferLead("transfer me to Homer")).toBe(true);
    expect(hasTransferLead("hello there")).toBe(false);
    expect(hasTransferLead("text Homer")).toBe(false);
  });

  it("reports a missing bot only when the line is final or has settled", () => {
    expect(unresolvedTransfer("transfer me to")).toBe("I couldn't find that bot");
    expect(unresolvedTransfer("transfer me to Zzzz")).toBe("I couldn't find that bot");
    expect(unresolvedTransfer("transfer me to Homer")).toBeNull();
    expect(unresolvedTransfer("hello there")).toBeNull();
    expect(transferMissReady("partial", 1000)).toBe(false);
    expect(transferMissReady("partial", 1200)).toBe(true);
    expect(transferMissReady("final", 0)).toBe(true);
  });

  it("matches roster names exactly, ignoring case, spaces and punctuation", () => {
    expect(matchRosterBot("Homer")?.id).toBe("homer");
    expect(matchRosterBot("h o m e r")?.id).toBe("homer");
    expect(matchRosterBot("Hom")).toBeNull();
    expect(matchRosterBot("")).toBeNull();
  });

  it("never asks the model about a message command, and rejects a model pick that is only a name prefix", async () => {
    let called = false;
    const none = await classifyIntent("text Homer hello", async () => {
      called = true;
      return '{"intent":"transfer","bot":"Homer"}';
    });
    expect(called).toBe(false);
    expect(none).toEqual({ type: "none" });

    const prefix = await classifyIntent("transfer me to hom", async () => '{"intent":"transfer","bot":"Homer"}');
    expect(prefix).toEqual({ type: "none" });

    const full = await classifyIntent("transfer me to Homer", async () => {
      throw new Error("should not be asked");
    });
    expect(full).toEqual({ type: "transfer", botId: "homer", botName: "Homer" });
  });

  it("logs what was heard in one short line", () => {
    expect(intentLog("final", "send me to Homer please", { type: "transfer", botId: "homer", botName: "Homer" }, "matcher")).toBe(
      "heard final send me to Homer please result=transfer:Homer via=matcher",
    );
    expect(intentLog("partial", "hang up", { type: "hangup" }, "matcher")).toBe("heard partial hang up result=hangup via=matcher");
    expect(intentLog("final", "x".repeat(200), { type: "none" }, "model").length).toBeLessThan(180);
  });
});
