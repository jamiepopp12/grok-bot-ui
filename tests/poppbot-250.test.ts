/**
 * Popp Bot UI 2.5.0 regression suite.
 *
 * Name mapping (spec name -> export that exists in the provided sources):
 *   createTransferController -> createTransferRunner   (src/secretary/transfer.ts)
 *   parseTransfer            -> parseTransferTail      (src/secretary/intent.ts)
 *   volumePlan/clampCallVolume -> shouldBoostVolume/callSessionLevel (src/secretary/call-volume.ts)
 *
 * Tests written strictly from the spec that the provided sources do NOT satisfy yet
 * (expected to fail until fixed, they are the regression guards):
 *   - deriveCallStatus with treeReady:false but hangup:true currently returns "live".
 *   - End-and-chat modal whose first click is ignored: the runner only clicks once per
 *     modal appearance, so it ends in "modal-stuck" instead of retrying.
 */
import { describe, expect, it } from "vitest";

import {
  deriveCallStatus,
  type GrokMuteState,
  type GrokUiState,
} from "../src/secretary/call-signals";
import { createUtteranceDebouncer, type UtteranceCommit } from "../src/secretary/utterance";
import { classifyIntent, parseTransferTail } from "../src/secretary/intent";
import { createTransferRunner, type PortResult, type UiaPort } from "../src/secretary/transfer";
import { muteTogglePlan } from "../src/secretary/mute";
import { deriveDeskView } from "../src/secretary/presence";
import { initialAvatarBinding, nextAvatarBinding, transferredAvatar } from "../src/secretary/avatar";
import {
  DEFAULT_NOTICE_TTL_MS,
  createNotice,
  pruneNotices,
} from "../src/secretary/notices";
import {
  CALL_VOLUME_MAX,
  callSessionLevel,
  formatVolumeResult,
  shouldBoostVolume,
} from "../src/secretary/call-volume";
import { parseSettings } from "../src/core/settings";

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function uiState(over: Partial<GrokUiState> = {}): GrokUiState {
  return {
    hangup: false,
    mute: "unknown",
    start: false,
    returnToCall: false,
    endChatModal: false,
    treeReady: true,
    seq: 0,
    ...over,
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

interface Hooks {
  hangup?: (s: GrokUiState, n: number) => PortResult | void;
  open?: (s: GrokUiState, n: number) => PortResult | void;
  endAndChat?: (s: GrokUiState, n: number) => PortResult | void;
  start?: (s: GrokUiState, n: number) => PortResult | void;
  mute?: (s: GrokUiState, n: number) => PortResult | void;
}

/** Fake UIA port with a virtual clock. sleep() only advances the clock. */
function createFakePort(initial: Partial<GrokUiState>, hooks: Hooks = {}) {
  const state = uiState(initial);
  const events: string[] = [];
  const counts: Record<string, number> = {};
  let clock = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  let boosted = 0;

  async function op(name: string, fn: () => PortResult | void): Promise<PortResult> {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    events.push(name);
    counts[name] = (counts[name] ?? 0) + 1;
    await Promise.resolve();
    try {
      return fn() ?? { ok: true };
    } finally {
      inFlight -= 1;
    }
  }

  const port: UiaPort = {
    async snapshot() {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push("snapshot");
      await Promise.resolve();
      inFlight -= 1;
      state.seq += 1;
      return { ...state };
    },
    clickHangup: () =>
      op("clickHangup", () => {
        if (hooks.hangup) return hooks.hangup(state, counts.clickHangup);
        state.hangup = false;
        state.mute = "unknown";
      }),
    openDeepLink: () =>
      op("openDeepLink", () => (hooks.open ? hooks.open(state, counts.openDeepLink) : undefined)),
    clickSidebarBot: () =>
      op("clickSidebarBot", () => (hooks.open ? hooks.open(state, counts.clickSidebarBot) : undefined)),
    clickEndAndChat: () =>
      op("clickEndAndChat", () => {
        if (hooks.endAndChat) return hooks.endAndChat(state, counts.clickEndAndChat);
        state.endChatModal = false;
        state.start = true;
      }),
    clickStartVoiceChat: () =>
      op("clickStartVoiceChat", () => {
        if (hooks.start) return hooks.start(state, counts.clickStartVoiceChat);
        state.start = false;
        state.hangup = true;
        state.mute = "off";
      }),
    clickMuteToggle: () =>
      op("clickMuteToggle", () => {
        if (hooks.mute) return hooks.mute(state, counts.clickMuteToggle);
        state.mute = state.mute === "on" ? "off" : "on";
      }),
    async boostVolume() {
      boosted += 1;
      events.push("boostVolume");
      return { ok: true, before: 0.4, after: 1 };
    },
    async sleep(ms: number) {
      clock += ms;
    },
    now: () => clock,
  };

  return {
    port,
    state,
    events,
    counts,
    get maxInFlight() {
      return maxInFlight;
    },
    get boosted() {
      return boosted;
    },
  };
}

/* ------------------------------------------------------------------ */
/* 1. deriveCallStatus                                                 */
/* ------------------------------------------------------------------ */

describe("deriveCallStatus", () => {
  it("treeReady:false is idle even when other flags are set", () => {
    const status = deriveCallStatus(
      uiState({ treeReady: false, hangup: true, mute: "on", start: true, returnToCall: true, endChatModal: true }),
    );
    expect(status).toBe("idle");
    expect(deriveCallStatus(uiState({ treeReady: false, hangup: true, mute: "off" }))).toBe("idle");
  });

  it("returnToCall alone, without hangup, is idle", () => {
    expect(deriveCallStatus(uiState({ returnToCall: true, hangup: false }))).toBe("idle");
  });

  it("hangup:false is always idle (never assume live)", () => {
    const mutes: GrokMuteState[] = ["on", "off", "unknown"];
    for (const mute of mutes) {
      for (const returnToCall of [true, false]) {
        for (const start of [true, false]) {
          expect(deriveCallStatus(uiState({ hangup: false, mute, returnToCall, start }))).toBe("idle");
        }
      }
    }
  });

  it("hangup:true with mute on is muted", () => {
    expect(deriveCallStatus(uiState({ hangup: true, mute: "on" }))).toBe("muted");
  });

  it("hangup:true with mute off or unknown is live", () => {
    expect(deriveCallStatus(uiState({ hangup: true, mute: "off" }))).toBe("live");
    expect(deriveCallStatus(uiState({ hangup: true, mute: "unknown" }))).toBe("live");
  });
});

/* ------------------------------------------------------------------ */
/* 2. utterance debouncer + transfer parsing + intent                  */
/* ------------------------------------------------------------------ */

describe("createUtteranceDebouncer", () => {
  const roster = [
    { id: "comic-book-guy", name: "Comic Book Guy" },
    { id: "homer", name: "Homer" },
  ];

  function setup() {
    const commits: UtteranceCommit[] = [];
    const unresolved: { message: string; id: string }[] = [];
    const deb = createUtteranceDebouncer({
      roster,
      silenceMs: 1200,
      onCommit: (c) => commits.push(c),
      onUnresolved: (message, id) => unresolved.push({ message, id }),
    });
    return { deb, commits, unresolved };
  }

  it("holds a partial lead with no bot and waits for final or silence", () => {
    const { deb, commits, unresolved } = setup();
    expect(deb.onPartial("u1", "Let's transfer me into", 0)).toBe("hold");
    expect(deb.tick(1300)).toEqual([]);
    expect(deb.tick(5000)).toEqual([]);
    expect(commits).toHaveLength(0);
    // Silence alone never reports a miss.
    expect(unresolved).toHaveLength(0);
  });

  it("a held partial that grows into a full bot name commits after silenceMs, once per utteranceId", () => {
    const { deb, commits, unresolved } = setup();
    expect(deb.onPartial("u1", "Let's transfer me into", 0)).toBe("hold");
    expect(deb.onPartial("u1", "Let's transfer me into Comic Book Guy", 300)).toBe("hold");
    expect(deb.tick(300 + 1199)).toEqual([]);
    expect(commits).toHaveLength(0);
    expect(deb.tick(300 + 1200)).toEqual(["u1"]);
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({ utteranceId: "u1", botId: "comic-book-guy", botName: "Comic Book Guy" });
    // No second fire from later ticks, partials, or the final.
    expect(deb.tick(10_000)).toEqual([]);
    expect(deb.onPartial("u1", "Let's transfer me into Comic Book Guy", 10_100)).toBe("duplicate");
    expect(deb.onFinal("u1", "Let's transfer me into Comic Book Guy", 10_200)).toBe("duplicate");
    expect(commits).toHaveLength(1);
    expect(unresolved).toHaveLength(0);
  });

  it("a final transcript with a resolved bot commits immediately, once", () => {
    const { deb, commits } = setup();
    expect(deb.onFinal("u2", "transfer me to Homer", 0)).toBe("fired");
    expect(deb.onFinal("u2", "transfer me to Homer", 10)).toBe("duplicate");
    expect(deb.tick(5000)).toEqual([]);
    expect(commits).toHaveLength(1);
    expect(commits[0].botId).toBe("homer");
  });

  it("a half-spoken name does not resolve", () => {
    const { deb, commits } = setup();
    expect(deb.onPartial("u3", "transfer me to Hom", 0)).toBe("hold");
    expect(deb.tick(5000)).toEqual([]);
    expect(commits).toHaveLength(0);
  });

  it("'Message Comic Book Guy and tell him...' never triggers a transfer", () => {
    const { deb, commits, unresolved } = setup();
    const line = "Message Comic Book Guy and tell him to transfer me to Homer";
    expect(deb.onPartial("m1", line, 0)).toBe("none");
    expect(deb.tick(5000)).toEqual([]);
    expect(deb.onFinal("m1", line, 5100)).toBe("none");
    expect(commits).toHaveLength(0);
    expect(unresolved).toHaveLength(0);
  });

  it("final transcript with a transfer lead and an unknown bot fires onUnresolved once", () => {
    const { deb, commits, unresolved } = setup();
    expect(deb.onPartial("u4", "transfer me to Zzyzx", 0)).toBe("hold");
    expect(deb.onFinal("u4", "transfer me to Zzyzx", 100)).toBe("fired");
    expect(deb.onFinal("u4", "transfer me to Zzyzx", 200)).toBe("duplicate");
    expect(deb.tick(10_000)).toEqual([]);
    expect(commits).toHaveLength(0);
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]).toEqual({ message: "I couldn't find that bot", id: "u4" });
  });
});

describe("parseTransferTail + classifyIntent message guard", () => {
  const messageLines = [
    "Message Comic Book Guy and tell him the build is done",
    "Please message Comic Book Guy and tell him hello",
    "Tell Comic Book Guy to call me",
    "Text Comic Book Guy I'm late",
  ];

  it("returns null for message commands and for lines without a lead", () => {
    for (const line of messageLines) expect(parseTransferTail(line)).toBeNull();
    expect(parseTransferTail("what's the weather")).toBeNull();
  });

  it("returns an empty tail when the lead was heard but no name follows yet", () => {
    expect(parseTransferTail("Let's transfer me into")).toBe("");
  });

  it("never classifies a message command as a transfer, even if the model says transfer", async () => {
    let modelCalls = 0;
    const complete = async (): Promise<string> => {
      modelCalls += 1;
      return '{"intent":"transfer","bot":"Comic Book Guy"}';
    };
    for (const line of messageLines) {
      const intent = await classifyIntent(line, complete);
      expect(intent).toEqual({ type: "none" });
    }
    expect(modelCalls).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* 3. transfer runner (createTransferController in the spec)           */
/* ------------------------------------------------------------------ */

describe("createTransferRunner", () => {
  const target = { botId: "homer", name: "Homer", chatUrl: "https://example.invalid/homer" };

  it("End and chat modal: clicks End and chat, verifies Hang up, boosts volume", async () => {
    const fake = createFakePort(
      { hangup: true, mute: "off" },
      {
        open: (s) => {
          s.endChatModal = true;
        },
      },
    );
    const runner = createTransferRunner(fake.port, { pollMs: 10 });
    const outcome = await runner.startCall(target, "comic-book-guy");
    await flush();

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.botId).toBe("homer");
      expect(outcome.state?.hangup).toBe(true);
    }
    const clicks = fake.events.filter((e) => e.startsWith("click") || e === "openDeepLink");
    expect(clicks).toEqual(["clickHangup", "openDeepLink", "clickEndAndChat", "clickStartVoiceChat"]);
    expect(fake.counts.clickEndAndChat).toBe(1);
    expect(fake.boosted).toBe(1);
  });

  it("modal first click ignored: retries and succeeds", async () => {
    const fake = createFakePort(
      { hangup: true, mute: "off" },
      {
        open: (s) => {
          s.endChatModal = true;
        },
        endAndChat: (s, n) => {
          if (n < 2) return { ok: true }; // first click swallowed by the UI, modal stays
          s.endChatModal = false;
          s.start = true;
        },
      },
    );
    const runner = createTransferRunner(fake.port, { pollMs: 10, modalTimeoutMs: 5000 });
    const outcome = await runner.startCall(target, "comic-book-guy");
    await flush();

    expect(outcome.ok).toBe(true);
    expect(fake.counts.clickEndAndChat).toBeGreaterThanOrEqual(2);
    expect(fake.counts.clickStartVoiceChat).toBe(1);
    expect(fake.state.hangup).toBe(true);
  });

  it("serialized queue: transfer and mute never overlap and run in order", async () => {
    const fake = createFakePort({ hangup: false, start: true });
    const runner = createTransferRunner(fake.port, { pollMs: 10 });

    const transfer = runner.startCall(target, null);
    const mute = runner.setMute("on");
    const [t, m] = await Promise.all([transfer, mute]);
    await flush();

    expect(t.ok).toBe(true);
    expect(m.ok).toBe(true);
    expect(fake.maxInFlight).toBe(1);
    const startAt = fake.events.indexOf("clickStartVoiceChat");
    const muteAt = fake.events.indexOf("clickMuteToggle");
    expect(startAt).toBeGreaterThanOrEqual(0);
    expect(muteAt).toBeGreaterThan(startAt);
  });

  it("a newer startCall supersedes the older one without clicking for it", async () => {
    const fake = createFakePort({ hangup: false, start: true });
    const runner = createTransferRunner(fake.port, { pollMs: 10 });

    const first = runner.startCall({ botId: "comic-book-guy", name: "Comic Book Guy" }, null);
    const second = runner.startCall(target, null);
    const [a, b] = await Promise.all([first, second]);

    expect(a).toMatchObject({ ok: false, reason: "superseded" });
    expect(b.ok).toBe(true);
    expect(fake.maxInFlight).toBe(1);
    expect(fake.counts.clickStartVoiceChat).toBe(1);
  });

  it("hangup() cancels a transfer in flight", async () => {
    const fake = createFakePort({ hangup: false, start: true });
    const runner = createTransferRunner(fake.port, { pollMs: 10 });

    const transfer = runner.startCall(target, null);
    const hang = runner.hangup();
    const [t, h] = await Promise.all([transfer, hang]);

    expect(t).toMatchObject({ ok: false, reason: "cancelled" });
    expect(h.ok).toBe(true);
    expect(fake.maxInFlight).toBe(1);
    expect(fake.counts.clickStartVoiceChat ?? 0).toBe(0);
  });

  it("setMute never toggles when already in the wanted state", async () => {
    const mutedUi = createFakePort({ hangup: true, mute: "on" });
    const r1 = createTransferRunner(mutedUi.port, { pollMs: 10 });
    await expect(r1.setMute("on")).resolves.toMatchObject({ ok: true, toggled: false, mute: "on" });
    expect(mutedUi.counts.clickMuteToggle ?? 0).toBe(0);

    const openUi = createFakePort({ hangup: true, mute: "off" });
    const r2 = createTransferRunner(openUi.port, { pollMs: 10 });
    await expect(r2.setMute("off")).resolves.toMatchObject({ ok: true, toggled: false, mute: "off" });
    expect(openUi.counts.clickMuteToggle ?? 0).toBe(0);
  });

  it("setMute toggles exactly once to reach the wanted state and verifies it", async () => {
    const fake = createFakePort({ hangup: true, mute: "off" });
    const runner = createTransferRunner(fake.port, { pollMs: 10 });
    const result = await runner.setMute("on");
    expect(result).toMatchObject({ ok: true, toggled: true, mute: "on" });
    expect(fake.counts.clickMuteToggle).toBe(1);
  });

  it("muteTogglePlan only asks for a toggle when the state differs", () => {
    expect(muteTogglePlan("on", "on")).toEqual({ needsToggle: false, reason: "already-on" });
    expect(muteTogglePlan("off", "off")).toEqual({ needsToggle: false, reason: "already-off" });
    expect(muteTogglePlan("off", "on")).toEqual({ needsToggle: true, reason: "toggle-to-on" });
    expect(muteTogglePlan("on", "off")).toEqual({ needsToggle: true, reason: "toggle-to-off" });
  });
});

/* ------------------------------------------------------------------ */
/* 4. desk view + avatar                                               */
/* ------------------------------------------------------------------ */

describe("deriveDeskView + avatar binding", () => {
  const base = {
    job: null,
    dozing: false,
    grokTalking: false,
    micTalking: false,
    reaction: null,
  } as const;

  it("shows the confirmed bot avatar while live or muted, and Popp Bot again when idle", () => {
    let binding = initialAvatarBinding();
    expect(binding.confirmedBotId).toBe("popp-bot");

    binding = nextAvatarBinding(binding, { type: "job-verified", botId: "homer" });
    expect(deriveDeskView({ ...base, status: "live", confirmedBotId: binding.confirmedBotId }).avatarBotId).toBe("homer");
    expect(deriveDeskView({ ...base, status: "muted", confirmedBotId: binding.confirmedBotId }).avatarBotId).toBe("homer");

    binding = nextAvatarBinding(binding, { type: "status-idle" });
    expect(binding.confirmedBotId).toBe("popp-bot");
    expect(deriveDeskView({ ...base, status: "idle", confirmedBotId: binding.confirmedBotId }).avatarBotId).toBe("popp-bot");
  });

  it("falls back to popp-bot when no bot is confirmed", () => {
    expect(deriveDeskView({ ...base, status: "idle", confirmedBotId: "" }).avatarBotId).toBe("popp-bot");
  });

  it("sleep/idle caption is 'Sleeping' with no baked zzz", () => {
    const view = deriveDeskView({ ...base, status: "idle", dozing: true, confirmedBotId: "popp-bot" });
    expect(view.badge).toEqual({ id: "sleeping", label: "Sleeping" });
    expect(view.caption).toBeNull();
    expect(JSON.stringify(view).toLowerCase()).not.toContain("zzz");
    expect(view.badge.label).not.toMatch(/z/i);

    const awake = deriveDeskView({ ...base, status: "idle", dozing: false, confirmedBotId: "popp-bot" });
    expect(awake.badge).toEqual({ id: "idle", label: "Idle" });
  });

  it("transferredAvatar uses the roster portrait, or the fallback when missing", () => {
    const portraits = { homer: "/img/homer.png" };
    expect(transferredAvatar("homer", portraits, "/img/popp.png")).toEqual({ src: "/img/homer.png", source: "roster" });
    expect(transferredAvatar("nobody", portraits, "/img/popp.png")).toEqual({ src: "/img/popp.png", source: "fallback" });
  });
});

/* ------------------------------------------------------------------ */
/* 5. notices                                                          */
/* ------------------------------------------------------------------ */

describe("notices", () => {
  it("transient error notices auto-clear after the default TTL", () => {
    const notice = createNotice("Transfer failed", "error", 1000);
    expect(notice.expiresAt).toBe(1000 + DEFAULT_NOTICE_TTL_MS);
    expect(pruneNotices([notice], 1000)).toHaveLength(1);
    expect(pruneNotices([notice], 1000 + DEFAULT_NOTICE_TTL_MS - 1)).toHaveLength(1);
    expect(pruneNotices([notice], 1000 + DEFAULT_NOTICE_TTL_MS)).toHaveLength(0);
  });

  it("respects a custom TTL and prunes only the expired notices", () => {
    const short = createNotice("short", "error", 0, 1000);
    const long = createNotice("long", "info", 0, 10_000);
    expect(pruneNotices([short, long], 999).map((n) => n.text)).toEqual(["short", "long"]);
    expect(pruneNotices([short, long], 1000).map((n) => n.text)).toEqual(["long"]);
    expect(pruneNotices([short, long], 10_000)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* 6. call volume                                                      */
/* ------------------------------------------------------------------ */

describe("call volume", () => {
  it("never exceeds 1.0 (unity)", () => {
    expect(CALL_VOLUME_MAX).toBe(1);
    expect(callSessionLevel(1.5)).toBe(1);
    expect(callSessionLevel(100)).toBe(1);
    expect(callSessionLevel(Number.POSITIVE_INFINITY)).toBe(1);
    expect(callSessionLevel(0.5)).toBe(0.5);
    expect(callSessionLevel(-0.2)).toBe(0);
    expect(callSessionLevel(Number.NaN)).toBe(1);
  });

  it("raises a lower volume to 1.0 and does nothing at or near unity", () => {
    expect(shouldBoostVolume(0.4)).toBe(true);
    expect(callSessionLevel(Math.max(0.4, CALL_VOLUME_MAX))).toBe(1);
    expect(shouldBoostVolume(0.4, 3)).toBe(true); // target is clamped to 1, still above 0.4
    expect(shouldBoostVolume(1)).toBe(false);
    expect(shouldBoostVolume(0.995)).toBe(false);
    expect(shouldBoostVolume(1.4)).toBe(false);
    expect(shouldBoostVolume(Number.NaN)).toBe(false);
  });

  it("formats results clamped to 0..100%", () => {
    expect(formatVolumeResult(0.42, 1)).toBe("call volume 42% -> 100%");
    expect(formatVolumeResult(0.42, 1.7)).toBe("call volume 42% -> 100%");
  });
});

/* ------------------------------------------------------------------ */
/* 7. settings migration                                               */
/* ------------------------------------------------------------------ */

describe("settings migration from 2.4.x", () => {
  const settings24x = {
    onboardingComplete: true,
    model: "custom-model-24",
    wakeSensitivity: "normal",
    alwaysOnTop: true,
    silenceSeconds: 45,
    listenSeconds: 90,
    dozeAfterSec: 120,
    callVolume: 0.6,
    botChatUrls: { homer: "https://example.invalid/homer" },
    poppVoice: "voice-a",
  };

  it("preserves existing values and fills the missing micGate with 0.08", () => {
    expect("micGate" in settings24x).toBe(false);
    const migrated = parseSettings(settings24x);
    expect(migrated.micGate).toBe(0.08);
    expect(migrated.onboardingComplete).toBe(true);
    expect(migrated.model).toBe("custom-model-24");
    expect(migrated.wakeSensitivity).toBe("normal");
    expect(migrated.alwaysOnTop).toBe(true);
    expect(migrated.silenceSeconds).toBe(45);
    expect(migrated.listenSeconds).toBe(90);
    expect(migrated.dozeAfterSec).toBe(120);
    expect(migrated.callVolume).toBe(0.6);
    expect(migrated.botChatUrls).toEqual({ homer: "https://example.invalid/homer" });
    expect(migrated.poppVoice).toBe("voice-a");
  });

  it("keeps an explicit micGate instead of overwriting it", () => {
    expect(parseSettings({ ...settings24x, micGate: 0.15 }).micGate).toBe(0.15);
  });

  it("an empty object yields defaults including micGate 0.08", () => {
    expect(parseSettings({}).micGate).toBe(0.08);
  });
});
