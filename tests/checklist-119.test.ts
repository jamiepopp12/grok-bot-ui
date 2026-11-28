import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { UNKNOWN_END_STREAK, applyCallProbe, claimPoll, interpretCallButtons, releasePoll, transferClickAllowed } from "../src/bots/call-watch";
import { decideTransfer, transferOfferInReply } from "../src/bots/desk-route";
import { planUtterance } from "../src/bots/turn-route";
import { applyGpuFlags, GPU_FLAGS } from "../src/core/gpu";
import { ttsProvidersToTry } from "../src/core/providers";
import { defaultSettings, parseSettings } from "../src/core/settings";
import { earlySpeech } from "../src/core/speech";
import { mp3SecondsAt128k } from "../src/core/xai";
import { migrateVoice1019 } from "../src/main/persona-migrate";

const TALK = "Okay, so we gotta work on that, but I'll talk to Comic Book Guy.";
const OLD_TRANSFER = "Transfer function. We're gonna transfer me to Comic Book Guy.";

describe("1.0.19 call and transfer", () => {
  it("treats Hang up as a live call even when Popp Bot did not start it", () => {
    expect(interpretCallButtons(["Hang up", "Mute", "Show transcript"])).toBe("live");
    const found = applyCallProbe(false, { sawLive: false, idleStreak: 0, startedAt: 0 }, "live", 1_000);
    expect(found.event).toBe("detected");
    expect(found.onCall).toBe(true);
    const still = applyCallProbe(true, found.watch, "idle", 4_000);
    expect(still.event).toBe("none");
    const ended = applyCallProbe(true, still.watch, "idle", 7_000);
    expect(ended.event).toBe("ended");
    expect(ended.reason).toBe("controls-gone");
    expect(transferClickAllowed("live")).toBe(false);
    expect(transferClickAllowed("idle")).toBe(true);
  });

  it("ends a call after repeated unknown probes and skips an overlapping poll", () => {
    let watch = { sawLive: true, idleStreak: 0, unknownStreak: 0, startedAt: 0 };
    for (let i = 1; i < UNKNOWN_END_STREAK; i++) {
      const step = applyCallProbe(true, watch, "unknown", i * 1000);
      expect(step.event).toBe("none");
      expect(step.onCall).toBe(true);
      watch = step.watch;
    }
    const ended = applyCallProbe(true, watch, "unknown", 9000);
    expect(ended.event).toBe("ended");
    expect(ended.reason).toBe("unknown-streak");
    expect(ended.onCall).toBe(false);
    expect(applyCallProbe(false, ended.watch, "unknown", 10000).event).toBe("none");
    const gate = { busy: false };
    expect(claimPoll(gate)).toBe(true);
    expect(claimPoll(gate)).toBe(false);
    releasePoll(gate);
    expect(claimPoll(gate)).toBe(true);
  });

  it("catches talk-to in the middle and a yes to a pending offer", () => {
    const mid = decideTransfer(TALK);
    expect(mid.kind).toBe("transfer");
    if (mid.kind === "transfer") expect(mid.botId).toBe("comic-book-guy");
    const started = decideTransfer(OLD_TRANSFER);
    expect(started.kind).toBe("transfer");
    expect(decideTransfer("I read a comic book").kind).toBe("none");
    expect(planUtterance(TALK, { onCall: false, asleep: false }).type).toBe("transfer");
    expect(planUtterance(TALK, { onCall: true, asleep: false }).type).toBe("ignore");
    const pending = { id: "comic-book-guy", name: "Comic Book Guy" };
    const yes = planUtterance("yes", { onCall: false, asleep: false, pending });
    expect(yes).toMatchObject({ type: "transfer", botId: "comic-book-guy" });
    const offer = transferOfferInReply("Shall I transfer you to Comic Book Guy again?");
    expect(offer).toMatchObject({ id: "comic-book-guy", commit: false });
    const commit = transferOfferInReply("I'm transferring you to Comic Book Guy now, Jamie.");
    expect(commit).toMatchObject({ id: "comic-book-guy", commit: true });
  });
});

describe("1.0.19 voice and settings", () => {
  it("speaks with xAI only and keeps an old Windows voice from crashing the file", () => {
    expect(ttsProvidersToTry({ preference: "offline", voiceMode: "popp" })).toEqual(["xai"]);
    expect(ttsProvidersToTry({ preference: "xai", voiceMode: "popp" })).not.toContain("offline");
    expect(defaultSettings().ttsProvider).toBe("xai");
    const saved = parseSettings({ poppVoice: "Microsoft David", ttsProvider: "offline", unknownKey: true });
    expect(saved.poppVoice).toBe("Microsoft David");
    expect(migrateVoice1019({ voiceLocked1019: false })).toMatchObject({ poppVoice: "", ttsProvider: "xai", changed: true });
    expect(migrateVoice1019({ voiceLocked1019: true }).changed).toBe(false);
  });

  it("does not render the circled settings controls", () => {
    const source = readFileSync(new URL("../src/renderer/components/SettingsDialog.tsx", import.meta.url), "utf8");
    expect(source).not.toContain("Local Grok voice. Supreme Leader is a transfer, not this assistant.");
    expect(source).not.toContain("Auto · Guy, Christopher, Ryan, then David. Cloud voice is Leo.");
    expect(source).not.toContain("Automatic: xAI, then ElevenLabs, then offline");
    expect(source).not.toContain('id="popp-voice"');
    expect(source).not.toContain('id="voice-provider"');
    expect(source).not.toMatch(/Windows voice|Spoken with|Offline Windows voice|listVoices/);
    expect(source).toContain("Voice sheen");
    expect(source).toContain("Voice volume");
    expect(source).toContain("Test voice");
    expect(source).toContain('id="xai-key"');
    expect(source).toContain('value={xai}');
  });
});

describe("1.0.19 first audio and gpu", () => {
  it("can speak before the reply has a period", () => {
    const partial = "I checked the printer and it looks ready for you now";
    expect(earlySpeech(partial).split(/\s+/).length).toBe(8);
    expect(earlySpeech("On it.")).toBe("On it.");
  });

  it("treats a 135552 byte mp3 as a full 8.5 second xAI body", () => {
    expect(mp3SecondsAt128k(135552)).toBeCloseTo(8.472, 2);
    const source = readFileSync(new URL("../src/core/xai.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\.slice\(0,\s*135552\)|byteLength > 135552/);
  });

  it("asks Chromium for the discrete GPU and does not turn acceleration off", () => {
    const flags: string[] = [];
    applyGpuFlags((flag) => flags.push(flag));
    expect(flags).toEqual([...GPU_FLAGS]);
    const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    expect(main).toContain("applyGpuFlags");
    expect(main).not.toMatch(/disableHardwareAcceleration|disable-gpu/);
  });
});
