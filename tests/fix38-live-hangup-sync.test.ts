import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createCallHold,
  DEFAULT_MAX_HOLD_MS,
  DEFAULT_MAX_HOLD_POLLS,
  isRealRead,
  type HeldStatus,
  type RawPoll,
} from "../src/secretary/call-hold";
import { deriveCallUiSync, deriveDeskView, type TransferJobView } from "../src/secretary/presence";
import type { GrokCallStatus } from "../src/secretary/call-signals";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ALL_STATUSES: GrokCallStatus[] = ["idle", "live", "muted"];

/** A real read of a live call: Hang up present, Start gone. */
const LIVE_POLL: RawPoll = { ok: true, windows: 1, treeReady: true, hangup: true, start: false };
/** A real read of an ended call: Hang up gone, Start back. */
const ENDED_POLL: RawPoll = { ok: true, windows: 1, treeReady: true, hangup: false, start: true };
/** A host read that is not usable (no windows, no UIA tree, error). */
const UNREADABLE_POLL: RawPoll = { ok: false, windows: 0, treeReady: false, error: "uia-unavailable" };

function deskFor(
  status: GrokCallStatus,
  extra: Partial<Parameters<typeof deriveDeskView>[0]> = {},
) {
  return deriveDeskView({
    status,
    job: null,
    confirmedBotId: "popp-bot",
    dozing: false,
    grokTalking: false,
    micTalking: false,
    reaction: null,
    ...extra,
  });
}

/** Feeds a poll to the hold and returns the status plus the UI derivations built from it (like the hook does). */
function uiAfter(
  hold: ReturnType<typeof createCallHold>,
  poll: RawPoll,
  derived: HeldStatus,
  extra: Partial<Parameters<typeof deriveDeskView>[0]> = {},
) {
  const result = hold.ingest(poll, derived);
  const sync = deriveCallUiSync(result.status);
  const desk = deskFor(result.status, extra);
  return { result, sync, desk };
}

const MARGE_BOT_ID = "marge-bot";

const transferJob: TransferJobView = {
  kind: "transfer",
  targetBotId: MARGE_BOT_ID,
  targetName: "Marge",
  step: "starting",
};

// ---------------------------------------------------------------------------
// 1. Single source of truth: deriveCallUiSync + deriveDeskView
// ---------------------------------------------------------------------------

describe("fix38: deriveCallUiSync is the single source of truth", () => {
  it.each(ALL_STATUSES)("showEndCall === showLiveLabel for status %s", (status) => {
    const sync = deriveCallUiSync(status);
    expect(sync.showEndCall).toBe(sync.showLiveLabel);
  });

  it("idle: no hang-up button and no Live label", () => {
    expect(deriveCallUiSync("idle")).toEqual({ showEndCall: false, showLiveLabel: false });
  });

  it.each(["live", "muted"] as const)("%s: both the hang-up button and the label show", (status) => {
    expect(deriveCallUiSync(status)).toEqual({ showEndCall: true, showLiveLabel: true });
  });

  it("idle (no job) badge is idle, never live", () => {
    const desk = deskFor("idle");
    expect(desk.badge.id).toBe("idle");
    expect(desk.badge.id).not.toBe("live");
    expect(desk.badge).toEqual({ id: "idle", label: "Idle" });
  });

  it("idle while dozing badge is sleeping, never live", () => {
    const desk = deskFor("idle", { dozing: true });
    expect(desk.badge).toEqual({ id: "sleeping", label: "Sleeping" });
    expect(desk.badge.id).not.toBe("live");
  });

  it("idle never reads Live even when the last confirmed bot is not Popp Bot", () => {
    const desk = deskFor("idle", { confirmedBotId: MARGE_BOT_ID, avatarName: "Marge" });
    expect(desk.badge).toEqual({ id: "idle", label: "Idle" });
    expect(desk.badge.label).not.toMatch(/live/i);
  });

  it("idle never reads Live even if the liveBotUnknown flag is stale", () => {
    const desk = deskFor("idle", { liveBotUnknown: true });
    expect(desk.badge.id).toBe("idle");
  });

  it("live: both flags true and badge is live", () => {
    const sync = deriveCallUiSync("live");
    const desk = deskFor("live");
    expect(sync.showEndCall).toBe(true);
    expect(sync.showLiveLabel).toBe(true);
    expect(desk.badge).toEqual({ id: "live", label: "Live" });
  });

  it("muted: both flags true and badge is muted", () => {
    const sync = deriveCallUiSync("muted");
    const desk = deskFor("muted");
    expect(sync.showEndCall).toBe(true);
    expect(sync.showLiveLabel).toBe(true);
    expect(desk.badge).toEqual({ id: "muted", label: "Muted" });
  });

  it("live and muted name the identified bot", () => {
    expect(deskFor("live", { confirmedBotId: MARGE_BOT_ID, avatarName: "Marge" }).badge).toEqual({
      id: "live",
      label: "Live · Marge",
    });
    expect(deskFor("muted", { confirmedBotId: MARGE_BOT_ID, avatarName: "Marge" }).badge).toEqual({
      id: "muted",
      label: "Muted · Marge",
    });
  });

  it("live with an unknown bot stays plain Live with the neutral Popp Bot avatar", () => {
    const desk = deskFor("live", { confirmedBotId: MARGE_BOT_ID, avatarName: "Marge", liveBotUnknown: true });
    expect(desk.badge).toEqual({ id: "live", label: "Live" });
    expect(desk.avatarBotId).toBe("popp-bot");
  });

  it("the badge is live/muted exactly when the button shows, for every status", () => {
    for (const status of ALL_STATUSES) {
      const sync = deriveCallUiSync(status);
      const desk = deskFor(status);
      const badgeLive = desk.badge.id === "live" || desk.badge.id === "muted";
      expect(badgeLive).toBe(sync.showEndCall);
      expect(badgeLive).toBe(sync.showLiveLabel);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Transitions: idle -> live -> ended
// ---------------------------------------------------------------------------

describe("fix38: idle -> live -> ended transitions", () => {
  it("exposes the documented hold ceilings", () => {
    expect(DEFAULT_MAX_HOLD_POLLS).toBe(6);
    expect(DEFAULT_MAX_HOLD_MS).toBe(6000);
  });

  it("starts idle with no button and no label", () => {
    const hold = createCallHold();
    expect(hold.status()).toBe("idle");
    expect(hold.heldLive()).toBe(false);
    const sync = deriveCallUiSync(hold.status());
    expect(sync).toEqual({ showEndCall: false, showLiveLabel: false });
    expect(deskFor(hold.status()).badge).toEqual({ id: "idle", label: "Idle" });
  });

  it("a live read turns the hold live and shows the button and label together", () => {
    const hold = createCallHold();
    const { result, sync, desk } = uiAfter(hold, LIVE_POLL, "live");
    expect(isRealRead(LIVE_POLL)).toBe(true);
    expect(result).toEqual({ status: "live", real: true, held: false });
    expect(hold.status()).toBe("live");
    expect(sync.showEndCall).toBe(true);
    expect(sync.showLiveLabel).toBe(true);
    expect(desk.badge).toEqual({ id: "live", label: "Live" });
  });

  it("once the bot is identified the badge reads Live · Marge", () => {
    const hold = createCallHold();
    const { desk } = uiAfter(hold, LIVE_POLL, "live", { confirmedBotId: MARGE_BOT_ID, avatarName: "Marge" });
    expect(desk.badge).toEqual({ id: "live", label: "Live · Marge" });
  });

  it("a muted live read shows the muted badge with the button", () => {
    const hold = createCallHold();
    const { result, sync, desk } = uiAfter(hold, LIVE_POLL, "muted");
    expect(result.status).toBe("muted");
    expect(sync).toEqual({ showEndCall: true, showLiveLabel: true });
    expect(desk.badge.id).toBe("muted");
  });

  it("a call-ended read goes to idle immediately: no held live, no lingering Live", () => {
    const hold = createCallHold();
    hold.ingest(LIVE_POLL, "live");
    expect(hold.status()).toBe("live");

    const { result, sync, desk } = uiAfter(hold, ENDED_POLL, "idle");
    expect(result.status).toBe("idle");
    expect(result.held).toBe(false);
    expect(hold.status()).toBe("idle");
    expect(hold.heldLive()).toBe(false);
    expect(sync.showEndCall).toBe(false);
    expect(sync.showLiveLabel).toBe(false);
    expect(desk.badge).toEqual({ id: "idle", label: "Idle" });
    expect(desk.badge.label).not.toMatch(/live/i);
  });

  it("Start back + Hang up gone ends the call even when the derived status still says live", () => {
    const hold = createCallHold();
    hold.ingest(LIVE_POLL, "live");
    const result = hold.ingest(ENDED_POLL, "live");
    expect(result.status).toBe("idle");
    expect(result.held).toBe(false);
    expect(hold.heldLive()).toBe(false);
  });

  it("the full idle -> live -> ended -> live again cycle keeps button and label in lockstep", () => {
    const hold = createCallHold();
    const steps: Array<{ poll: RawPoll; derived: HeldStatus; expected: GrokCallStatus }> = [
      { poll: ENDED_POLL, derived: "idle", expected: "idle" },
      { poll: LIVE_POLL, derived: "live", expected: "live" },
      { poll: LIVE_POLL, derived: "muted", expected: "muted" },
      { poll: ENDED_POLL, derived: "idle", expected: "idle" },
      { poll: LIVE_POLL, derived: "live", expected: "live" },
    ];
    for (const step of steps) {
      const { result, sync, desk } = uiAfter(hold, step.poll, step.derived);
      expect(result.status).toBe(step.expected);
      expect(sync.showEndCall).toBe(sync.showLiveLabel);
      expect(sync.showEndCall).toBe(step.expected !== "idle");
      expect(desk.badge.id === "live" || desk.badge.id === "muted").toBe(step.expected !== "idle");
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Hang-up that starts on the Grok Bot side
// ---------------------------------------------------------------------------

describe("fix38: hang-up that starts on the Grok Bot side", () => {
  function liveHold() {
    const hold = createCallHold();
    hold.ingest(LIVE_POLL, "live"); // talking to Marge
    expect(hold.status()).toBe("live");
    return hold;
  }

  it("Case A: real read with hangup:false, start:true -> idle, held:false", () => {
    const hold = liveHold();
    const result = hold.ingest({ ok: true, windows: 1, treeReady: true, hangup: false, start: true }, "idle");
    expect(result.status).toBe("idle");
    expect(result.held).toBe(false);
    expect(result.real).toBe(true);
    expect(hold.heldLive()).toBe(false);
    expect(deriveCallUiSync(result.status)).toEqual({ showEndCall: false, showLiveLabel: false });
  });

  it("Case A (variant): real read with Hang up gone and no Start and no modal is never held live", () => {
    const hold = liveHold();
    const result = hold.ingest({ ok: true, windows: 1, treeReady: true, hangup: false, start: false }, "idle");
    expect(result.status).toBe("idle");
    expect(result.held).toBe(false);
  });

  it("Case B: partial read with start:true, hangup:false, treeReady:false -> idle, held:false", () => {
    const hold = liveHold();
    const poll: RawPoll = { treeReady: false, hangup: false, start: true };
    expect(isRealRead(poll)).toBe(false);
    const result = hold.ingest(poll, "live");
    expect(result.status).toBe("idle");
    expect(result.held).toBe(false);
    expect(hold.heldLive()).toBe(false);
    expect(hold.status()).toBe("idle");
  });

  it("Case B (variant): the Start signal wins even with an error or no windows", () => {
    const withError = liveHold();
    expect(withError.ingest({ ok: false, error: "partial", hangup: false, start: true }, "live")).toMatchObject({
      status: "idle",
      held: false,
    });
    const noWindows = liveHold();
    expect(noWindows.ingest({ windows: 0, hangup: false, start: true }, "live")).toMatchObject({
      status: "idle",
      held: false,
    });
  });

  it("an open End and chat modal is NOT a Grok-side hang-up (call still live behind it)", () => {
    const hold = liveHold();
    const result = hold.ingest(
      { ok: true, windows: 1, treeReady: true, hangup: false, start: true, endChatModal: true },
      "live",
    );
    expect(result.status).toBe("live");
    expect(result.held).toBe(false);
  });

  it("a real read with hangup:false and the modal open respects the derived status", () => {
    const hold = liveHold();
    const result = hold.ingest(
      { ok: true, windows: 1, treeReady: true, hangup: false, start: false, endChatModal: true },
      "muted",
    );
    expect(result.status).toBe("muted");
    expect(result.held).toBe(false);
  });

  describe("Case C: unreadable polls are bounded by the hold ceiling", () => {
    it("holds live for maxHoldPolls unreadable polls, then drops to idle (default 4)", () => {
      const hold = liveHold();
      for (let i = 1; i <= DEFAULT_MAX_HOLD_POLLS; i += 1) {
        const held = hold.ingest(UNREADABLE_POLL, "idle");
        expect(held.status).toBe("live");
        expect(held.held).toBe(true);
        expect(held.real).toBe(false);
        expect(hold.heldLive()).toBe(true);
      }
      const dropped = hold.ingest(UNREADABLE_POLL, "idle");
      expect(dropped.status).toBe("idle");
      expect(dropped.held).toBe(false);
      expect(hold.heldLive()).toBe(false);
      expect(hold.status()).toBe("idle");
      expect(deriveCallUiSync(dropped.status)).toEqual({ showEndCall: false, showLiveLabel: false });
      expect(deskFor(dropped.status).badge).toEqual({ id: "idle", label: "Idle" });
    });

    it("never stays stuck live forever: many unreadable polls remain idle after the drop", () => {
      const hold = liveHold();
      for (let i = 0; i < 50; i += 1) hold.ingest(UNREADABLE_POLL, "idle");
      expect(hold.status()).toBe("idle");
      expect(hold.heldLive()).toBe(false);
    });

    it("the Grok Bot window disappearing (windows: 0) is bounded too", () => {
      const hold = liveHold();
      let last = hold.ingest({ ok: true, windows: 0, note: "no-window" }, "idle");
      expect(last.status).toBe("live");
      expect(last.held).toBe(true);
      for (let i = 0; i < DEFAULT_MAX_HOLD_POLLS; i += 1) {
        last = hold.ingest({ ok: true, windows: 0, note: "no-window" }, "idle");
      }
      expect(last.status).toBe("idle");
      expect(last.held).toBe(false);
    });

    it("honours a custom maxHoldPolls", () => {
      const hold = createCallHold({ maxHoldPolls: 2 });
      hold.ingest(LIVE_POLL, "live");
      expect(hold.ingest(UNREADABLE_POLL, "idle")).toMatchObject({ status: "live", held: true });
      expect(hold.ingest(UNREADABLE_POLL, "idle")).toMatchObject({ status: "live", held: true });
      expect(hold.ingest(UNREADABLE_POLL, "idle")).toMatchObject({ status: "idle", held: false });
    });

    it("drops to idle once maxHoldMs has passed since the first failed poll", () => {
      let t = 1_000;
      const hold = createCallHold({ now: () => t, maxHoldPolls: 100, maxHoldMs: 6000 });
      hold.ingest(LIVE_POLL, "live");

      t = 10_000; // first failed poll
      expect(hold.ingest(UNREADABLE_POLL, "idle")).toMatchObject({ status: "live", held: true });

      t = 16_000; // exactly at the ceiling: still held
      expect(hold.ingest(UNREADABLE_POLL, "idle")).toMatchObject({ status: "live", held: true });

      t = 16_001; // past the ceiling
      const dropped = hold.ingest(UNREADABLE_POLL, "idle");
      expect(dropped.status).toBe("idle");
      expect(dropped.held).toBe(false);
      expect(hold.heldLive()).toBe(false);
    });

    it("a real read in between resets the failure run", () => {
      const hold = liveHold();
      for (let i = 0; i < DEFAULT_MAX_HOLD_POLLS; i += 1) hold.ingest(UNREADABLE_POLL, "idle");
      expect(hold.heldLive()).toBe(true);
      expect(hold.ingest(LIVE_POLL, "live")).toMatchObject({ status: "live", held: false });
      // A fresh run of failures gets the full allowance again.
      for (let i = 0; i < DEFAULT_MAX_HOLD_POLLS; i += 1) {
        expect(hold.ingest(UNREADABLE_POLL, "idle")).toMatchObject({ status: "live", held: true });
      }
      expect(hold.ingest(UNREADABLE_POLL, "idle")).toMatchObject({ status: "idle", held: false });
    });

    it("unreadable polls while idle never invent a live call", () => {
      const hold = createCallHold();
      const result = hold.ingest(UNREADABLE_POLL, "live");
      expect(result.status).toBe("idle");
      expect(result.held).toBe(false);
    });
  });
});

describe("fix38: useSecretary.ts handles a Grok-side hang-up at once", () => {
  const sourcePath = fileURLToPath(new URL("../src/renderer/useSecretary.ts", import.meta.url));
  const source = readFileSync(sourcePath, "utf8");

  const startIdx = source.indexOf('prev !== "idle" && next === "idle"');
  const endMarker = '"call ended (grok-side)"';
  const endIdx = source.indexOf(endMarker, startIdx);
  const block = startIdx >= 0 && endIdx > startIdx ? source.slice(startIdx, endIdx + endMarker.length) : "";

  it("has a prev !== idle && next === idle branch that logs call ended (grok-side)", () => {
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);
    expect(block).toContain("call ended (grok-side)");
  });

  it("the branch is exempt while a wake/transfer job is in flight", () => {
    expect(source).toMatch(/prev !== "idle" && next === "idle" && !wakeBlocked\(\)/);
  });

  it("the branch immediately ends the live bot tracker", () => {
    expect(block).toMatch(/liveBotRef\.current\.ended\(\)/);
    expect(block).toMatch(/displayedLiveBotRef\.current\s*=\s*null/);
  });

  it("the branch clears the sticky hold so the avatar does not linger", () => {
    expect(block).toMatch(/stickyBotRef\.current\s*=\s*null/);
    expect(block).toMatch(/jobEndedAtRef\.current\s*=\s*0/);
    expect(block).toMatch(/lastJobTargetRef\.current\s*=\s*null/);
    expect(block).toMatch(/verifiedJobBotRef\.current\s*=\s*null/);
  });

  it("the branch resets the avatar to idle (Popp Bot)", () => {
    expect(block).toMatch(/setAvatar\(\{\s*type:\s*"status-idle"\s*\}\)/);
    expect(source).toMatch(/const POPP_BOT_ID = "popp-bot"/);
  });

  it("the branch refreshes the live-known state", () => {
    expect(block).toMatch(/syncLiveKnown\(\)/);
  });

  it("feeds Hang up, Start and the modal flag from the snapshot into the call hold", () => {
    expect(source).toMatch(/callHoldRef\.current\.ingest\(/);
    expect(source).toMatch(/hangup:\s*snap\.hangup/);
    expect(source).toMatch(/start:\s*snap\.start/);
    expect(source).toMatch(/endChatModal:\s*snap\.endChatModal/);
  });

  it("derives the button and the Live label from one shown status", () => {
    expect(source).toMatch(/const callUi = deriveCallUiSync\(shownStatus\)/);
    expect(source).toMatch(/status:\s*shownStatus/);
    expect(source).toMatch(/callUi,/);
  });
});

// ---------------------------------------------------------------------------
// 4. Failed or timed-out transfer
// ---------------------------------------------------------------------------

describe("fix38: failed or timed-out transfer", () => {
  it("while the transfer is in flight the badge never reads plain Idle", () => {
    const desk = deskFor("idle", { job: transferJob, phase: "transferring" });
    expect(desk.badge).toEqual({ id: "live", label: "Transferring · Marge" });
  });

  it("failed transfer with Grok Bot idle: job cleared -> no hang-up button, no Live, Idle badge", () => {
    const hold = createCallHold();
    hold.ingest(LIVE_POLL, "live"); // the old call
    // The old call goes down during the transfer and the new one never comes up.
    const idleRead = hold.ingest(ENDED_POLL, "idle");
    expect(idleRead.status).toBe("idle");

    const sync = deriveCallUiSync(idleRead.status);
    expect(sync.showEndCall).toBe(false);
    expect(sync.showLiveLabel).toBe(false);

    // Job cleared to null; the sticky avatar may still point at the failed target.
    const desk = deskFor(idleRead.status, {
      job: null,
      phase: "idle",
      confirmedBotId: MARGE_BOT_ID,
      avatarName: "Marge",
    });
    expect(desk.badge).toEqual({ id: "idle", label: "Idle" });
    expect(desk.badge.label).not.toMatch(/live|transferring/i);
  });

  it("failed transfer: a resync read from the host also clears an unreadable hold", () => {
    const hold = createCallHold();
    hold.ingest(LIVE_POLL, "live");
    // Runner snapshots were unreadable during the transfer...
    for (let i = 0; i < DEFAULT_MAX_HOLD_POLLS; i += 1) hold.ingest(UNREADABLE_POLL, "idle");
    expect(hold.heldLive()).toBe(true);
    // ...then the post-failure resync is a real idle read.
    const result = hold.ingest(ENDED_POLL, "idle");
    expect(result.status).toBe("idle");
    expect(result.held).toBe(false);
    expect(deriveCallUiSync(result.status)).toEqual({ showEndCall: false, showLiveLabel: false });
    expect(deskFor(result.status).badge).toEqual({ id: "idle", label: "Idle" });
  });

  it("a failed wake that leaves Grok Bot idle shows Idle (or Sleeping when dozing) once the job clears", () => {
    const wake: TransferJobView = { kind: "wake", targetBotId: "popp-bot", targetName: "Popp Bot", step: "queued" };
    expect(deskFor("idle", { job: wake, phase: "waking" }).badge).toEqual({ id: "live", label: "Calling · Popp Bot" });
    expect(deskFor("idle", { job: null, phase: "idle" }).badge).toEqual({ id: "idle", label: "Idle" });
    expect(deskFor("idle", { job: null, phase: "idle", dozing: true }).badge).toEqual({
      id: "sleeping",
      label: "Sleeping",
    });
  });

  it("timed-out transfer while Grok Bot IS live on the new bot: status live, button + label shown", () => {
    const hold = createCallHold();
    hold.ingest(LIVE_POLL, "live"); // old call
    hold.ingest(ENDED_POLL, "idle"); // old call down mid-transfer
    // The runner timed out, but Grok Bot actually came up on the new bot.
    const { result, sync, desk } = uiAfter(hold, LIVE_POLL, "live", {
      job: null,
      phase: "idle",
      confirmedBotId: MARGE_BOT_ID,
      avatarName: "Marge",
    });
    expect(result.status).toBe("live");
    expect(result.held).toBe(false);
    expect(sync.showEndCall).toBe(true);
    expect(sync.showLiveLabel).toBe(true);
    expect(desk.badge).toEqual({ id: "live", label: "Live · Marge" });
  });

  it("timed-out transfer with the new call live and muted reads Muted with the button", () => {
    const hold = createCallHold();
    const { result, sync, desk } = uiAfter(hold, LIVE_POLL, "muted", {
      confirmedBotId: MARGE_BOT_ID,
      avatarName: "Marge",
    });
    expect(result.status).toBe("muted");
    expect(sync).toEqual({ showEndCall: true, showLiveLabel: true });
    expect(desk.badge).toEqual({ id: "muted", label: "Muted · Marge" });
  });

  it("the badge always matches the real Grok Bot state after the job clears", () => {
    const cases: Array<{ poll: RawPoll; derived: HeldStatus; live: boolean }> = [
      { poll: ENDED_POLL, derived: "idle", live: false },
      { poll: LIVE_POLL, derived: "live", live: true },
    ];
    for (const c of cases) {
      const hold = createCallHold();
      const { result, sync, desk } = uiAfter(hold, c.poll, c.derived, { job: null, phase: "idle" });
      expect(sync.showEndCall).toBe(c.live);
      expect(sync.showLiveLabel).toBe(c.live);
      expect(result.status !== "idle").toBe(c.live);
      expect(desk.badge.id === "live").toBe(c.live);
    }
  });

  it("useSecretary.ts resyncs from a real read after a failed job and clears the job at once", () => {
    const sourcePath = fileURLToPath(new URL("../src/renderer/useSecretary.ts", import.meta.url));
    const source = readFileSync(sourcePath, "utf8");
    expect(source).toMatch(/if \(jobSeqRef\.current === id\) setJob\(null\);/);
    expect(source).toMatch(/if \(!outcome\.ok && jobSeqRef\.current === id && !jobRef\.current\) \{\s*void refresh\(\)/);
  });
});
