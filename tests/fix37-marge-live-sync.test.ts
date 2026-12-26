import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardPort, StepTimeoutError } from "../src/secretary/transfer-guard";
import { createTransferRunner, type UiaPort } from "../src/secretary/transfer";
import {
  initialAvatarBinding,
  liveBotFromLabels,
  nextAvatarBinding,
} from "../src/secretary/avatar";
import { canSwitchAvatarMidCall } from "../src/renderer/useSecretary";
import { deriveDeskView } from "../src/secretary/presence";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

type Step = Record<string, unknown> | Error;

/** A UI snapshot with the tree ready. Anything not overridden is "nothing showing". */
function ui(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    treeReady: true,
    seq: 1,
    hangup: false,
    start: false,
    returnToCall: false,
    endChatModal: false,
    mute: "unknown",
    titles: [],
    labels: [],
    ...over,
  };
}

/**
 * Transfer-runner port with a scripted snapshot sequence and a virtual clock
 * (sleep advances the clock instantly, so no real or fake timers are needed).
 * An Error entry is thrown. Once the script runs out the LAST entry repeats.
 */
function scriptedPort(script: Step[]) {
  let clock = 0;
  let index = 0;
  const sleeps: number[] = [];
  const logs: string[] = [];
  const snapshot = vi.fn(async () => {
    const step = script[Math.min(index, script.length - 1)];
    index += 1;
    if (step instanceof Error) throw step;
    return step;
  });
  const clickHangup = vi.fn(async () => ({ ok: true }));
  const openDeepLink = vi.fn(async () => ({ ok: true }));
  const clickStartVoiceChat = vi.fn(async () => ({ ok: true }));
  const port = {
    snapshot,
    clickHangup,
    openDeepLink,
    clickSidebarBot: vi.fn(async () => ({ ok: true })),
    clickEndAndChat: vi.fn(async () => ({ ok: true })),
    clickStartVoiceChat,
    clickMuteToggle: vi.fn(async () => ({ ok: true })),
    boostVolume: vi.fn(async () => ({ ok: true, before: 1, after: 1 })),
    sleep: async (ms: number) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    log: (line: string) => {
      logs.push(line);
    },
  } as unknown as UiaPort;
  return { port, snapshot, clickHangup, openDeepLink, clickStartVoiceChat, sleeps, logs };
}

const MARGE = { botId: "marge", name: "Marge", chatUrl: "grokbot://marge" };
const snapTimeout = () => new StepTimeoutError("snapshot", 5000);

/* ------------------------------------------------------------------ */
/* 1. Marge sequence: verify-stage snapshot timeouts                    */
/* ------------------------------------------------------------------ */
describe("fix37: transfer to Marge survives verify-stage snapshot timeouts", () => {
  it("hangup + summon succeed, verify snapshot times out twice, backs off, then sees Hang up -> ok", async () => {
    const h = scriptedPort([
      ui({ seq: 1 }), // after Hang up: old call gone
      ui({ seq: 2, start: true }), // after deep link: Start available
      snapTimeout(), // verify read 1: timeout
      snapTimeout(), // verify read 2: timeout
      ui({ seq: 3, hangup: true, titles: ["Marge"] }), // verify read 3: live
    ]);
    const runner = createTransferRunner(h.port);

    const out = await runner.startCall(MARGE, "homer");

    expect(out.ok).toBe(true);
    expect(out).toMatchObject({ ok: true, botId: "marge" });
    expect(h.clickHangup).toHaveBeenCalledTimes(1);
    expect(h.openDeepLink).toHaveBeenCalledWith("grokbot://marge");
    expect(h.clickStartVoiceChat).toHaveBeenCalledTimes(1);
    expect(h.snapshot).toHaveBeenCalledTimes(5);
    // Backed off between the timeouts (defaults 500, 1000), not hammering the host.
    expect(h.sleeps.filter((ms) => ms >= 500)).toEqual([500, 1000]);
    const log = h.logs.join("\n");
    expect(log).toMatch(/verify snapshot timeout retry 1\/4/);
    expect(log).toMatch(/verify snapshot timeout retry 2\/4/);
    expect(log).toContain("transfer verified marge");
  });

  it("fails cleanly (ok:false, no hang, no throw) when verify snapshots never recover", async () => {
    const h = scriptedPort([
      ui({ seq: 1 }),
      ui({ seq: 2, start: true }),
      snapTimeout(), // repeats forever
    ]);
    const runner = createTransferRunner(h.port);

    const out = await runner.startCall(MARGE, "homer");

    expect(out.ok).toBe(false);
    expect(out).toMatchObject({ ok: false, botId: "marge", reason: "no-hangup", stage: "verifying" });
    // 4 retries (default), backoff 500, 1000, 1500, then the last entry is reused.
    expect(h.sleeps.filter((ms) => ms >= 500)).toEqual([500, 1000, 1500, 1500]);
    // 2 setup reads + 1 first verify read + 4 retries = 7 reads; the last timeout is final.
    expect(h.snapshot.mock.calls.length).toBeLessThanOrEqual(10);
    expect(h.logs.join("\n")).toMatch(/verify snapshot timeout retry 4\/4/);
  });
});

/* ------------------------------------------------------------------ */
/* 2. guardPort: 3 snapshot retries with 400 / 800 / 1500 backoff       */
/* ------------------------------------------------------------------ */
describe("fix37: guardPort snapshot retries with backoff", () => {
  const READ_MS = 1000;
  const ACTION_MS = 2000;
  const never = () => new Promise<never>(() => {});
  const STATE = { startName: "Start voice chat", hangupName: "", buttons: ["Marge"] };

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function guardedWithSleepSpy(snapshot: () => Promise<unknown>) {
    const sleep = vi.fn((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const lines: string[] = [];
    const inner = {
      snapshot,
      clickHangup: async () => ({ ok: true }),
      openDeepLink: async () => ({ ok: true }),
      clickSidebarBot: async () => ({ ok: true }),
      clickEndAndChat: async () => ({ ok: true }),
      clickStartVoiceChat: async () => ({ ok: true }),
      clickMuteToggle: async () => ({ ok: true }),
      boostVolume: async () => ({ ok: true }),
      sleep,
      now: () => Date.now(),
      log: () => {},
    } as unknown as UiaPort;
    const port = guardPort(inner, (l) => lines.push(l), { readTimeoutMs: READ_MS, actionTimeoutMs: ACTION_MS });
    return { port, sleep, lines };
  }

  it("succeeds when a retry returns before the attempts are exhausted (backoff 400, 800)", async () => {
    const snap = vi
      .fn()
      .mockImplementationOnce(never)
      .mockImplementationOnce(never)
      .mockImplementationOnce(async () => STATE);
    const { port, sleep, lines } = guardedWithSleepSpy(snap);

    const p = port.snapshot();
    await vi.advanceTimersByTimeAsync(READ_MS + 400 + READ_MS + 800 + 1);
    await expect(p).resolves.toBe(STATE);

    expect(snap).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenNthCalledWith(1, 400);
    expect(sleep).toHaveBeenNthCalledWith(2, 800);
    const log = lines.join("\n");
    expect(log).toContain("retry 1/3");
    expect(log).toContain("retry 2/3");
  });

  it("uses all three backoffs (400, 800, 1500) and succeeds on the final retry", async () => {
    const snap = vi
      .fn()
      .mockImplementationOnce(never)
      .mockImplementationOnce(never)
      .mockImplementationOnce(never)
      .mockImplementationOnce(async () => STATE);
    const { port, sleep } = guardedWithSleepSpy(snap);

    const p = port.snapshot();
    await vi.advanceTimersByTimeAsync(READ_MS * 3 + 400 + 800 + 1500 + 1);
    await expect(p).resolves.toBe(STATE);

    expect(snap).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([400, 800, 1500]);
  });

  it("gives up with StepTimeoutError after 1 + 3 attempts", async () => {
    const snap = vi.fn(never);
    const { port, sleep } = guardedWithSleepSpy(snap);

    const assertion = expect(port.snapshot()).rejects.toBeInstanceOf(StepTimeoutError);
    await vi.advanceTimersByTimeAsync(READ_MS * 4 + 400 + 800 + 1500 + 10);
    await assertion;

    expect(snap).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([400, 800, 1500]);
  });
});

/* ------------------------------------------------------------------ */
/* 3. liveBotFromLabels                                                */
/* ------------------------------------------------------------------ */
describe("fix37: liveBotFromLabels reads Marge from Grok Bot's UI", () => {
  it("identifies Marge from a sidebar row with a call timer among several bots", () => {
    expect(liveBotFromLabels([], ["Claude", "Marge 0:14", "Homer"])).toBe("marge");
  });

  it("identifies Marge from a sidebar row marked Live", () => {
    expect(liveBotFromLabels([], ["Claude", "Marge · Live", "Homer"])).toBe("marge");
  });

  it("identifies Marge from a single-bot chat header", () => {
    expect(liveBotFromLabels(["Grok Bot"], ["Marge"])).toBe("marge");
  });

  it("returns null when several unmarked sidebar names appear with no live/selected marker", () => {
    expect(liveBotFromLabels(["Grok Bot"], ["Claude", "Marge", "Homer"])).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* 4. No stale live bot, neutral "Live", UI-driven switch               */
/* ------------------------------------------------------------------ */
function view(over: Partial<Parameters<typeof deriveDeskView>[0]> = {}) {
  return deriveDeskView({
    status: "live",
    job: null,
    confirmedBotId: "popp-bot",
    dozing: false,
    grokTalking: false,
    micTalking: false,
    reaction: null,
    ...over,
  });
}

describe("fix37: neutral Live badge while the live bot is unknown", () => {
  it("shows neutral Live (never 'Live · Claude') even if a stale Claude binding is passed", () => {
    const v = view({ confirmedBotId: "claude", avatarName: "Claude", liveBotUnknown: true });
    expect(v.badge).toEqual({ id: "live", label: "Live" });
    expect(v.badge.label).not.toContain("Claude");
    expect(v.avatarBotId).toBe("popp-bot");
  });

  it("shows neutral Live with the default popp-bot binding", () => {
    const v = view({ confirmedBotId: "popp-bot", liveBotUnknown: true });
    expect(v.badge).toEqual({ id: "live", label: "Live" });
    expect(v.avatarBotId).toBe("popp-bot");
  });

  it("shows neutral Muted (no stale bot name) when muted and the bot is unknown", () => {
    const v = view({ status: "muted", confirmedBotId: "claude", avatarName: "Claude", liveBotUnknown: true });
    expect(v.badge).toEqual({ id: "muted", label: "Muted" });
  });

  it("switches immediately to Marge once she is observed from Grok Bot's UI", () => {
    // Before: call is live, bot unknown -> neutral.
    let binding = initialAvatarBinding();
    const before = view({ confirmedBotId: binding.confirmedBotId, liveBotUnknown: true });
    expect(before.badge).toEqual({ id: "live", label: "Live" });
    expect(before.avatarBotId).toBe("popp-bot");

    // UI shows Marge live.
    binding = nextAvatarBinding(binding, { type: "live-observed", botId: "marge" });
    expect(binding.confirmedBotId).toBe("marge");

    const after = view({
      confirmedBotId: binding.confirmedBotId,
      avatarName: "Marge",
      liveBotUnknown: false,
    });
    expect(after.avatarBotId).toBe("marge");
    expect(after.badge).toEqual({ id: "live", label: "Live · Marge" });
  });

  it("canSwitchAvatarMidCall allows only UI-observed switches", () => {
    expect(canSwitchAvatarMidCall({ status: "live", endChatModal: false, currentBotId: "claude", reason: "ui-observed" })).toBe(true);
    expect(canSwitchAvatarMidCall({ status: "live", endChatModal: false, currentBotId: "claude", reason: "speech-mention" })).toBe(false);
    expect(canSwitchAvatarMidCall({ status: "live", endChatModal: false, currentBotId: "claude", reason: "wake" })).toBe(false);
  });
});
