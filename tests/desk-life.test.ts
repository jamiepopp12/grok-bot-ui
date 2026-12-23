import { describe, expect, it } from "vitest";
import { initialAvatarBinding, liveBotFromLabels, nextAvatarBinding, transferredAvatar } from "../src/secretary/avatar";
import { bodyEmote, faceForCall, reactionFromLine } from "../src/secretary/call-emote";
import {
  CALL_VOLUME_DEFAULT,
  CALL_VOLUME_MAX,
  CALL_VOLUME_NOTE,
  callSessionLevel,
  formatVolumeResult,
  shouldBoostVolume,
} from "../src/secretary/call-volume";
import { dozeDue } from "../src/secretary/doze";
import { deriveDeskView } from "../src/secretary/presence";

const noJob = null;

function view(over: Partial<Parameters<typeof deriveDeskView>[0]> = {}) {
  return deriveDeskView({
    status: "idle",
    job: noJob,
    confirmedBotId: "",
    dozing: false,
    grokTalking: false,
    micTalking: false,
    reaction: null,
    ...over,
  });
}

describe("doze", () => {
  it("dozes only after the idle window, and never during a call or when switched off", () => {
    expect(dozeDue(0, 149_000, 150, "idle")).toBe(false);
    expect(dozeDue(0, 150_000, 150, "idle")).toBe(true);
    expect(dozeDue(0, 150_000, 150, "calling")).toBe(false);
    expect(dozeDue(0, 150_000, 150, "live")).toBe(false);
    expect(dozeDue(0, 10_000, 0, "idle")).toBe(false);
  });
});

describe("call faces", () => {
  const base = { phase: "idle", connecting: false, grokTalking: false, micTalking: false, line: "", dozing: false };

  it("shows who is talking during a call", () => {
    expect(faceForCall({ ...base, phase: "calling", grokTalking: true })).toBe("talking");
    expect(faceForCall({ ...base, phase: "calling", micTalking: true })).toBe("listening");
    expect(faceForCall({ ...base, phase: "calling" })).toBe("listening");
    expect(faceForCall({ ...base, phase: "calling", grokTalking: true, micTalking: true })).toBe("talking");
  });

  it("thinks while a job runs or the call is connecting", () => {
    expect(faceForCall({ ...base, phase: "transferring", connecting: true })).toBe("thinking");
    expect(faceForCall({ ...base, phase: "waking" })).toBe("thinking");
    expect(faceForCall({ ...base, phase: "hanging-up" })).toBe("thinking");
    expect(faceForCall({ ...base, phase: "calling", connecting: true })).toBe("thinking");
    expect(faceForCall({ ...base, phase: "idle", connecting: true, dozing: true })).toBe("thinking");
  });

  it("sleeps when dozing, and shows the mic when idle", () => {
    expect(faceForCall({ ...base, dozing: true })).toBe("sleep");
    expect(faceForCall({ ...base, phase: "calling", dozing: true })).toBe("sleep");
    expect(faceForCall({ ...base })).toBe("idle");
    expect(faceForCall({ ...base, micTalking: true })).toBe("listening");
  });

  it("leaves reactions to gateReaction: the heard line does not change the base face", () => {
    expect(faceForCall({ ...base, phase: "calling", grokTalking: true, line: "that is funny" })).toBe("talking");
    expect(reactionFromLine("that is funny")?.clips).toEqual(["laugh"]);
  });

  it("keeps the body on the idle clip while listening", () => {
    expect(bodyEmote("talking")).toBe("talking");
    expect(bodyEmote("listening")).toBe("idle");
    expect(bodyEmote("thinking")).toBe("thinking");
    expect(bodyEmote("sleep")).toBe("sleep");
  });

  it("reacts to the words Jamie says", () => {
    expect(reactionFromLine("wow")?.clips).toEqual(["surprised"]);
    expect(reactionFromLine("I am confused")?.clips).toEqual(["confused"]);
    expect(reactionFromLine("")).toBeNull();
  });
});

describe("desk view", () => {
  it("shows the idle desk with the mic, and dozes to a sleeping badge", () => {
    expect(view()).toEqual({ badge: { id: "idle", label: "Idle" }, caption: null, avatarBotId: "popp-bot", face: "idle" });
    expect(view({ micTalking: true }).face).toBe("listening");
    expect(view({ reaction: "wave" }).face).toBe("wave");
    expect(view({ reaction: "wave", micTalking: true }).face).toBe("wave");

    const asleep = view({ dozing: true });
    expect(asleep.badge).toEqual({ id: "sleeping", label: "Sleeping" });
    expect(asleep.face).toBe("sleep");
    expect(view({ dozing: true, reaction: "wave", micTalking: true }).face).toBe("sleep");
  });

  it("shows a live call with who is talking, and a reaction wins", () => {
    expect(view({ status: "live" }).badge).toEqual({ id: "live", label: "Live" });
    expect(view({ status: "live" }).face).toBe("listening");
    expect(view({ status: "live", grokTalking: true }).face).toBe("talking");
    expect(view({ status: "live", grokTalking: true, reaction: "laugh" }).face).toBe("laugh");
    expect(view({ status: "live", dozing: true }).badge.id).toBe("live");
  });

  it("shows a muted call as muted, with the idle body unless a reaction plays", () => {
    const muted = view({ status: "muted", grokTalking: true, micTalking: true });
    expect(muted.badge).toEqual({ id: "muted", label: "Muted" });
    expect(muted.face).toBe("idle");
    expect(view({ status: "muted", reaction: "happy" }).face).toBe("happy");
  });

  it("thinks and captions while a job runs", () => {
    const transfer = view({
      status: "live",
      job: { kind: "transfer", targetBotId: "homer", targetName: "Homer", step: "hang-up" },
      reaction: "wave",
    });
    expect(transfer.face).toBe("thinking");
    expect(transfer.caption).toBe("Transferring to Homer…");

    const wake = view({ job: { kind: "wake", targetName: "Homer", step: "start" }, dozing: true });
    expect(wake.face).toBe("thinking");
    expect(wake.caption).toBe("Calling Homer…");

    const unnamed = view({ job: { kind: "hangup", step: "click" } });
    expect(unnamed.face).toBe("thinking");
    expect(unnamed.caption).toBeNull();
  });

  it("uses the confirmed bot for the avatar, and Popp Bot when none is confirmed", () => {
    expect(view({ confirmedBotId: "homer" }).avatarBotId).toBe("homer");
    expect(view({ confirmedBotId: "" }).avatarBotId).toBe("popp-bot");
  });

  it("agrees with faceForCall on the shared rules", () => {
    expect(view({ status: "live", grokTalking: true }).face).toBe(
      faceForCall({ phase: "calling", connecting: false, grokTalking: true, micTalking: false, dozing: false }),
    );
    expect(view({ status: "live" }).face).toBe(
      faceForCall({ phase: "calling", connecting: false, grokTalking: false, micTalking: false, dozing: false }),
    );
    expect(view({ micTalking: true }).face).toBe(
      faceForCall({ phase: "idle", connecting: false, grokTalking: false, micTalking: true, dozing: false }),
    );
    expect(view({ dozing: true }).face).toBe(
      faceForCall({ phase: "idle", connecting: false, grokTalking: false, micTalking: false, dozing: true }),
    );
    expect(view({ job: { kind: "transfer", step: "x" } }).face).toBe(
      faceForCall({ phase: "transferring", connecting: false, grokTalking: false, micTalking: false, dozing: false }),
    );
  });
});

describe("avatar", () => {
  it("starts on Popp Bot unless told otherwise", () => {
    expect(initialAvatarBinding()).toEqual({ confirmedBotId: "popp-bot" });
    expect(initialAvatarBinding("homer")).toEqual({ confirmedBotId: "homer" });
  });

  it("follows a verified job, a manual pick, or the return to idle, and nothing else", () => {
    const start = initialAvatarBinding();
    const homer = nextAvatarBinding(start, { type: "job-verified", botId: "homer" });
    expect(homer).toEqual({ confirmedBotId: "homer" });
    expect(nextAvatarBinding(homer, { type: "job-verified", botId: "homer" })).toBe(homer);
    expect(nextAvatarBinding(homer, { type: "job-verified", botId: "" })).toBe(homer);
    expect(nextAvatarBinding(homer, { type: "manual-select", botId: "marge" })).toEqual({ confirmedBotId: "marge" });
    expect(nextAvatarBinding(homer, { type: "status-idle" })).toEqual({ confirmedBotId: "popp-bot" });
    expect(nextAvatarBinding(homer, { type: "status-idle", defaultBotId: "marge" })).toEqual({ confirmedBotId: "marge" });
    expect(nextAvatarBinding(start, { type: "status-idle" })).toBe(start);
  });

  it("swaps to the roster portrait and falls back to Popp Bot", () => {
    const portraits = { homer: "/homer.jpg", "popp-bot": "/popp.jpg" };
    expect(transferredAvatar("homer", portraits, portraits["popp-bot"])).toEqual({ src: "/homer.jpg", source: "roster" });
    expect(transferredAvatar("missing", portraits, portraits["popp-bot"])).toEqual({ src: "/popp.jpg", source: "fallback" });
  });

  it("reads a live window label only when exactly one bot is named", () => {
    expect(liveBotFromLabels(["Homer"], [])).toBe("homer");
    expect(liveBotFromLabels([], ["Marge"])).toBe("marge");
    expect(liveBotFromLabels(["Homer"], ["Marge"])).toBe("homer");
    expect(liveBotFromLabels(["Homer", "Marge"], [])).toBeNull();
    expect(liveBotFromLabels(["PoppBot"], [])).toBeNull();
    expect(liveBotFromLabels([], [])).toBeNull();
  });
});

describe("call volume", () => {
  it("never goes above 100%", () => {
    expect(CALL_VOLUME_MAX).toBe(1);
    expect(CALL_VOLUME_DEFAULT).toBe(1);
    expect(callSessionLevel(0.5)).toBe(0.5);
    expect(callSessionLevel(0)).toBe(0);
    expect(callSessionLevel(2)).toBe(1);
    expect(callSessionLevel(-1)).toBe(0);
    expect(callSessionLevel(Number.NaN)).toBe(1);
    expect(callSessionLevel(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it("boosts only a session that sits below full level and below the target", () => {
    expect(shouldBoostVolume(0.42)).toBe(true);
    expect(shouldBoostVolume(0)).toBe(true);
    expect(shouldBoostVolume(0.989)).toBe(true);
    expect(shouldBoostVolume(0.99)).toBe(false);
    expect(shouldBoostVolume(1)).toBe(false);
    expect(shouldBoostVolume(Number.NaN)).toBe(false);
    expect(shouldBoostVolume(-0.2)).toBe(false);
    expect(shouldBoostVolume(0.5, 0.4)).toBe(false);
    expect(shouldBoostVolume(0.5, 0.5)).toBe(false);
    expect(shouldBoostVolume(0.5, 0.8)).toBe(true);
    expect(shouldBoostVolume(0.5, 2)).toBe(true);
    expect(shouldBoostVolume(0.5, Number.NaN)).toBe(true);
  });

  it("writes one clear log line with levels clamped to 0..100%", () => {
    expect(formatVolumeResult(0.42, 1)).toBe("call volume 42% -> 100%");
    expect(formatVolumeResult(0.5, 2)).toBe("call volume 50% -> 100%");
    expect(formatVolumeResult(-0.5, 1)).toBe("call volume 0% -> 100%");
    expect(formatVolumeResult(Number.NaN, 0.5)).toBe("call volume unknown -> 50%");
  });

  it("explains that the limit is Windows' own and the master volume is untouched", () => {
    expect(CALL_VOLUME_NOTE).toContain("ISimpleAudioVolume");
    expect(CALL_VOLUME_NOTE).toContain("100%");
    expect(CALL_VOLUME_NOTE).toContain("does not change the speaker master volume");
  });
});
