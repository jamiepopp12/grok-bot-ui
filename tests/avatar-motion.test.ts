import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSecretary, reduceSecretary } from "../src/secretary/machine";
import { funnyFromLine, needsFunnyJudgment } from "../src/secretary/funny";
import { callSessionLevel, CALL_VOLUME_MAX } from "../src/secretary/call-volume";
import { initialMotion, motionMode, stepMotion } from "../src/renderer/avatar-motion";
import { MIC_BAR_COUNT, micBarHeights } from "../src/secretary/mic-wave";
import { loopSwapDelay, mouthOpenness } from "../src/secretary/mouth";
import { muteTogglePlan, nextMute, selfMuteCommand } from "../src/secretary/mute";
import { liveBotFromLabels, transferredAvatar } from "../src/secretary/avatar";
import { classifyIntent, hasClearTransferPhrase } from "../src/secretary/intent";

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
    expect(muteTogglePlan("off", true)).toBe("toggle");
    expect(muteTogglePlan("on", true)).toBe("already");
    expect(muteTogglePlan("on", false)).toBe("toggle");
    expect(muteTogglePlan("off", false)).toBe("already");
    const secretary = readFileSync(new URL("../src/renderer/useSecretary.ts", import.meta.url), "utf8");
    const partial = secretary.slice(secretary.indexOf("const onPartial"), secretary.indexOf("const onSegment"));
    const segment = secretary.slice(secretary.indexOf("const onSegment"), secretary.indexOf("const runIntent"));
    const held = secretary.slice(secretary.indexOf("const runIntent"), secretary.indexOf("flushHeld.current = (lines)"));
    const probe = secretary.slice(secretary.indexOf("bridge.onTransferProbe"), secretary.indexOf("stopProbe()"));
    for (const block of [partial, segment, held, probe]) {
      const muteAt = block.indexOf("selfMuteCommand");
      const modelAt = block.indexOf("classifyIntent");
      expect(muteAt).toBeGreaterThan(-1);
      if (modelAt >= 0) expect(muteAt).toBeLessThan(modelAt);
    }
    expect(secretary).toContain("void bridge.muteGrok(next)");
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

  it("survives 20 transfers with randomized poll timing", () => {
    let passes = 0;
    for (let trial = 0; trial < 20; trial += 1) {
      let state = createSecretary();
      state = reduceSecretary(state, { type: "wake" }, 0);
      state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false }, 1000);
      expect(state.phase).toBe("calling");
      const gap = 200 + (trial * 37) % 900;
      state = reduceSecretary(state, { type: "intent", intent: { type: "transfer", botId: "homer", botName: "Homer" } }, 2000);
      state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false }, 2000 + gap);
      state = reduceSecretary(state, { type: "observe", call: "idle", micSpeech: false, callAudio: false }, 2000 + gap + 400);
      state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false }, 2000 + gap + 6400);
      if (state.phase === "calling" && state.botId === "homer") passes += 1;
    }
    expect(passes).toBe(20);
  });

  it("keeps the old call through the Comic Book Guy timestamps, then follows the live chat", () => {
    let state = createSecretary();
    state = reduceSecretary(state, { type: "wake" }, 0);
    state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false, liveBotId: "popp-bot" }, 1000);
    state = reduceSecretary(state, { type: "intent", intent: { type: "transfer", botId: "comic-book-guy", botName: "Comic Book Guy" } }, 20_722);
    expect(state.phase).toBe("transferring");
    state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false, liveBotId: "popp-bot" }, 21_652);
    expect(state.phase).toBe("transferring");
    expect(state.botId).toBe("comic-book-guy");
    state = reduceSecretary(state, { type: "observe", call: "idle", micSpeech: false, callAudio: false }, 23_533);
    expect(state.phase).toBe("transferring");
    expect(state.botId).toBe("comic-book-guy");
    state = reduceSecretary(state, { type: "observe", call: "live", micSpeech: false, callAudio: false, liveBotId: "comic-book-guy" }, 27_000);
    expect(state.phase).toBe("calling");
    expect(state.botId).toBe("comic-book-guy");
    state = reduceSecretary(state, { type: "observe", call: "idle", micSpeech: false, callAudio: false }, 30_000);
    expect(state.phase).toBe("calling");
    state = reduceSecretary(state, { type: "observe", call: "idle", micSpeech: false, callAudio: false }, 32_100);
    expect(state.phase).toBe("idle");
    expect(state.botId).toBe("popp-bot");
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
