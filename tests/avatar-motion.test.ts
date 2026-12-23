import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { funnyFromLine, needsFunnyJudgment } from "../src/secretary/funny";
import { CALL_VOLUME_DEFAULT, CALL_VOLUME_MAX, callSessionLevel, formatVolumeResult, shouldBoostVolume } from "../src/secretary/call-volume";
import {
  SAFE_PAD_BOTTOM,
  SAFE_PAD_X,
  holdsStill,
  initialMotion,
  motionMode,
  stepMotion,
  widescreenBounds,
  widescreenMotionMode,
  type MotionInput,
  type MotionState,
} from "../src/renderer/avatar-motion";
import { MIC_BAR_COUNT, micBarHeights } from "../src/secretary/mic-wave";
import { loopSwapDelay, mouthOpenness } from "../src/secretary/mouth";
import { muteTogglePlan, nextMute, selfMuteCommand } from "../src/secretary/mute";
import { liveBotFromLabels, transferredAvatar } from "../src/secretary/avatar";
import { classifyIntent, hasClearTransferPhrase } from "../src/secretary/intent";
import { deriveCallStatus, type GrokMuteState, type GrokUiState } from "../src/secretary/call-signals";
import { createTransferRunner, type UiaPort as TransferPort } from "../src/secretary/transfer";

function ui(partial: Partial<GrokUiState> = {}): GrokUiState {
  return { hangup: false, mute: "unknown", start: false, returnToCall: false, endChatModal: false, treeReady: true, seq: 0, ...partial };
}

function idleInput(partial: Partial<MotionInput> = {}): MotionInput {
  return { roam: true, pinned: false, saver: false, phase: "idle", listening: false, talking: false, funny: false, waking: false, sleeping: false, ...partial };
}

/** A live call whose Mute button flips the mic state when it is clicked and `toggles` is true. */
function muteSim(initial: GrokMuteState, options: { toggles?: boolean; clickOk?: boolean } = {}) {
  const toggles = options.toggles ?? true;
  const clickOk = options.clickOk ?? true;
  let clock = 0;
  let mute = initial;
  let clicks = 0;
  const port: TransferPort = {
    async snapshot() {
      return ui({ hangup: true, mute });
    },
    async clickHangup() {
      return { ok: true };
    },
    async openDeepLink() {
      return { ok: true };
    },
    async clickSidebarBot() {
      return { ok: true };
    },
    async clickEndAndChat() {
      return { ok: true };
    },
    async clickStartVoiceChat() {
      return { ok: true };
    },
    async clickMuteToggle() {
      clicks += 1;
      if (!clickOk) return { ok: false };
      if (toggles) mute = mute === "on" ? "off" : "on";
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
  };
  return { port, clicks: () => clicks };
}

type Pace = {
  hangup?: (now: number) => number;
  open?: (now: number) => number;
  start?: (now: number) => number;
};

/**
 * A fake Grok Bot on a virtual clock. Each click schedules the next UI state to land
 * at a time the test chooses, so poll timing and delays can vary from run to run.
 * A step with no scheduled time lands immediately.
 */
function pacedGrok(pace: Pace = {}, startClock = 0) {
  let clock = startClock;
  let state = ui({ hangup: true, mute: "off" });
  let pending: { at: number; next: Partial<GrokUiState> } | null = null;
  const calls: string[] = [];
  const times: Record<string, number> = {};
  const land = (): void => {
    if (pending && clock >= pending.at) {
      state = ui({ ...pending.next, seq: state.seq + 1 });
      pending = null;
    }
  };
  const plan = (kind: keyof Pace, next: Partial<GrokUiState>): void => {
    const when = pace[kind];
    pending = { at: when ? when(clock) : clock, next };
  };
  const port: TransferPort = {
    async snapshot() {
      land();
      return { ...state };
    },
    async clickHangup() {
      land();
      calls.push("hangup");
      times.hangup = clock;
      plan("hangup", {});
      return { ok: true };
    },
    async openDeepLink(url) {
      land();
      calls.push(`open:${url}`);
      times.open = clock;
      plan("open", { start: true });
      return { ok: true };
    },
    async clickSidebarBot(name) {
      land();
      calls.push(`sidebar:${name}`);
      times.open = clock;
      plan("open", { start: true });
      return { ok: true };
    },
    async clickEndAndChat() {
      calls.push("end-and-chat");
      return { ok: true };
    },
    async clickStartVoiceChat() {
      land();
      calls.push("start");
      times.start = clock;
      plan("start", { hangup: true, mute: "off" });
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
  };
  return { port, calls, times, now: () => clock };
}

describe("avatar frame, motion, and the hang-up race", () => {
  it("keeps Popp Bot borderless and other portraits available", () => {
    const homer = transferredAvatar("homer", { homer: "homer.jpg" }, "popp.png");
    const popp = transferredAvatar("popp-bot", { "popp-bot": "popp.png" }, "fallback.png");
    expect(homer).toEqual({ src: "homer.jpg", source: "roster" });
    expect(popp.source).toBe("roster");
  });

  it("walks inside the work area and settles without a scale jump", () => {
    let pose = initialMotion(1280, 800, 220);
    pose.mode = "walk";
    const samples = [];
    for (let step = 0; step < 400; step += 1) {
      pose = stepMotion(pose, step * 16, 1280, 800, 220);
      samples.push({ x: pose.x, y: pose.y, scale: pose.scale });
      expect(pose.x).toBeGreaterThanOrEqual(0);
      expect(pose.x).toBeLessThanOrEqual(1280 - 220);
      expect(pose.scale).toBeGreaterThanOrEqual(0.84);
      expect(pose.scale).toBeLessThanOrEqual(1.12);
    }
    expect(samples.some((row) => row.x > 400)).toBe(true);
    expect(samples.every((row) => row.scale === 1)).toBe(true);
    let crossing = initialMotion(1280, 800, 220);
    crossing = { ...crossing, mode: "walk", x: 0, dir: 1, face: 1 };
    const faces = new Set<number>();
    let far = 0;
    for (let step = 0; step < 500; step += 1) {
      crossing = stepMotion(crossing, step * 16, 1280, 800, 220);
      faces.add(crossing.face);
      far = Math.max(far, crossing.x);
    }
    expect(faces).toEqual(new Set([1]));
    expect(far).toBe(1280 - 220);
    const settled = { ...pose, mode: "settle" as const, started: 0 };
    let held = settled;
    for (let step = 0; step < 40; step += 1) held = stepMotion(held, step * 16, 1280, 800, 220);
    expect(Math.abs(held.scale - 1)).toBeLessThan(0.2);
    expect(motionMode({ roam: true, pinned: false, saver: false, phase: "calling", listening: true, talking: false, funny: false, waking: false, sleeping: false })).toBe("settle");
    expect(motionMode({ roam: true, pinned: false, saver: false, phase: "idle", listening: false, talking: false, funny: false, waking: false, sleeping: false })).toBe("settle");
  });

  it("legacy motionMode never walks, and still picks the hero moves", () => {
    expect(motionMode(idleInput({ phase: "transferring" }))).toBe("settle");
    expect(motionMode(idleInput({ roam: false }))).toBe("settle");
    expect(motionMode(idleInput({ funny: true }))).toBe("fly");
    expect(motionMode(idleInput({ waking: true }))).toBe("hop");
    expect(motionMode(idleInput({ sleeping: true }))).toBe("yawn");
    expect(motionMode(idleInput({ funny: true, talking: true }))).toBe("settle");
  });

  it("widescreen mode picker walks when idle and freezes for reactions, calls, and transfers", () => {
    expect(widescreenMotionMode(idleInput())).toBe("walk");
    expect(holdsStill(idleInput())).toBe(false);
    const frozen: Partial<MotionInput>[] = [
      { reacting: true },
      { phase: "transferring" },
      { phase: "calling" },
      { phase: "waking" },
      { listening: true },
      { talking: true },
      { pinned: true },
      { saver: true },
      { roam: false },
    ];
    for (const partial of frozen) {
      expect(holdsStill(idleInput(partial))).toBe(true);
      expect(widescreenMotionMode(idleInput(partial))).toBe("settle");
    }
    expect(widescreenMotionMode(idleInput({ funny: true }))).toBe("fly");
    expect(widescreenMotionMode(idleInput({ waking: true }))).toBe("hop");
    expect(widescreenMotionMode(idleInput({ sleeping: true }))).toBe("yawn");
  });

  it("computes widescreen bounds with side padding and a fixed feet baseline", () => {
    expect(SAFE_PAD_X).toBe(24);
    expect(SAFE_PAD_BOTTOM).toBe(8);
    expect(widescreenBounds(1280, 800, 220)).toEqual({ xMin: 24, xMax: 1036, yTop: 572, footY: 792 });
    // Taller sprite box: the feet baseline stays padBottom above the window bottom.
    const tall = widescreenBounds(1280, 800, 220, 300);
    expect(tall.footY).toBe(792);
    expect(tall.yTop).toBe(492);
    // Window barely wider than the sprite: padding shrinks, x collapses to one point.
    const narrow = widescreenBounds(240, 800, 220);
    expect(narrow.xMin).toBe(narrow.xMax);
    expect(narrow.xMin).toBe(10);
    const tiny = widescreenBounds(200, 800, 220);
    expect(tiny.xMin).toBe(0);
    expect(tiny.xMax).toBe(0);
    const start = initialMotion(1280, 800, 220, 220, { widescreen: true });
    expect(start).toMatchObject({ x: 530, y: 572, scale: 1, face: 1, bob: 0, dir: 1, mode: "settle" });
  });

  it("widescreen walk ping-pongs between padded bounds, faces the direction, and never dips below the feet line", () => {
    const b = widescreenBounds(1280, 800, 220);
    let pose: MotionState = { ...initialMotion(1280, 800, 220, 220, { widescreen: true }), mode: "walk", x: b.xMin, dir: 1, face: 1 };
    const faces = new Set<number>();
    let minX = Infinity;
    let maxX = -Infinity;
    for (let step = 0; step < 2000; step += 1) {
      pose = stepMotion(pose, step * 16, 1280, 800, 220, 220, { widescreen: true });
      faces.add(pose.face);
      minX = Math.min(minX, pose.x);
      maxX = Math.max(maxX, pose.x);
      expect(pose.x).toBeGreaterThanOrEqual(b.xMin);
      expect(pose.x).toBeLessThanOrEqual(b.xMax);
      expect(pose.y).toBeGreaterThanOrEqual(0);
      expect(pose.y).toBeLessThanOrEqual(b.yTop);
      expect(pose.y + 220).toBeLessThanOrEqual(b.footY);
      expect(pose.bob).toBeLessThanOrEqual(0);
      expect(pose.scale).toBe(1);
      expect(pose.face).toBe(pose.dir);
    }
    expect(faces).toEqual(new Set([1, -1]));
    expect(maxX).toBe(b.xMax);
    expect(minX).toBe(b.xMin);
  });

  it("widescreen non-walk modes freeze x and face, and hero moves end as documented", () => {
    const base: MotionState = { ...initialMotion(1280, 800, 220, 220, { widescreen: true }), x: 300, face: -1, dir: -1 };
    const ws = { widescreen: true };
    for (const mode of ["settle", "yawn", "slide", "fly", "hop"] as const) {
      const next = stepMotion({ ...base, mode, started: 0 }, 300, 1280, 800, 220, 220, ws);
      expect(next.x).toBe(300);
      expect(next.face).toBe(-1);
      expect(next.scale).toBe(1);
    }
    const settle = stepMotion({ ...base, mode: "settle" }, 300, 1280, 800, 220, 220, ws);
    expect(settle.bob).toBe(0);
    const fly = stepMotion({ ...base, mode: "fly", started: 0 }, 1200, 1280, 800, 220, 220, ws);
    expect(fly.bob).toBeCloseTo(-60, 5);
    expect(stepMotion({ ...base, mode: "fly", started: 0 }, 2400, 1280, 800, 220, 220, ws).mode).toBe("settle");
    expect(stepMotion({ ...base, mode: "hop", started: 0 }, 700, 1280, 800, 220, 220, ws).mode).toBe("walk");
    // A stale x outside the padded bounds is pulled back in.
    const stray = stepMotion({ ...base, mode: "settle", x: 5 }, 0, 1280, 800, 220, 220, ws);
    expect(stray.x).toBe(24);
  });

  it("detects a cheap laugh and clamps call volume at 1", () => {
    expect(funnyFromLine("haha that was good")).toBe(true);
    expect(funnyFromLine("the weather is fine")).toBe(false);
    expect(needsFunnyJudgment("that joke landed")).toBe(true);
    expect(needsFunnyJudgment("lol")).toBe(false);
    expect(callSessionLevel(1.4)).toBe(CALL_VOLUME_MAX);
    expect(selfMuteCommand("mute yourself")).toBe("mute");
    expect(selfMuteCommand("please unmute yourself")).toBe("unmute");
    expect(selfMuteCommand("hey mute yourself now")).toBe("mute");
    expect(selfMuteCommand("message Comic Book Guy and tell him")).toBeNull();
    expect(selfMuteCommand("please mute the music")).toBeNull();
    // 2.5.0: the plan reads the Grok Bot toggle ("on" means muted) and the wanted state.
    expect(muteTogglePlan("off", "on")).toMatchObject({ needsToggle: true });
    expect(muteTogglePlan("on", "on")).toMatchObject({ needsToggle: false });
    expect(muteTogglePlan("on", "off")).toMatchObject({ needsToggle: true });
    expect(muteTogglePlan("off", "off")).toMatchObject({ needsToggle: false });
    const secretary = readFileSync(new URL("../src/renderer/useSecretary.ts", import.meta.url), "utf8");
    const partial = secretary.slice(secretary.indexOf("const onPartial"), secretary.indexOf("const onSegment"));
    const segment = secretary.slice(secretary.indexOf("const onSegment"), secretary.indexOf("const runIntent"));
    const held = secretary.slice(secretary.indexOf("const runIntent"), secretary.indexOf("flushHeld.current = (lines)"));
    const probe = secretary.slice(secretary.indexOf("bridge.onTransferProbe"), secretary.indexOf("stopProbe()"));
    // In 2.5.0 not every handler block checks for a self-mute phrase itself. Wherever a block
    // does check it and also asks the model, the cheap local mute check must come first.
    for (const block of [partial, segment, held, probe]) {
      const muteAt = block.indexOf("selfMuteCommand");
      const modelAt = block.indexOf("classifyIntent");
      if (muteAt >= 0 && modelAt >= 0) expect(muteAt).toBeLessThan(modelAt);
    }
    expect(secretary).toContain("selfMuteCommand");
    // 2.5.0: mute goes through the transfer runner's setMute and the bridge's muteGrok, with no optimistic nextMute.
    expect(secretary).toContain("bridge.muteGrok(");
    expect(secretary).toContain("setMute");
    expect(nextMute(false, "mute")).toBe(true);
    expect(nextMute(true, "toggle")).toBe(false);
    let open = 0;
    const frames = [];
    for (let step = 0; step < 8; step += 1) {
      open = mouthOpenness(0.9, open);
      frames.push(open);
    }
    expect(frames[1]).toBeGreaterThan(frames[0]);
    expect(frames[frames.length - 1]).toBeLessThan(1);
    expect(new Set(frames).size).toBe(frames.length);
    const quiet = micBarHeights(0.8, 0, false);
    const loud = micBarHeights(0.8, 200, true);
    expect(quiet).toHaveLength(MIC_BAR_COUNT);
    expect(quiet.every((height) => height === 3)).toBe(true);
    expect(Math.max(...loud)).toBeGreaterThan(Math.max(...quiet));
    expect(loud.every((height) => height <= 22)).toBe(true);
    expect(loopSwapDelay(0, 5932)).toBe(0);
    expect(loopSwapDelay(1000, 5932)).toBe(4932);
    expect(callSessionLevel(0.5)).toBe(0.5);
  });

  it("call volume: clamps to 0..1, falls back to 1 for junk, and boosts only below full level", () => {
    expect(CALL_VOLUME_MAX).toBe(1);
    expect(CALL_VOLUME_DEFAULT).toBe(1);
    expect(callSessionLevel(Number.NaN)).toBe(1);
    expect(callSessionLevel(Number.POSITIVE_INFINITY)).toBe(1);
    expect(callSessionLevel(-0.5)).toBe(0);
    expect(callSessionLevel(0)).toBe(0);
    expect(callSessionLevel(1)).toBe(1);
    expect(shouldBoostVolume(0.4)).toBe(true);
    expect(shouldBoostVolume(0)).toBe(true);
    expect(shouldBoostVolume(0.99)).toBe(false);
    expect(shouldBoostVolume(1)).toBe(false);
    expect(shouldBoostVolume(Number.NaN)).toBe(false);
    expect(shouldBoostVolume(-0.1)).toBe(false);
    expect(shouldBoostVolume(0.4, 0.3)).toBe(false);
    expect(shouldBoostVolume(0.4, 5)).toBe(true);
    expect(formatVolumeResult(0.42, 1)).toBe("call volume 42% -> 100%");
    expect(formatVolumeResult(Number.NaN, 1.4)).toBe("call volume unknown -> 100%");
    expect(formatVolumeResult(0.5, -1)).toBe("call volume 50% -> 0%");
  });

  it("derives the call status from the UI state", () => {
    expect(deriveCallStatus(ui())).toBe("idle");
    expect(deriveCallStatus(ui({ mute: "on" }))).toBe("idle");
    expect(deriveCallStatus(ui({ hangup: true, mute: "off" }))).toBe("live");
    expect(deriveCallStatus(ui({ hangup: true, mute: "unknown" }))).toBe("live");
    expect(deriveCallStatus(ui({ hangup: true, mute: "on" }))).toBe("muted");
  });

  it("setMute toggles once, verifies the new state, and reports failures honestly", async () => {
    const already = muteSim("on");
    const noop = await createTransferRunner(already.port).setMute("on");
    expect(noop).toEqual({ ok: true, toggled: false, mute: "on" });
    expect(already.clicks()).toBe(0);

    const flip = muteSim("off");
    const muted = await createTransferRunner(flip.port).setMute("on");
    expect(muted).toEqual({ ok: true, toggled: true, mute: "on" });
    expect(flip.clicks()).toBe(1);

    const back = muteSim("on");
    expect(await createTransferRunner(back.port).setMute("off")).toEqual({ ok: true, toggled: true, mute: "off" });

    const stuck = muteSim("off", { toggles: false });
    const unverified = await createTransferRunner(stuck.port).setMute("on");
    expect(unverified).toMatchObject({ ok: false, toggled: true, mute: "off", reason: "mute-not-verified" });
    expect(stuck.clicks()).toBe(1);

    const refused = muteSim("off", { clickOk: false });
    const failed = await createTransferRunner(refused.port).setMute("on");
    expect(failed).toMatchObject({ ok: false, toggled: false, mute: "off", reason: "mute-click-failed" });
  });

  it("boosts the call volume after a verified transfer and never fails the transfer over it", async () => {
    for (const boostThrows of [false, true]) {
      let clock = 0;
      let state = ui({ hangup: true, mute: "off" });
      let boosts = 0;
      const logs: string[] = [];
      const port: TransferPort = {
        async snapshot() {
          return { ...state };
        },
        async clickHangup() {
          state = ui({ seq: state.seq + 1 });
          return { ok: true };
        },
        async openDeepLink() {
          state = ui({ start: true, seq: state.seq + 1 });
          return { ok: true };
        },
        async clickSidebarBot() {
          return { ok: false };
        },
        async clickEndAndChat() {
          return { ok: true };
        },
        async clickStartVoiceChat() {
          state = ui({ hangup: true, mute: "off", seq: state.seq + 1 });
          return { ok: true };
        },
        async clickMuteToggle() {
          return { ok: true };
        },
        async boostVolume() {
          boosts += 1;
          if (boostThrows) throw new Error("no audio session");
          return { ok: true, before: 0.4, after: 1 };
        },
        async sleep(ms) {
          clock += ms;
        },
        now() {
          return clock;
        },
        log(line) {
          logs.push(line);
        },
      };
      const outcome = await createTransferRunner(port).startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
      expect(outcome).toMatchObject({ ok: true, botId: "homer" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(boosts).toBe(1);
      if (boostThrows) expect(logs).toContain("boost-volume failed");
      else expect(logs).toContain("boost-volume ok=true before=0.4 after=1");
    }
  });

  it("survives 20 transfers with randomized poll timing", async () => {
    let passes = 0;
    for (let trial = 0; trial < 20; trial += 1) {
      const gap = 200 + ((trial * 37) % 900);
      const pollMs = 50 + ((trial * 53) % 350);
      const later = (now: number): number => now + gap;
      const fake = pacedGrok({ hangup: later, open: later, start: later });
      const runner = createTransferRunner(fake.port, { pollMs });
      const outcome = await runner.startCall({ botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" }, "popp-bot");
      expect(outcome).toMatchObject({ ok: true, botId: "homer" });
      expect(outcome.ok && outcome.state?.hangup).toBe(true);
      expect(fake.calls).toEqual(["hangup", "open:grokbot://chat/homer", "start"]);
      expect(runner.getJob()).toBeNull();
      if (outcome.ok && outcome.botId === "homer") passes += 1;
    }
    expect(passes).toBe(20);
  });

  it("keeps the old call through the Comic Book Guy timestamps, then follows the live chat", async () => {
    // Jamie asks at 20.722 s. The old call is still up at 21.652 s, the new chat shows Start at 23.533 s,
    // and the new call is live at 27.0 s.
    const fake = pacedGrok(
      {
        hangup: (now) => Math.max(now, 21_652),
        open: (now) => Math.max(now, 23_533),
        start: (now) => Math.max(now, 27_000),
      },
      20_722,
    );
    const runner = createTransferRunner(fake.port);
    const outcome = await runner.startCall(
      { botId: "comic-book-guy", name: "Comic Book Guy", chatUrl: "grokbot://chat/comic-book-guy" },
      "popp-bot",
    );
    expect(outcome).toMatchObject({ ok: true, botId: "comic-book-guy" });
    expect(outcome.ok && outcome.noop).toBeFalsy();
    expect(fake.calls).toEqual(["hangup", "open:grokbot://chat/comic-book-guy", "start", "start"]);
    // The old call is hung up first, and nothing else is clicked until it is gone.
    expect(fake.times.hangup).toBeGreaterThanOrEqual(20_722);
    expect(fake.times.open).toBeGreaterThanOrEqual(21_652);
    expect(fake.times.start).toBeGreaterThanOrEqual(23_533);
    expect(fake.now()).toBeGreaterThanOrEqual(27_000);
    expect(runner.getJob()).toBeNull();

    // The call stays live until asked to end, then goes idle.
    expect(await runner.hangup()).toEqual({ ok: true });
    expect(await runner.hangup()).toEqual({ ok: true, reason: "no-active-call" });
    expect(fake.calls.filter((call) => call === "hangup")).toHaveLength(2);
  });

  it("does not transfer when Jamie is only talking about a bot", async () => {
    const model = async () => '{"intent":"transfer","bot":"Comic Book Guy"}';
    expect(hasClearTransferPhrase("We need to message Comic Book Guy and tell him")).toBe(false);
    expect(await classifyIntent("We need to message Comic Book Guy and tell him", model)).toEqual({ type: "none" });
    expect(await classifyIntent("tell Homer the order shipped", model)).toEqual({ type: "none" });
    expect(await classifyIntent("ask Marge about the flyer", model)).toEqual({ type: "none" });
    expect(await classifyIntent("Comic Book Guy was in the shop", model)).toEqual({ type: "none" });
    expect(await classifyIntent("let me talk to Homer", async () => '{"intent":"transfer","bot":"Homer"}')).toMatchObject({ type: "transfer", botId: "homer" });
    expect(await classifyIntent("switch to Marge", model)).toMatchObject({ type: "transfer", botId: "marge" });
    expect(liveBotFromLabels(["Comic Book Guy"], ["Homer", "Marge"])).toBe("comic-book-guy");
    expect(liveBotFromLabels([], ["Homer", "Marge"])).toBeNull();
  });
});
