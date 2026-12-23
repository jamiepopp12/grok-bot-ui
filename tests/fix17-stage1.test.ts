import { describe, expect, it } from "vitest";
import { initialAvatarBinding, nextAvatarBinding, liveBotFromLabels } from "../src/secretary/avatar";
import { createTransferRunner, type UiaPort } from "../src/secretary/transfer";
import { sustainedAboveGate } from "../src/secretary/doze";
import { deriveDeskView } from "../src/secretary/presence";
import { bodyEmote } from "../src/secretary/call-emote";
import { MIN_MIC_GATE, speechBandMetrics } from "../src/renderer/audio/mic";
import { micBarHeights } from "../src/secretary/mic-wave";
import { roomThemeForBot } from "../src/renderer/components/RoomStage";

// ---------------------------------------------------------------------------
// Fake UiaPort. Matches the interface in poppbot-250-specs/fix17-c4/uiaport.txt.
// Time is virtual: sleep() advances the clock instantly.
// snapshot() returns GrokUiState; the fake only models hangup/start/mute, so it is cast.
// ---------------------------------------------------------------------------
type Snapshot = Awaited<ReturnType<UiaPort["snapshot"]>>;

interface FakeOptions {
  initialHangup: boolean;
  hangupAppearsAfterStartMs: number | null; // null = Hang up never appears
}

function makeFakePort(options: FakeOptions) {
  let t = 0;
  let hangup = options.initialHangup;
  let firstStartAt: number | null = null;
  const calls: string[] = [];
  const startClicks: number[] = [];
  const muteClicks: number[] = [];

  function refresh(): void {
    if (
      firstStartAt !== null &&
      options.hangupAppearsAfterStartMs !== null &&
      t >= firstStartAt + options.hangupAppearsAfterStartMs
    ) {
      hangup = true;
    }
  }

  const port: UiaPort = {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
    snapshot: async () => {
      refresh();
      return { hangup, start: !hangup, mute: hangup, treeReady: true } as unknown as Snapshot;
    },
    clickHangup: async () => {
      calls.push("hangup");
      hangup = false;
      return { ok: true };
    },
    openDeepLink: async (url: string) => {
      calls.push("open:" + url);
      return { ok: true };
    },
    clickSidebarBot: async (name: string) => {
      calls.push("sidebar:" + name);
      return { ok: true };
    },
    clickEndAndChat: async () => {
      calls.push("end-and-chat");
      return { ok: true };
    },
    clickStartVoiceChat: async () => {
      calls.push("start");
      startClicks.push(t);
      if (firstStartAt === null) firstStartAt = t;
      return { ok: true };
    },
    clickMuteToggle: async () => {
      calls.push("mute");
      muteClicks.push(t);
      return { ok: true };
    },
    boostVolume: async () => ({ ok: true, before: 0, after: 0, found: false }),
  };

  return { port, calls, startClicks, muteClicks };
}

// ---------------------------------------------------------------------------
describe("fix17 stage 1: avatar binding (A)", () => {
  it("binds the avatar to the live bot and returns to popp-bot on idle", () => {
    expect(liveBotFromLabels(["Grok Bot"], ["Homer - Designer"])).toBe("homer");

    // nextAvatarBinding(current: AvatarBinding, event) returns an AvatarBinding.
    const live = nextAvatarBinding(initialAvatarBinding("popp-bot"), {
      type: "live-observed",
      botId: "homer",
    });
    expect(live.confirmedBotId).toBe("homer");
    expect(nextAvatarBinding(live, { type: "status-idle" }).confirmedBotId).toBe("popp-bot");
  });
});

// ---------------------------------------------------------------------------
describe("fix17 stage 1: transfer runner (B, C)", () => {
  it("B: retries Start once after 3s when Start stays visible and Hang up has not appeared", async () => {
    // The real Grok Bot took 3.467s to show Hang up while Start stayed visible.
    const fake = makeFakePort({ initialHangup: false, hangupAppearsAfterStartMs: 3467 });
    const runner = createTransferRunner(fake.port);
    const outcome = await runner.startCall(
      { botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" },
      "popp-bot",
    );
    expect(outcome).toMatchObject({ ok: true, botId: "homer" });
    expect(fake.startClicks).toHaveLength(2);
    const gap = fake.startClicks[1] - fake.startClicks[0];
    expect(gap).toBeGreaterThanOrEqual(3000);
    expect(gap).toBeLessThanOrEqual(3467);
  });

  it("C: setMute('on') reports no-call without clicking when Hang up is not visible", async () => {
    const fake = makeFakePort({ initialHangup: false, hangupAppearsAfterStartMs: null });
    const runner = createTransferRunner(fake.port);
    expect(await runner.setMute("on")).toMatchObject({ ok: false, reason: "no-call" });
    expect(fake.muteClicks).toHaveLength(0);
    expect(fake.calls).not.toContain("mute");
  });
});

// ---------------------------------------------------------------------------
describe("fix17 stage 1: doze level gate (D)", () => {
  it("requires at least 1000 ms continuously above 0.08", () => {
    // ASSUMPTION: sustainedAboveGate(since, level, gate, now, holdMs) -> { since, active }; initial since is null.
    const GATE = 0.08;
    const HOLD = 1000;
    let since: number | null = null;

    let g = sustainedAboveGate(since as never, 0.2, GATE, 0, HOLD);
    expect(g.active).toBe(false);
    since = g.since as never;

    g = sustainedAboveGate(since as never, 0.2, GATE, 999, HOLD);
    expect(g.active).toBe(false);
    since = g.since as never;

    g = sustainedAboveGate(since as never, 0.2, GATE, 1000, HOLD);
    expect(g.active).toBe(true);
    since = g.since as never;

    // A dip below the gate resets the clock.
    g = sustainedAboveGate(since as never, 0.05, GATE, 1200, HOLD);
    expect(g.active).toBe(false);
    since = g.since as never;

    g = sustainedAboveGate(since as never, 0.2, GATE, 1500, HOLD);
    expect(g.active).toBe(false);
    since = g.since as never;

    g = sustainedAboveGate(since as never, 0.2, GATE, 2499, HOLD);
    expect(g.active).toBe(false);
    since = g.since as never;

    g = sustainedAboveGate(since as never, 0.2, GATE, 2500, HOLD);
    expect(g.active).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("fix17 stage 1: desk view (V1, V2)", () => {
  // ASSUMPTION: these are the fields deriveDeskView needs. Reuse the `base` object from tests/poppbot-250.test.ts if it differs.
  const base = {
    status: "idle",
    dozing: false,
    confirmedBotId: "popp-bot",
    micTalking: false,
    reaction: null,
  } as unknown as Parameters<typeof deriveDeskView>[0];

  it("V1: dozing shows the Sleeping badge", () => {
    const view = deriveDeskView({ ...base, dozing: true });
    expect(view.badge).toEqual({ id: "sleeping", label: "Sleeping" });
  });

  it("V2: body emote only follows 'listening' during a live call", () => {
    expect(bodyEmote("listening", "live")).toBe("listening");
    expect(bodyEmote("listening", "idle")).toBe("idle");
  });
});

// ---------------------------------------------------------------------------
describe("fix17 stage 1: voice-gated mic", () => {
  function sine(freq: number, sampleRate: number, length: number, amplitude = 0.5): Float32Array {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
    return out;
  }

  it("MIN_MIC_GATE is 0.08", () => {
    expect(MIN_MIC_GATE).toBe(0.08);
  });

  it("a 1000 Hz speech-band tone has a higher speechRatio than 60 Hz rumble", () => {
    // ASSUMPTION: speechBandMetrics(samples, sampleRate) -> { speechRatio, ... }.
    const sampleRate = 16000;
    const speech = speechBandMetrics(sine(1000, sampleRate, 2048), sampleRate);
    const rumble = speechBandMetrics(sine(60, sampleRate, 2048), sampleRate);
    expect(speech.speechRatio).toBeGreaterThan(rumble.speechRatio);
  });

  it("micBarHeights stays flat at 3 below the gate", () => {
    // ASSUMPTION: micBarHeights(level, timeMs, active) -> number[].
    const heights = micBarHeights(0.05, 1000, true);
    expect(heights.length).toBeGreaterThan(0);
    for (const h of heights) expect(h).toBe(3);
  });
});

// ---------------------------------------------------------------------------
describe("fix17 stage 1: transfer room swap", () => {
  it("popp-bot and homer have distinct themed rooms", () => {
    const popp = roomThemeForBot("popp-bot");
    const homer = roomThemeForBot("homer");
    expect(popp).toBeTruthy();
    expect(homer).toBeTruthy();
    expect(popp).not.toEqual(homer);
  });

  it("swaps to Homer's room on transfer and back to Popp Bot's room when the call ends", () => {
    const poppRoom = roomThemeForBot("popp-bot");
    const homerRoom = roomThemeForBot("homer");

    let binding = initialAvatarBinding("popp-bot");
    expect(roomThemeForBot(binding.confirmedBotId)).toEqual(poppRoom);

    binding = nextAvatarBinding(binding, { type: "live-observed", botId: "homer" });
    expect(binding.confirmedBotId).toBe("homer");
    expect(roomThemeForBot(binding.confirmedBotId)).toEqual(homerRoom);

    binding = nextAvatarBinding(binding, { type: "status-idle" });
    expect(binding.confirmedBotId).toBe("popp-bot");
    expect(roomThemeForBot(binding.confirmedBotId)).toEqual(poppRoom);
  });
});
