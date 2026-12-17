import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { localIntent } from "../src/secretary/intent";
import { interpretCall } from "../src/secretary/buttons";
import {
  callerQuietDue,
  deskPresence,
  hangupPlan,
  isStartControl,
  keepCallAfterMiss,
  promoteUnknownCall,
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
    expect(verdictFromSignals({ labels: ["Mute"], connecting: false, start: true })).toBe("live");
    expect(verdictFromSignals({ labels: ["Voice chat in progress"], connecting: false, start: false })).toBe("live");
    expect(verdictFromSignals({ labels: ["Return to the voice chat"], connecting: false, start: false })).toBe("live");
    expect(interpretCall({ startName: "Start voice chat", hangupName: "", connecting: false, signals: ["Mute"] })).toBe("live");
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
    expect(back.call).toBe("live");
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

  it("treats a missing Start button as live and does not drop the call", () => {
    expect(promoteUnknownCall({ phase: "waking", call: "unknown", startPresent: false, unknownSince: 1_000, now: 2_000 })).toBe("unknown");
    expect(promoteUnknownCall({ phase: "waking", call: "unknown", startPresent: false, unknownSince: 1_000, now: 2_600 })).toBe("live");
    expect(promoteUnknownCall({ phase: "calling", call: "unknown", startPresent: true, unknownSince: 1_000, now: 4_000 })).toBe("unknown");
    expect(promoteUnknownCall({ phase: "idle", call: "unknown", startPresent: false, unknownSince: 1_000, now: 4_000 })).toBe("unknown");
    expect(stallRetry({ phase: "waking", pose: "connecting", call: "unknown", startPresent: false, since: 1_000, now: 12_000, retried: false })).toBe("assume-live");
    expect(stallRetry({ phase: "waking", pose: "connecting", call: "idle", startPresent: true, since: 1_000, now: 12_000, retried: false })).toBe("press-start");
    expect(stallRetry({ phase: "waking", pose: "connecting", call: "idle", startPresent: true, since: 1_000, now: 12_000, retried: true })).toBe("assume-live");
    expect(keepCallAfterMiss("start-not-available", "waking")).toBe(true);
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
    expect(deskPresence({ ...base, resting: true })).toEqual({ id: "sleeping", label: "Zzz" });
    expect(deskPresence({ ...base, phase: "waking", call: "unknown" }).label).toBe("Connecting 3s");
    expect(deskPresence({ ...base, phase: "calling", call: "unknown" }).id).toBe("connecting");
    expect(deskPresence({ ...base, phase: "calling", call: "live" }).id).toBe("live");
    expect(deskPresence({ ...base, phase: "transferring", call: "live" }).label).toBe("Transferring to Homer");
    expect(deskPresence({ ...base, heard: "hang up" }).label).toBe("Heard: hang up");
    expect(localIntent("switch to Homer").type).toBe("transfer");
    expect(intentLog("final", "send me to Homer please", { type: "transfer", botId: "homer", botName: "Homer" }, "matcher")).toContain("result=transfer:Homer");
    expect(intentLog("final", "x".repeat(200), { type: "none" }, "model").length).toBeLessThan(180);
  });
});
