import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deriveCallStatus, modalKeepsLive, type GrokCallStatus, type GrokUiState } from "../src/secretary/call-signals";
import { createCallHold, type CallHold, type HeldStatus } from "../src/secretary/call-hold";
import { UNKNOWN_LIVE_BOT, createLiveBotTracker, transferCurrentBot } from "../src/secretary/live-bot";
import { createTransferRunner, type UiaPort as TransferPort } from "../src/secretary/transfer";

function ui(partial: Partial<GrokUiState> = {}): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

/**
 * Stand-in for the status part of useSecretary ingest after fix38b.
 * `shown` is the status shown before this read (statusRef.current in the hook).
 * Feeds createCallHold exactly the way ingest does and returns the status that would be shown next.
 */
function ingestLikeUseSecretary(hold: CallHold, shown: GrokCallStatus, snap: GrokUiState): GrokCallStatus {
  const derivedBase = deriveCallStatus(snap);
  const modalHeld = modalKeepsLive(shown, snap);
  const modalWhileIdle = snap.treeReady && snap.endChatModal && !snap.hangup && shown === "idle";
  let derived: GrokCallStatus = derivedBase;
  if (modalWhileIdle) {
    derived = "idle";
  } else if (modalHeld && derivedBase === "idle") {
    derived = snap.mute === "on" ? "muted" : "live";
  }
  const held = hold.ingest(
    {
      ok: true,
      treeReady: snap.treeReady,
      hangup: snap.hangup,
      start: snap.start,
      endChatModal: modalWhileIdle ? false : snap.endChatModal,
    },
    derived as HeldStatus,
  );
  return held.status;
}

const liveSnap = (seq: number) => ui({ hangup: true, mute: "off", seq });
const endedSnap = (seq: number) => ui({ hangup: false, start: true, seq });
const modalSnap = (seq: number) => ui({ hangup: false, start: false, endChatModal: true, seq });

describe("fix38b modalKeepsLive", () => {
  it("is false for a modal that appears while idle (stuck modal after the old call ended)", () => {
    expect(modalKeepsLive("idle", ui({ treeReady: true, endChatModal: true, hangup: false }))).toBe(false);
  });

  it("is true when prev is live or muted and the modal is open with no Hang up", () => {
    const modal = ui({ treeReady: true, endChatModal: true, hangup: false });
    expect(modalKeepsLive("live", modal)).toBe(true);
    expect(modalKeepsLive("muted", modal)).toBe(true);
  });

  it("is false when the modal is not open, or the tree is not ready", () => {
    for (const prev of ["idle", "live", "muted"] as const) {
      expect(modalKeepsLive(prev, ui({ treeReady: true, endChatModal: false, hangup: false }))).toBe(false);
      expect(modalKeepsLive(prev, ui({ treeReady: false, endChatModal: true, hangup: false }))).toBe(false);
    }
  });
});

describe("fix38b stand-in: Popp never goes live behind a stuck modal", () => {
  it("stays idle when the modal appears after the old call was hung up, and through several polls", () => {
    const hold = createCallHold();
    let shown: GrokCallStatus = "idle";

    // A live call.
    shown = ingestLikeUseSecretary(hold, shown, liveSnap(1));
    expect(shown).toBe("live");

    // The transfer hangs up the old call: a real read with no Hang up, Start is back.
    shown = ingestLikeUseSecretary(hold, shown, endedSnap(2));
    expect(shown).toBe("idle");

    // The modal appears while idle: Hang up absent, Start absent.
    shown = ingestLikeUseSecretary(hold, shown, modalSnap(3));
    expect(shown).toBe("idle");

    // The modal stays open for several polls.
    for (let seq = 4; seq < 12; seq += 1) {
      shown = ingestLikeUseSecretary(hold, shown, modalSnap(seq));
      expect(shown).toBe("idle");
      expect(hold.status()).toBe("idle");
    }
  });

  it("regression shape: passing the modal through as live (pre-fix38b) would have gone idle->live", () => {
    const hold = createCallHold();
    hold.ingest({ ok: true, treeReady: true, hangup: true, start: false, endChatModal: false }, "live");
    hold.ingest({ ok: true, treeReady: true, hangup: false, start: true, endChatModal: false }, "idle");
    expect(hold.status()).toBe("idle");
    // Pre-fix: derived follows the modal as live and endChatModal is passed through.
    const old = hold.ingest({ ok: true, treeReady: true, hangup: false, start: false, endChatModal: true }, deriveCallStatus(modalSnap(3)) as HeldStatus);
    expect(old.status).toBe("live");
  });

  it("contrast: a call that was live with the modal opened over it stays live", () => {
    const hold = createCallHold();
    let shown: GrokCallStatus = "idle";
    shown = ingestLikeUseSecretary(hold, shown, liveSnap(1));
    expect(shown).toBe("live");

    // prev is live, so modalKeepsLive is true and ingest passes endChatModal true and derived "live".
    expect(modalKeepsLive(shown, modalSnap(2))).toBe(true);
    for (let seq = 2; seq < 8; seq += 1) {
      shown = ingestLikeUseSecretary(hold, shown, modalSnap(seq));
      expect(shown).toBe("live");
    }
  });
});

describe("fix38b stand-in: hangup stuck follow-on (live bot tracker)", () => {
  it("clears the observed bot when status returns to idle, so a transfer to it is not 'already live'", () => {
    const hold = createCallHold();
    const tracker = createLiveBotTracker();
    let shown: GrokCallStatus = "idle";

    const step = (snap: GrokUiState) => {
      shown = ingestLikeUseSecretary(hold, shown, snap);
      // ingest: idle clears the tracker.
      if (shown === "idle") tracker.ended();
    };

    // Live call, bot observed as homer.
    step(liveSnap(1));
    expect(shown).toBe("live");
    tracker.observed("homer");
    expect(tracker.get()).toBe("homer");

    // Transfer hangs up the old call, then the modal sticks.
    step(endedSnap(2));
    expect(shown).toBe("idle");
    expect(tracker.get()).toBeNull();
    step(modalSnap(3));
    step(modalSnap(4));
    expect(shown).toBe("idle");
    expect(tracker.get()).toBeNull();

    // The stand-in restarts live with an unknown bot (idle->live with no UI bot and no verified transfer: tracker stays clear).
    step(liveSnap(5));
    expect(shown).toBe("live");
    tracker.ended();
    expect(tracker.get()).toBeNull();

    const current = transferCurrentBot(false, tracker.get());
    expect(current).not.toBe("homer");
    expect(current).toBe(UNKNOWN_LIVE_BOT);
  });

  it("regression: an uncleared tracker still says homer, which would drop a transfer to homer as already live", () => {
    const tracker = createLiveBotTracker();
    tracker.observed("homer");
    expect(transferCurrentBot(false, tracker.get())).toBe("homer");
    expect(transferCurrentBot(false, "homer")).toBe("homer");
  });
});

describe("fix38b stand-in: Popp clicks a Hang up that stays mounted", () => {
  it("clicks Hang up, retries, and never reports success", async () => {
    let clock = 0;
    const calls: string[] = [];
    const lines: string[] = [];
    const port: TransferPort = {
      async snapshot() {
        // Hang up stays mounted no matter how often it is clicked.
        return ui({ hangup: true, mute: "off", seq: 1 });
      },
      async clickHangup(method) {
        calls.push(`hangup:${method ?? "invoke"}`);
        return { ok: true };
      },
      async openDeepLink(url) {
        calls.push(`open:${url}`);
        return { ok: true };
      },
      async clickSidebarBot(name) {
        calls.push(`sidebar:${name}`);
        return { ok: true };
      },
      async clickEndAndChat() {
        calls.push("end-and-chat");
        return { ok: true };
      },
      async clickStartVoiceChat() {
        calls.push("start");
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
      log(line) {
        lines.push(line);
      },
    };

    const homer = { botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" };
    const outcome = await createTransferRunner(port, { pollMs: 100, endTimeoutMs: 500 }).startCall(homer, "marge");

    expect(outcome.ok).toBe(false);
    expect(outcome).toMatchObject({ ok: false, reason: "end-failed", stage: "ending-old-call" });

    const hangupClicks = calls.filter((call) => call.startsWith("hangup"));
    expect(hangupClicks.length).toBeGreaterThanOrEqual(1);
    // Retried at least once, including the legacy fallback.
    expect(hangupClicks.length).toBeGreaterThanOrEqual(2);
    expect(hangupClicks).toContain("hangup:legacy");
    expect(lines.some((line) => line.startsWith("hangup retry"))).toBe(true);

    // The target is never opened or started behind a stuck call.
    expect(calls.some((call) => call.startsWith("open:") || call.startsWith("sidebar:"))).toBe(false);
    expect(calls).not.toContain("start");
  });
});

describe("fix38b source check: useSecretary ingest", () => {
  const source = readFileSync(new URL("../src/renderer/useSecretary.ts", import.meta.url), "utf8");

  it("uses modalKeepsLive(", () => {
    expect(source).toContain("modalKeepsLive(");
  });

  it("overrides the modal-while-idle case to idle", () => {
    expect(source).toMatch(/modalWhileIdle[\s\S]*?derived\s*=\s*"idle"/);
    expect(source).toMatch(/endChatModal:\s*modalWhileIdle\s*\?\s*false/);
  });
});
