import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { interpretCall } from "../src/secretary/buttons";
import { localIntent, transferMissReady, unresolvedTransfer } from "../src/secretary/intent";
import {
  callerQuietDue,
  deskPresence,
  hangupPlan,
  isStartControl,
  keepCallAfterMiss,
  shouldHoldCommand,
  snapshotFromControls,
  stallRetry,
  statusLamp,
  verdictFromSignals,
  wakeStall,
} from "../src/secretary/call-signals";
import { findTransfer } from "../src/bots/calls";
import { intentLog } from "../src/secretary/intent";
import { defaultSettings } from "../src/core/settings";

describe("Grok Bot 1.10.1 call signals", () => {
  it("keeps one table for the app and the Windows host", () => {
    const json = JSON.parse(readFileSync(new URL("../windows/call-signals.json", import.meta.url), "utf8")) as {
      live: string[];
      hangup: string[];
    };
    const host = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");
    expect(host).toContain("call-signals.json");
    expect(json.live).toEqual([
      "End call",
      "Hang up",
      "End voice chat",
      "Leave call",
      "Disconnect",
      "Mute",
      "Unmute",
      "Voice chat in progress",
      "Return to the voice chat",
    ]);
    expect(json.hangup).toEqual(["End call", "Hang up", "End voice chat", "Leave call", "Disconnect"]);
    const start = JSON.parse(readFileSync(new URL("../windows/call-signals.json", import.meta.url), "utf8")) as { start: string[] };
    expect(start.start).toEqual(["Start voice chat"]);
    expect(isStartControl("Voice chat")).toBe(false);
    expect(isStartControl("Call")).toBe(false);
    expect(isStartControl("Start voice chat")).toBe(true);
    expect(interpretCall({ startName: "", hangupName: "Hang up", connecting: false, signals: ["Mute"] })).toBe("live");
    expect(interpretCall({ startName: "", hangupName: "", connecting: false, signals: ["Mute", "Voice chat in progress"] })).toBe("unknown");
    expect(interpretCall({ startName: "Start voice chat", hangupName: "", connecting: false, signals: ["Mute"] })).toBe("idle");
    expect(verdictFromSignals({ labels: [], connecting: true, start: false })).toBe("connecting");
    expect(verdictFromSignals({ labels: [], connecting: false, start: true })).toBe("idle");
  });

  it("ignores transcript text and only accepts real call buttons", () => {
    const transcript = snapshotFromControls([
      { controlType: "ControlType.Text", name: "Return to the voice chat with PoppBot", inTranscript: true },
      { controlType: "ControlType.Text", name: "Start voice chat", inTranscript: true },
      { controlType: "ControlType.Group", name: "Voice chat" },
      { controlType: "ControlType.Button", name: "Call" },
    ]);
    expect(transcript).toEqual({ call: "unknown", startName: "", hangupName: "", signals: [] });
    const live = snapshotFromControls([
      { controlType: "ControlType.Text", name: "please return to the voice chat", inTranscript: true },
      { controlType: "ControlType.Button", name: "Hang up" },
      { controlType: "ControlType.Hyperlink", name: "Return to the voice chat with Homer" },
    ]);
    expect(live.call).toBe("live");
    expect(live.hangupName).toBe("Hang up");
    expect(live.signals).not.toContain("please return to the voice chat");
    const back = snapshotFromControls([
      { controlType: "ControlType.Hyperlink", name: "Return to the voice chat with PoppBot" },
    ]);
    expect(back.hangupName).toBe("Return to the voice chat with PoppBot");
    expect(back.call).toBe("unknown");
    const host = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");
    expect(host).toContain('Test-InTranscript');
    expect(host).not.toContain("$hangupName = [string]$signals[0]");
    const call = readFileSync(new URL("../windows/uia-call.ps1", import.meta.url), "utf8");
    expect(call).not.toContain('"Voice chat", "Call"');
    expect(call).toContain("TogglePattern");
    expect(call).toContain("LegacyIAccessiblePattern");
    expect(call).toContain("foreign-window");
  });

  it("returns to the call before hanging up when that is the only control", () => {
    expect(hangupPlan(["End call", "Mute"])).toBe("hangup");
    expect(hangupPlan(["Return to the voice chat"])).toBe("return-then-hangup");
    expect(hangupPlan(["Start voice chat"])).toBe("absent");
  });

  it("drops a stuck wake after 10s and retries once", () => {
    expect(wakeStall({ phase: "waking", pose: "connecting", call: "unknown", since: 0, now: 11_000, retried: false })).toEqual({
      stalled: false,
      retry: false,
    });
    expect(wakeStall({ phase: "waking", pose: "connecting", call: "unknown", since: 1_000, now: 9_000, retried: false }).stalled).toBe(false);
    expect(wakeStall({ phase: "waking", pose: "connecting", call: "idle", since: 1_000, now: 12_000, retried: false })).toEqual({
      stalled: true,
      retry: true,
    });
    expect(wakeStall({ phase: "waking", pose: "connecting", call: "unknown", since: 1_000, now: 12_000, retried: true })).toEqual({
      stalled: true,
      retry: false,
    });
    expect(wakeStall({ phase: "waking", pose: "connecting", call: "live", since: 1_000, now: 20_000, retried: false }).stalled).toBe(false);
    expect(statusLamp("unknown", "waking", false)).toBe("connecting");
    expect(statusLamp("live", "calling", false)).toBe("live");
    expect(statusLamp("unknown", "idle", true)).toBe("idle");
  });

  it("ends a live call when Jamie is quiet, and voice idle commands hang up", () => {
    expect(defaultSettings().callerQuietSec).toBe(30);
    expect(callerQuietDue(0, 29_000, 30, "calling")).toBe(false);
    expect(callerQuietDue(0, 30_000, 30, "calling")).toBe(true);
    expect(callerQuietDue(0, 30_000, 30, "idle")).toBe(false);
    expect(callerQuietDue(0, 30_000, 0, "calling")).toBe(false);
    expect(localIntent("hang up")).toEqual({ type: "hangup" });
    expect(localIntent("end call")).toEqual({ type: "hangup" });
    expect(localIntent("go idle")).toEqual({ type: "hangup" });
  });

  it("is live only when Hang up is present, and a missing Start button is not a call", () => {
    expect(interpretCall({ startName: "", hangupName: "Hang up", connecting: false, signals: ["Mute"] })).toBe("live");
    expect(interpretCall({ startName: "", hangupName: "", connecting: false, signals: ["Cancel", "End and chat"] })).toBe("unknown");
    expect(interpretCall({ startName: "", hangupName: "Return to the voice chat", connecting: false })).toBe("unknown");
    expect(stallRetry({ phase: "waking", pose: "connecting", call: "unknown", startPresent: false, since: 1_000, now: 12_000, retried: false })).toBe("give-up");
    expect(stallRetry({ phase: "waking", pose: "connecting", call: "idle", startPresent: true, since: 1_000, now: 12_000, retried: false })).toBe("press-start");
    expect(stallRetry({ phase: "waking", pose: "connecting", call: "idle", startPresent: true, since: 1_000, now: 12_000, retried: true })).toBe("give-up");
    expect(keepCallAfterMiss("start-not-available", "waking")).toBe(false);
    expect(keepCallAfterMiss("start-not-available", "idle")).toBe(false);
    expect(shouldHoldCommand("waking")).toBe(true);
    expect(shouldHoldCommand("calling")).toBe(false);
  });

  it("matches casual transfer lines and logs the transcript", () => {
    expect(findTransfer("send me to Homer", ["send me to"])?.id).toBe("homer");
    expect(findTransfer("get me Marge", ["get me"])?.id).toBe("marge");
    expect(findTransfer("transfer to homr", ["transfer to"])?.id).toBe("homer");
    const base = { phase: "idle", call: "unknown" as const, resting: false, botName: "Homer", heard: null, connectingForSec: 3 };
    expect(deskPresence(base).id).toBe("idle");
    expect(deskPresence({ ...base, resting: true })).toEqual({ id: "sleeping", label: "Idle..." });
    expect(defaultSettings().micGate).toBe(0.08);
    expect(deskPresence({ ...base, phase: "waking", call: "unknown" }).label).toBe("Connecting 3s");
    expect(deskPresence({ ...base, phase: "calling", call: "unknown" }).id).toBe("connecting");
    expect(deskPresence({ ...base, phase: "calling", call: "live" }).id).toBe("live");
    expect(deskPresence({ ...base, phase: "transferring", call: "live" }).label).toBe("Transferring to Homer");
    expect(deskPresence({ ...base, heard: "hang up" }).label).toBe("Heard: hang up");
    expect(localIntent("switch to Homer").type).toBe("transfer");
    expect(unresolvedTransfer("transfer me to")).toBe("I couldn't find that bot");
    expect(transferMissReady("partial", 1000)).toBe(false);
    expect(transferMissReady("partial", 1200)).toBe(true);
    expect(transferMissReady("final", 0)).toBe(true);
    expect(localIntent("transfer me to").type).toBe("none");
    expect(transferMissReady("partial", 1000)).toBe(false);
    expect(localIntent("transfer me to Homer")).toEqual({ type: "transfer", botId: "homer", botName: "Homer" });
    const host = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");
    expect(host).toContain('Find-NamedButton "end and chat"');
    expect(host).toContain("Invoke-NamedButton $end");
    expect(host).toContain("if ($hangupName) { $call = \"live\" }");
    const secretary = readFileSync(new URL("../src/renderer/useSecretary.ts", import.meta.url), "utf8");
    const partial = secretary.slice(secretary.indexOf("const onPartial"), secretary.indexOf("const onSegment"));
    expect(partial).not.toContain("not-on-roster");
    expect(secretary).toContain("Couldn't start call");
    expect(secretary).not.toContain("assume-live");
    expect(secretary).not.toContain("unknown-no-start");
    expect(intentLog("final", "send me to Homer please", { type: "transfer", botId: "homer", botName: "Homer" }, "matcher")).toContain("result=transfer:Homer");
    expect(intentLog("final", "x".repeat(200), { type: "none" }, "model").length).toBeLessThan(180);
  });
});
