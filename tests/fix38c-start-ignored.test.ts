import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { GrokUiState } from "../src/secretary/call-signals";
import { UNKNOWN_LIVE_BOT, createLiveBotTracker, transferCurrentBot } from "../src/secretary/live-bot";
import { createTransferRunner, type UiaPort as TransferPort } from "../src/secretary/transfer";

function ui(partial: Partial<GrokUiState> = {}): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

describe("fix38c source check: useSecretary ingest idle->live", () => {
  const source = readFileSync(new URL("../src/renderer/useSecretary.ts", import.meta.url), "utf8");

  const blockStart = source.indexOf('if (prev === "idle" && next !== "idle") {');
  const blockEnd = blockStart >= 0 ? source.indexOf('} else if (next !== "idle" && !jobRef.current) {', blockStart) : -1;
  const idleLiveBlock = blockStart >= 0 && blockEnd > blockStart ? source.slice(blockStart, blockEnd) : "";

  it("finds the idle->live block", () => {
    expect(blockStart).toBeGreaterThanOrEqual(0);
    expect(blockEnd).toBeGreaterThan(blockStart);
    expect(idleLiveBlock.length).toBeGreaterThan(0);
  });

  it("no longer restores a verified bot into the live bot tracker on idle->live", () => {
    expect(idleLiveBlock).not.toContain("liveBotRef.current.verified(verified)");
    expect(source).not.toContain("liveBotRef.current.verified(verified)");
  });

  it('still has the "live bot unknown; label stays plain Live" path', () => {
    expect(idleLiveBlock).toContain("live bot unknown; label stays plain Live");
  });

  it("the successful job path still records the verified bot", () => {
    expect(source).toContain("liveBotRef.current.verified(outcome.botId)");
  });

  it("fix38b is intact", () => {
    expect(source).toContain("modalKeepsLive(");
    expect(source).toContain("modalWhileIdle");
  });
});

describe("fix38c: live-bot decision for 'transfer to Marge'", () => {
  it("stale case (pre-fix38c): a restored verified 'marge' makes the transfer look already live", () => {
    const tracker = createLiveBotTracker();
    tracker.verified("marge");
    expect(transferCurrentBot(false, tracker.get())).toBe("marge");
  });

  it("fixed case: idle clears the tracker and the call comes back up with no UI bot, so the transfer proceeds", () => {
    const tracker = createLiveBotTracker();
    // A stale verified bot from an earlier (failed) job.
    tracker.verified("marge");
    // Idle: ingest clears the tracker.
    tracker.ended();
    expect(tracker.get()).toBeNull();
    // idle->live with no UI bot: the unknown branch only clears; nothing is restored.
    tracker.ended();
    expect(tracker.get()).toBeNull();

    const current = transferCurrentBot(false, tracker.get());
    expect(current).toBe(UNKNOWN_LIVE_BOT);
    expect(current).not.toBe("marge");
  });
});

/**
 * Fake Grok Bot on a virtual clock (sleep advances it). The first Start click is ignored when `ignoreStarts` is 1:
 * it returns ok but the snapshot keeps Start visible and Hang up absent.
 */
function makeIgnoredStartSim(ignoreStarts: number) {
  let clock = 0;
  const sim = {
    state: ui({ hangup: true, mute: "off" }),
    calls: [] as string[],
    startClickTimes: [] as number[],
    lines: [] as string[],
  };
  const next = (partial: Partial<GrokUiState>): void => {
    sim.state = ui({ ...partial, seq: sim.state.seq + 1 });
  };
  let startClicks = 0;
  const port: TransferPort = {
    async snapshot() {
      return { ...sim.state };
    },
    async clickHangup() {
      sim.calls.push("hangup");
      // The old call ends: Start is back, Hang up gone.
      next({ start: true });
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
      sim.startClickTimes.push(clock);
      startClicks += 1;
      if (startClicks <= ignoreStarts) {
        // Ignored: ok result, but the UI is unchanged (Start still visible, no Hang up).
        next({ start: true });
        return { ok: true };
      }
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
    log(line) {
      sim.lines.push(line);
    },
  };
  return { sim, port };
}

describe("fix38c stand-in: start ignored once, Popp retries Start", () => {
  const cases: Array<{ label: string; currentBotId: string; chatUrl: string | null }> = [
    { label: "live on homer, deep link", currentBotId: "homer", chatUrl: "grokbot://chat/marge" },
    { label: "live on homer, sidebar", currentBotId: "homer", chatUrl: null },
    { label: "unknown live bot, deep link", currentBotId: UNKNOWN_LIVE_BOT, chatUrl: "grokbot://chat/marge" },
    { label: "unknown live bot, sidebar", currentBotId: UNKNOWN_LIVE_BOT, chatUrl: null },
  ];

  for (const c of cases) {
    it(`retries Start about 3 s later and succeeds (${c.label})`, async () => {
      const { sim, port } = makeIgnoredStartSim(1);
      const marge = { botId: "marge", name: "Marge", chatUrl: c.chatUrl };
      const outcome = await createTransferRunner(port).startCall(marge, c.currentBotId, {
        kind: "transfer",
        explicitUserTransfer: true,
      });

      expect(outcome).toMatchObject({ ok: true, botId: "marge" });

      // The old call was hung up, then the target was opened, then Start was clicked.
      const hangupIndex = sim.calls.indexOf("hangup");
      const openIndex = sim.calls.findIndex((call) => call.startsWith("open:") || call.startsWith("sidebar:"));
      const startIndex = sim.calls.indexOf("start");
      expect(hangupIndex).toBeGreaterThanOrEqual(0);
      expect(openIndex).toBeGreaterThan(hangupIndex);
      expect(startIndex).toBeGreaterThan(openIndex);
      if (c.chatUrl) expect(sim.calls[openIndex]).toBe(`open:${c.chatUrl}`);
      else expect(sim.calls[openIndex]).toBe("sidebar:Marge");

      // Start was clicked at least twice, the second about 3 s after the first.
      const startClicks = sim.calls.filter((call) => call === "start").length;
      expect(startClicks).toBeGreaterThanOrEqual(2);
      expect(sim.startClickTimes.length).toBeGreaterThanOrEqual(2);
      const gap = sim.startClickTimes[1] - sim.startClickTimes[0];
      expect(gap).toBeGreaterThanOrEqual(2500);

      expect(sim.lines).toContain("start retry");
      // The end state is a real live call.
      expect(sim.state.hangup).toBe(true);
    });
  }

  it("control: when Start is not ignored there is a single click and no retry", async () => {
    const { sim, port } = makeIgnoredStartSim(0);
    const marge = { botId: "marge", name: "Marge", chatUrl: "grokbot://chat/marge" };
    const outcome = await createTransferRunner(port).startCall(marge, "homer", {
      kind: "transfer",
      explicitUserTransfer: true,
    });
    expect(outcome).toMatchObject({ ok: true, botId: "marge" });
    expect(sim.calls.filter((call) => call === "start")).toHaveLength(1);
    expect(sim.lines).not.toContain("start retry");
  });
});
