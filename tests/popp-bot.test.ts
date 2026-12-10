import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fastPathFor, hearDesk, planCallChange } from "../src/bots/calls";
import { HANDBACK_LINE, TRANSFER_ANNOUNCEMENT, WELCOME_BACK_LINE, asleepWake, handoffSteps, shouldAskPopp } from "../src/bots/handoff";
import { addressesAsleep, isRepeatedHallucination, isSilenceHallucination, keepWhisperSegment, scorePoppWake, wantsPoppBack } from "../src/bots/popp-wake";
import { interpretCallButtons, stepCallWatch } from "../src/bots/call-watch";
import { quipFromExchange, readQuip } from "../src/bots/quips";
import { damp, poseTargets, resolveFigurePose, secondaryMotion } from "../src/renderer/figure-motion";
import { avatarPose, flapIntervalMs, listenCue, mouthShape, projectionActive, replyIsJoke, showThumbsUp, wavesActive } from "../src/renderer/avatar-pose";
import { focusTarget } from "../src/core/window-policy";
import { deskStatus } from "../src/renderer/status-light";
import { micViz } from "../src/renderer/mic-state";
import { backupFileName, shouldReplacePersona } from "../src/main/persona-migrate";
import { formatCheckedAt } from "../src/core/update-gate";
import { maySpeakConfirmation, parseDictate, queueOrSend, speakRepliesEnabled } from "../src/bots/dictate";
import { botForTranscript } from "../src/bots/map";
import { SUPREME_AGENT_ID } from "../src/bots/supreme";
import { defaultSettings } from "../src/core/settings";
import {
  POPP_LIMIT,
  POPP_PITCH,
  POPP_RATE,
  POPP_ROBOT_DEFAULT,
  POPP_TEST_LINE,
  POPP_VOICE_CHAIN,
  POPP_XAI_SPEED,
  POPP_XAI_VOICE,
  VOICE_VOLUME_DEFAULT,
  applyPlaybackGain,
  migrateVoiceVolume,
  renderPlayback,
  applyRoboticEffect,
  playbackSink,
  poppTtsPreference,
  selectPoppVoice,
  type InstalledVoice,
} from "../src/core/popp-voice";
import { UPDATE_CHECK_MS, mayInstallUpdate } from "../src/core/update-gate";

const settings = defaultSettings();
const POPP = "56454737-f1fe-4eeb-846f-de573520f8e8";

describe("Popp Bot wake", () => {
  it("sends Popp Bot lines only to the default agent and leaves bare Popp alone", () => {
    expect(SUPREME_AGENT_ID).toBe(POPP);
    for (const line of ["Popp Bot", "pop bot", "Pop bot", "Popbot", "poppbot", "Grok bot", "Grok bot bot"]) {
      const bot = botForTranscript(line, settings);
      expect(bot?.id, line).toBe("popp-bot");
      expect(bot?.chatUrl, line).toBe("");
      expect(hearDesk(line).type, line).toBe("back");
    }
    for (const line of ["Supreme Leader", "transfer me to the supreme leader", "supreme leeder"]) {
      const bot = botForTranscript(line, settings);
      expect(bot?.id, line).toBe("supreme-leader");
      expect(bot?.chatUrl, line).toContain(POPP);
      expect(hearDesk(line).type, line).toBe("wake");
    }
    expect(botForTranscript("Popp", settings)).toBeNull();
    expect(hearDesk("Popp").type).toBe("none");
    expect(botForTranscript("Popp Consulting", settings)?.id).toBe("popp-consulting");
    expect(botForTranscript("Popp Industries", settings)?.id).toBe("popp-industries");
    expect(botForTranscript("Popp Custom Creations", settings)?.id).toBe("popp-custom");
    expect(hearDesk("Popp Bot consulting").type).toBe("back");
    expect(hearDesk("transfer to Popp Consulting")).toMatchObject({ type: "wake", bot: { id: "popp-consulting" } });
    expect(hearDesk("transfer to Popp").type).toBe("none");
  });

  it("uses the new portrait and not the app icon", () => {
    const jpg = readFileSync(new URL("../assets/characters/supreme-leader/avatar.jpg", import.meta.url));
    expect(jpg[0]).toBe(0xff);
    expect(jpg[1]).toBe(0xd8);
    expect(jpg.length).toBeGreaterThan(20000);
    const portraits = readFileSync(new URL("../src/renderer/portraits.ts", import.meta.url), "utf8");
    expect(portraits).toContain("popp-bot/idle.png");
    const station = readFileSync(new URL("../src/renderer/components/Station.tsx", import.meta.url), "utf8");
    expect(station).toContain("supreme-leader/avatar.jpg");
    expect(station).not.toContain("Half screen");
    expect(station).toContain("Show chat");
    expect(station).toContain("Open Grok Bot");
    expect(station).toContain("Mute (Ctrl+Shift+M)");
    expect(station).not.toContain("switch-bot");
    expect(defaultSettings().chatOpen).toBe(true);
    const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    expect(main).toContain('path.join(app.getAppPath(), "build", "icon.png")');
  });
});

describe("Groundskeeper Willie false wake", () => {
  it("does not treat greetings or will/well as Willie", () => {
    for (const line of ["", "okay", "hello", "we'll", "will", "well", "Willie", "Willy", "Will"]) {
      expect(botForTranscript(line, settings), line).toBeNull();
      const heard = hearDesk(line);
      expect(heard.type === "wake" && heard.bot.id === "willie", line).toBe(false);
    }
    const greeting = hearDesk("Well, hello there");
    expect(greeting.type).toBe("none");
    const named = hearDesk("Well, hello. Supreme Leader here.");
    expect(named.type === "wake" && named.type === "wake" && named.bot.id === "willie").toBe(false);
    expect(botForTranscript("Groundskeeper", settings)?.id).toBe("willie");
    expect(botForTranscript("Groundskeeper Willie", settings)?.id).toBe("willie");
    expect(botForTranscript("Groundskeeper Willy", settings)?.id).toBe("willie");
    expect(botForTranscript("Willie", settings)).toBeNull();
  });
});

describe("fast transfer path", () => {
  it("hangs up as soon as a transfer is recognized and only arms on a prefix", () => {
    expect(fastPathFor("transfer me to Homer")).toMatchObject({ action: "commit", hangup: true, botId: "homer" });
    expect(fastPathFor("transfer to")).toMatchObject({ action: "commit", hangup: true, botId: "" });
    expect(fastPathFor("transfer")).toMatchObject({ action: "arm", hangup: false });
    expect(fastPathFor("hello")).toMatchObject({ action: "none" });
    expect(fastPathFor("")).toMatchObject({ action: "none" });
    expect(fastPathFor("end call", "loose", undefined, { onCall: true })).toMatchObject({ action: "commit", botId: "popp-bot" });
    expect(fastPathFor("good", "loose", undefined, { onCall: true }).action).toBe("none");
    expect(fastPathFor("end call", "loose", undefined, { onCall: false }).action).toBe("none");
  });
});

describe("dictation", () => {
  it("parses message and tell, and queues while a call is up", () => {
    const homer = parseDictate("message Homer turn on the lamp");
    expect(homer?.bot.id).toBe("homer");
    expect(homer?.body).toBe("turn on the lamp");
    expect(parseDictate("tell Homer the door is open")?.bot.id).toBe("homer");
    expect(parseDictate("message Popp Bot status please")?.bot.id).toBe("popp-bot");
    expect(parseDictate("message Popp the invoice")).toBeNull();
    const item = { botId: "homer", botName: "Homer", chatUrl: "grokbot://app/v1/agent?id=x", text: "hi" };
    expect(queueOrSend(true, item, []).send).toBeNull();
    expect(queueOrSend(false, item, []).send?.text).toBe("hi");
    expect(maySpeakConfirmation(true, true)).toBe(false);
    expect(maySpeakConfirmation(false, true)).toBe(true);
    expect(speakRepliesEnabled()).toBe(false);
  });
});

describe("silent updates", () => {
  it("never installs during a call", () => {
    expect(UPDATE_CHECK_MS).toBe(2 * 60 * 60 * 1000);
    const downloaded = { downloaded: true, idle: true, quitting: false, callActive: false };
    expect(mayInstallUpdate(downloaded)).toBe(true);
    expect(mayInstallUpdate({ ...downloaded, callActive: true })).toBe(false);
    expect(mayInstallUpdate({ ...downloaded, callActive: true, quitting: true })).toBe(false);
    expect(mayInstallUpdate({ ...downloaded, idle: false, quitting: true })).toBe(true);
    expect(mayInstallUpdate({ ...downloaded, idle: false })).toBe(false);
    expect(mayInstallUpdate({ ...downloaded, downloaded: false })).toBe(false);
  });
});

describe("Popp Bot voice", () => {
  const guy: InstalledVoice = {
    name: "Microsoft Guy Online (Natural) - English (United States)",
    culture: "en-US",
    engine: "winrt",
  };
  const christopher: InstalledVoice = {
    name: "Microsoft Christopher Online (Natural) - English (United States)",
    culture: "en-US",
    engine: "winrt",
  };
  const ryanUk: InstalledVoice = {
    name: "Microsoft Ryan Online (Natural) - English (United Kingdom)",
    culture: "en-GB",
    engine: "winrt",
  };
  const hazel: InstalledVoice = { name: "Microsoft Hazel", culture: "en-GB", engine: "sapi" };
  const david: InstalledVoice = { name: "Microsoft David Desktop - English (United States)", culture: "en-US", engine: "sapi" };
  const susan: InstalledVoice = { name: "Microsoft Susan - English (United Kingdom)", culture: "en-GB", engine: "sapi" };
  const mark: InstalledVoice = { name: "Microsoft Mark - English (United States)", culture: "en-US", engine: "sapi" };

  it("prefers a calm US male voice and skips the British pack", () => {
    expect(POPP_VOICE_CHAIN[0]).toMatch(/Guy/);
    expect(POPP_XAI_VOICE).toBe("leo");
    expect(POPP_XAI_SPEED).toBeLessThanOrEqual(0.9);
    expect(POPP_RATE).toBeLessThan(1);
    expect(POPP_PITCH).toBeLessThan(1);
    expect(POPP_ROBOT_DEFAULT).toBeGreaterThan(0.1);
    expect(POPP_ROBOT_DEFAULT).toBeLessThanOrEqual(0.2);
    expect(playbackSink("default")).toBe("");
    expect(playbackSink("communications")).toBe("");
    expect(playbackSink("")).toBe("");
    expect(playbackSink("speaker-1")).toBe("speaker-1");
    expect(deskStatus({ micReady: true, muted: false, wakeFlash: false })).toEqual({ tone: "green", label: "Online" });
    expect(deskStatus({ micReady: true, muted: true, wakeFlash: false })).toEqual({ tone: "red", label: "Muted" });
    expect(deskStatus({ micReady: false, muted: false, wakeFlash: false })).toEqual({ tone: "red", label: "Offline" });
    expect(deskStatus({ micReady: true, muted: false, wakeFlash: true })).toEqual({ tone: "wake", label: "Online" });
    expect(POPP_TEST_LINE).toContain("Jamie");
    expect(poppTtsPreference(true)).toBe("xai");
    expect(poppTtsPreference(false)).toBe("offline");
    expect(VOICE_VOLUME_DEFAULT).toBe(1);
    expect(defaultSettings().voiceVolume).toBe(1);
    expect(migrateVoiceVolume(2)).toBe(1);
    const quiet = new Float32Array(8).fill(0.2);
    const rendered = renderPlayback(quiet, 1);
    expect(rendered.before.peak).toBeCloseTo(0.2, 5);
    expect(rendered.before.rms).toBeCloseTo(0.2, 5);
    expect(rendered.after.peak).toBeGreaterThan(0.8);
    expect(rendered.after.peak).toBeLessThanOrEqual(POPP_LIMIT + 1e-4);
    const hot = new Float32Array(8).fill(0.95);
    let peak = 0;
    for (const sample of applyPlaybackGain(hot, 2)) peak = Math.max(peak, Math.abs(sample));
    expect(peak).toBeLessThanOrEqual(POPP_LIMIT + 1e-4);
    expect(selectPoppVoice([david, guy]).name).toBe(guy.name);
    expect(selectPoppVoice([christopher, david]).name).toBe(christopher.name);
    expect(selectPoppVoice([david, ryanUk, hazel, susan]).name).toBe(david.name);
    expect(selectPoppVoice([mark])).toMatchObject({ via: "male", name: mark.name });
    expect(selectPoppVoice([hazel, susan])).toMatchObject({ via: "default", name: "" });
    expect(selectPoppVoice([], "Microsoft Hazel")).toMatchObject({ via: "default" });
    expect(selectPoppVoice([david, guy], david.name)).toMatchObject({ via: "pinned", name: david.name });
  });

  it("keeps the robotic chain under -1 dBFS", () => {
    const input = new Float32Array(16000);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin((2 * Math.PI * 180 * i) / 16000) * 1.4;
    const dry = applyRoboticEffect(input, 16000, 0);
    expect(dry).toBe(input);
    const wet = applyRoboticEffect(input, 16000, POPP_ROBOT_DEFAULT);
    let peak = 0;
    for (const sample of wet) peak = Math.max(peak, Math.abs(sample));
    expect(peak).toBeLessThanOrEqual(POPP_LIMIT + 1e-4);
    expect(peak).toBeGreaterThan(0.05);
  });
});

describe("mangled Popp Bot wake", () => {
  it("wakes on the laptop transcripts and ignores silence", () => {
    expect(asleepWake("a pop-flop, are you alive?")).not.toBe("ignore");
    expect(asleepWake("You pop on, you can hear me.")).not.toBe("ignore");
    expect(scorePoppWake("a pop-flop, are you alive?").matched).toBe(true);
    expect(scorePoppWake("You pop on, you can hear me.").matched).toBe(true);
    for (const line of ["pop bot", "pop-bot", "popp bot", "pop flop", "pop on", "pop pot", "pop but", "pa bot", "hop bot", "top bot", "PopBot"]) {
      expect(scorePoppWake(line).matched, line).toBe(true);
    }
    for (const line of ["So you can hear me.", "Why aren't you talking?", "Why is your volume so low?", "Thank you.", "You", "Yeah", "Hahaha!", "hey homer", "hop on the bus"]) {
      expect(asleepWake(line), line).toBe("ignore");
    }
    expect(isSilenceHallucination("Thank you.")).toBe(true);
    expect(isSilenceHallucination("You")).toBe(true);
    expect(isSilenceHallucination("thanks for watching")).toBe(true);
    expect(addressesAsleep("Why aren't you talking?")).toBe(true);
    expect(addressesAsleep("a pop-flop, are you alive?")).toBe(true);
  });
});

describe("living figure", () => {
  it("maps phases to poses and eases between them", () => {
    expect(resolveFigurePose({ onCall: false, phase: "idle", lineSpeaking: false, asleep: false, wake: true, quip: "none", bored: false })).toBe("wave");
    expect(resolveFigurePose({ onCall: false, phase: "listening", lineSpeaking: false, asleep: false, wake: false, quip: "none", bored: false })).toBe("listen");
    expect(resolveFigurePose({ onCall: false, phase: "thinking", lineSpeaking: false, asleep: false, wake: false, quip: "none", bored: false })).toBe("think");
    expect(resolveFigurePose({ onCall: false, phase: "speaking", lineSpeaking: true, asleep: false, wake: false, quip: "laugh", bored: false })).toBe("speak");
    expect(resolveFigurePose({ onCall: false, phase: "idle", lineSpeaking: false, asleep: false, wake: false, quip: "laugh", bored: false })).toBe("laugh");
    expect(resolveFigurePose({ onCall: false, phase: "idle", lineSpeaking: false, asleep: false, wake: false, quip: "salute", bored: false })).toBe("salute");
    expect(resolveFigurePose({ onCall: false, phase: "idle", lineSpeaking: false, asleep: false, wake: false, quip: "thumb", bored: false })).toBe("thumbsup");
    expect(resolveFigurePose({ onCall: false, phase: "idle", lineSpeaking: false, asleep: false, wake: false, quip: "shrug", bored: false })).toBe("shrug");
    expect(resolveFigurePose({ onCall: false, phase: "idle", lineSpeaking: false, asleep: true, wake: false, quip: "none", bored: false })).toBe("sleep");
    expect(resolveFigurePose({ onCall: false, phase: "idle", lineSpeaking: false, asleep: false, wake: false, quip: "none", bored: true })).toBe("bored");
    expect(resolveFigurePose({ onCall: true, phase: "speaking", lineSpeaking: true, asleep: false, wake: true, quip: "laugh", bored: true })).toBe("idle");
    expect(Object.keys(poseTargets("wave")).length).toBeGreaterThan(5);
    const step = damp(0, 10, 16, 150);
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(10);
    expect(secondaryMotion(1000, "idle", 0, false).breath).not.toBe(0);
    expect(secondaryMotion(1000, "idle", 0, true).breath).toBe(0);
    expect(readQuip("General Knowledge! [quip:salute]").clean).toBe("General Knowledge!");
    expect(readQuip("Nice. [quip:laugh]").quip).toBe("laugh");
    expect(quipFromExchange("general knowledge", "Ok")).toBe("salute");
    expect(quipFromExchange("the plan", "Legendary. [quip:salute]")).toBe("salute");
    expect(quipFromExchange("pull my finger", "That's what she said.")).toBe("laugh");
    for (const line of ["Hello pop-a-bot.", "hot pot, are you there?", "top spot. Hello.", "popabot", "hello pop"]) {
      expect(scorePoppWake(line).matched, line).toBe(true);
    }
    expect(isSilenceHallucination("pop, pop, pop, pop")).toBe(true);
    expect(keepWhisperSegment({ text: " You", noSpeechProb: 0.89, avgLogProb: -0.2 })).toBe(false);
    expect(keepWhisperSegment({ text: " You", noSpeechProb: 0.1, avgLogProb: -0.2 })).toBe(false);
    expect(keepWhisperSegment({ text: "hello", noSpeechProb: 0.1, avgLogProb: -0.4 })).toBe(true);
    expect(keepWhisperSegment({ text: "Popp Bot", noSpeechProb: 0.2, avgLogProb: -1.2 })).toBe(false);
    expect(isRepeatedHallucination(["pop", "pop", "pop"])).toBe(true);
    expect(scorePoppWake("pop, pop, pop").matched).toBe(false);
    expect(wantsPoppBack("transfer back to Popp Bot")).toBe(true);
    expect(wantsPoppBack("roof so that sucks Hello PopBot")).toBe(false);
    expect(planCallChange("supreme-leader", "Popp Bot").kind).toBe("none");
    expect(planCallChange("supreme-leader", "bye").kind).toBe("return-to-popp");
    expect(interpretCallButtons(["End voice chat"])).toBe("live");
    expect(interpretCallButtons(["Start voice chat"])).toBe("idle");
    const begun = { sawLive: true, idleStreak: 1, startedAt: 0 };
    expect(stepCallWatch(begun, "idle", 1000).ended).toBe(true);
    expect(stepCallWatch({ sawLive: false, idleStreak: 0, startedAt: 0 }, "unknown", 30_000).ended).toBe(false);
  });
});

describe("Popp Bot wake while asleep", () => {
  it("accepts Hey Popp Bot and the short forms, and ignores other talk", () => {
    for (const line of [
      "Popp Bot",
      "Popp bot",
      "Pop Bot",
      "PopBot",
      "Hey Popp Bot",
      "Hey PopBot",
      "hey pop bot",
      "OK Popp Bot",
      "Hi Popp Bot",
      "Yo Popp Bot",
    ]) {
      expect(asleepWake(line), line).toBe("wake");
    }
    expect(asleepWake("Hey Popp Bot what time is it")).toBe("talk");
    expect(asleepWake("Hello PopBot.")).toBe("wake");
    expect(asleepWake("Hello Pop bot.")).toBe("wake");
    expect(asleepWake("Hiya Popbot")).toBe("wake");
    expect(asleepWake("Hello PopBot why can't you talk")).toBe("talk");
    expect(asleepWake("Why can't you talk?")).toBe("ignore");
    expect(asleepWake("Can you hear me?")).toBe("ignore");
    expect(asleepWake("So you can hear me right now.")).toBe("ignore");
    expect(asleepWake("hey homer what is the type")).toBe("ignore");
    expect(asleepWake("Popp")).toBe("ignore");
    expect(asleepWake("hey popp")).toBe("wake");
    for (const line of [
      "Hello pop-a-bot.",
      "top spot. Hello. Why is this way for now working?",
      "Oh, bot, are you there?",
      "a pop-pop. Transfer me to Comic Book Diet.",
      "roof, so that sucks. Hello PopBot.",
      "topspot",
      "ohbot",
    ]) {
      expect(scorePoppWake(line).matched, line).toBe(true);
      expect(asleepWake(line), line).not.toBe("ignore");
    }
    expect(scorePoppWake("hop on the bus").matched).toBe(false);
    expect(hearDesk("a pop-pop. Transfer me to Comic Book Diet.").type).toBe("none");
    expect(hearDesk("supposed to transfer me to comic book guys.").type).toBe("none");
    expect(hearDesk("transfer me to comic book diet")).toMatchObject({ type: "wake", bot: { id: "comic-book-guy" } });
    expect(hearDesk("transfer to Supreme Leader.")).toMatchObject({ type: "wake", bot: { id: "supreme-leader" } });
    expect(asleepWake("pop")).toBe("ignore");
    expect(asleepWake("hello")).toBe("ignore");
    expect(asleepWake("")).toBe("ignore");
  });
});

describe("transfer announcements", () => {
  it("announces before a call and hands back in order", () => {
    expect(handoffSteps("transfer", { onCall: false, targetName: "Supreme Leader", targetId: "supreme-leader" })).toEqual([
      { type: "speak-local", text: TRANSFER_ANNOUNCEMENT("Supreme Leader") },
      { type: "start-call", botId: "supreme-leader" },
    ]);
    expect(TRANSFER_ANNOUNCEMENT("Supreme Leader")).toBe("Hang on, transferring you to Supreme Leader.");
    const back = handoffSteps("return", { onCall: true, targetName: "Popp Bot", targetId: "popp-bot" });
    expect(back.map((step) => step.type)).toEqual(["speak-on-call", "hangup", "speak-local"]);
    expect(back[0]).toMatchObject({ text: HANDBACK_LINE });
    expect(back[2]).toMatchObject({ text: WELCOME_BACK_LINE });
    expect(HANDBACK_LINE).toBe("Transferring you back to Popp Bot now, thanks.");
    expect(WELCOME_BACK_LINE).toBe("You're back with Popp Bot.");
    expect(planCallChange("popp-bot", "transfer me to the supreme leader").kind).toBe("switch");
    expect(planCallChange("homer", "end the call").kind).toBe("return-to-popp");
    expect(shouldAskPopp("what time is it")).toBe(true);
    expect(shouldAskPopp("well")).toBe(false);
  });
});

describe("avatar and mic states", () => {
  it("maps poses, mouth frames, waves, and mic states", () => {
    expect(avatarPose({ onCall: false, phase: "idle", lineSpeaking: false })).toBe("idle");
    expect(avatarPose({ onCall: false, phase: "listening", lineSpeaking: false })).toBe("listen");
    expect(avatarPose({ onCall: false, phase: "speaking", lineSpeaking: false })).toBe("speak");
    expect(avatarPose({ onCall: true, phase: "speaking", lineSpeaking: true })).toBe("idle");
    expect(avatarPose({ onCall: false, phase: "thinking", lineSpeaking: false })).toBe("think");
    expect(avatarPose({ onCall: true, phase: "thinking", lineSpeaking: false, laughing: true, wandering: true })).toBe("idle");
    expect(avatarPose({ onCall: false, phase: "speaking", lineSpeaking: false, laughing: true })).toBe("speak");
    expect(avatarPose({ onCall: false, phase: "listening", lineSpeaking: false, laughing: true })).toBe("listen");
    expect(avatarPose({ onCall: false, phase: "idle", lineSpeaking: false, laughing: true })).toBe("laugh");
    expect(avatarPose({ onCall: false, phase: "idle", lineSpeaking: false, wandering: true })).toBe("wander");
    expect(replyIsJoke("Ha ha, that is a joke.")).toBe(true);
    expect(replyIsJoke("[laugh] Nice one, Jamie.")).toBe(true);
    expect(replyIsJoke("The meeting is at three.")).toBe(false);
    expect(showThumbsUp({ onCall: false, lineSpeaking: false, phase: "idle", wake: true, success: false })).toBe(true);
    expect(showThumbsUp({ onCall: false, lineSpeaking: false, phase: "idle", wake: false, success: true })).toBe(true);
    expect(showThumbsUp({ onCall: true, lineSpeaking: false, phase: "idle", wake: true, success: true })).toBe(false);
    expect(showThumbsUp({ onCall: false, lineSpeaking: true, phase: "speaking", wake: true, success: true })).toBe(false);
    expect(projectionActive("think")).toBe(true);
    expect(projectionActive("listen")).toBe(false);
    expect(["closed", "mid", "open", "mid"].map((_, step) => mouthShape(step, "speak", false))).toEqual([
      "closed",
      "mid",
      "open",
      "mid",
    ]);
    expect(mouthShape(2, "idle", false)).toBe("closed");
    expect(mouthShape(0, "speak", true)).toBe("open");
    expect(listenCue("listen", false).antenna).toBe(true);
    expect(listenCue("speak", false).antenna).toBe(false);
    expect(wavesActive("speak", false)).toBe(true);
    expect(wavesActive("speak", true)).toBe(false);
    expect(wavesActive("idle", false)).toBe(false);
    expect(flapIntervalMs(0)).toBe(120);
    expect(flapIntervalMs(1)).toBeLessThan(120);
    const base = { micReady: true, muted: false, onCall: false, phase: "idle" as const, level: 0, wakeFlash: false };
    expect(micViz(base)).toBe("live");
    expect(micViz({ ...base, muted: true })).toBe("muted");
    expect(micViz({ ...base, micReady: false })).toBe("off");
    expect(micViz({ ...base, level: 0.4 })).toBe("jamie");
    expect(micViz({ ...base, phase: "listening" })).toBe("capturing");
    expect(micViz({ ...base, wakeFlash: true })).toBe("wake");
    expect(micViz({ ...base, onCall: true, level: 0.9, wakeFlash: true })).toBe("passive");
    expect(micViz({ ...base, asleep: true })).toBe("asleep");
    expect(micViz({ ...base, keepListening: true })).toBe("keeping");
    expect(shouldReplacePersona('{"personaPrompt":"You are Supreme Leader"}')).toBe(true);
    expect(shouldReplacePersona('{"personaPrompt":"You are Popp Bot"}')).toBe(false);
    expect(backupFileName("2026-11-28T00:00:00.000Z", "supreme-leader")).toBe("supreme-leader-2026-11-28T00-00-00-000Z.json");
    expect(formatCheckedAt("")).toBe("Not yet");
  });
});
