import { describe, expect, it } from "vitest";
import type { GrokUiState } from "../src/secretary/call-signals";
import { createTransferRunner, type UiaPort } from "../src/secretary/transfer";

/** Stand-in: a live call; Hang up ends it, Start voice chat starts a new one. */
function fakePort(deepLinkOk: boolean, sidebarOk = true) {
  const calls: string[] = [];
  let seq = 0;
  let live = true;
  let clock = 0;
  const snap = (): GrokUiState =>
    ({
      hangup: live,
      mute: live ? "off" : "unknown",
      start: !live,
      returnToCall: false,
      endChatModal: false,
      treeReady: true,
      seq: (seq += 1),
      hangupName: live ? "Hang up" : null,
      startName: live ? null : "Start voice chat",
      muteName: null,
      modalNames: [],
    }) as GrokUiState;
  const port: UiaPort = {
    snapshot: async () => snap(),
    clickHangup: async () => {
      calls.push("hangup");
      live = false;
      return { ok: true };
    },
    openDeepLink: async () => {
      calls.push("deeplink");
      return deepLinkOk ? { ok: true } : { ok: false, reason: "grokbot-unregistered" };
    },
    clickSidebarBot: async (name) => {
      calls.push(`sidebar:${name}`);
      return sidebarOk ? { ok: true } : { ok: false, reason: "sidebar-miss" };
    },
    clickEndAndChat: async () => ({ ok: true }),
    clickStartVoiceChat: async () => {
      calls.push("start");
      live = true;
      return { ok: true };
    },
    clickMuteToggle: async () => ({ ok: true }),
    boostVolume: async () => ({ ok: true, before: -1, after: -1 }),
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  };
  return { port, calls };
}

const homer = { botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" };

describe("transfer step 2 deep link fallback", () => {
  it("uses the sidebar click when the deep link cannot open (grokbot:// unregistered)", async () => {
    const { port, calls } = fakePort(false);
    const outcome = await createTransferRunner(port).startCall(homer, "popp-bot");
    expect(outcome.ok).toBe(true);
    expect(calls).toEqual(["hangup", "deeplink", "sidebar:Homer", "start"]);
  });

  it("never clicks the sidebar when the deep link opens", async () => {
    const { port, calls } = fakePort(true);
    const outcome = await createTransferRunner(port).startCall(homer, "popp-bot");
    expect(outcome.ok).toBe(true);
    expect(calls).toEqual(["hangup", "deeplink", "start"]);
  });

  it("fails open-failed when both the deep link and the sidebar fail", async () => {
    const { port, calls } = fakePort(false, false);
    const outcome = await createTransferRunner(port).startCall(homer, "popp-bot");
    expect(outcome).toMatchObject({ ok: false, reason: "open-failed", stage: "opening-target" });
    expect(calls).toEqual(["hangup", "deeplink", "sidebar:Homer"]);
  });
});
