import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POPP_LIMIT, audioLevels, migrateVoiceVolume, renderPlayback } from "../src/core/popp-voice";
import { defaultSettings } from "../src/core/settings";
import { transferredAvatar } from "../src/secretary/avatar";
import { bodyEmote, faceForCall, reactionFromLine } from "../src/secretary/call-emote";
import { dozeDue, sleepKeepsListening } from "../src/secretary/doze";
import { listeningStaysActive } from "../src/secretary/race";

describe("doze, call faces, avatar, and full volume", () => {
  it("dozes after the idle window and still listens", () => {
    expect(defaultSettings().dozeAfterSec).toBe(150);
    expect(dozeDue(0, 149_000, 150, "idle")).toBe(false);
    expect(dozeDue(0, 150_000, 150, "idle")).toBe(true);
    expect(dozeDue(0, 150_000, 150, "calling")).toBe(false);
    expect(dozeDue(0, 10_000, 0, "idle")).toBe(false);
    for (const phase of ["idle", "waking", "calling", "transferring", "hanging-up"]) {
      expect(sleepKeepsListening(phase)).toBe(true);
      expect(listeningStaysActive(phase)).toBe(true);
    }
  });

  it("drives call emotes from the call, the speaker meter, and the heard line", () => {
    expect(faceForCall({ phase: "calling", connecting: false, grokTalking: true, micTalking: false, line: "", dozing: false })).toBe("talking");
    expect(bodyEmote("talking")).toBe("talking");
    expect(bodyEmote("listening")).toBe("idle");
    expect(bodyEmote("thinking")).toBe("thinking");
    expect(faceForCall({ phase: "calling", connecting: false, grokTalking: false, micTalking: true, line: "", dozing: false })).toBe("listening");
    expect(faceForCall({ phase: "transferring", connecting: true, grokTalking: false, micTalking: false, line: "", dozing: false })).toBe("thinking");
    expect(faceForCall({ phase: "calling", connecting: false, grokTalking: true, micTalking: false, line: "that is funny", dozing: false })).toBe("laugh");
    expect(reactionFromLine("wow")?.clips).toEqual(["surprised"]);
    expect(reactionFromLine("I am confused")?.clips).toEqual(["confused"]);
    expect(faceForCall({ phase: "idle", connecting: false, grokTalking: false, micTalking: false, line: "", dozing: true })).toBe("sleep");
  });

  it("swaps to the roster portrait and falls back to Popp Bot", () => {
    const portraits = { homer: "/homer.jpg", "popp-bot": "/popp.jpg" };
    expect(transferredAvatar("homer", portraits, portraits["popp-bot"])).toEqual({ src: "/homer.jpg", source: "roster" });
    expect(transferredAvatar("missing", portraits, portraits["popp-bot"])).toEqual({ src: "/popp.jpg", source: "fallback" });
  });

  it("normalizes quiet speech up to the limiter without going past it", () => {
    const quiet = new Float32Array(1000).fill(0.2);
    const before = audioLevels(quiet);
    const old = audioLevels(Float32Array.from(quiet, (sample) => sample * 2));
    const rendered = renderPlayback(quiet, 1);
    expect(migrateVoiceVolume(2)).toBe(1);
    expect(defaultSettings().voiceVolume).toBe(1);
    expect(before.peak).toBeCloseTo(0.2, 5);
    expect(old.peak).toBeCloseTo(0.4, 5);
    expect(rendered.after.peak).toBeGreaterThan(old.peak);
    expect(rendered.after.peak).toBeLessThanOrEqual(POPP_LIMIT + 1e-6);
    const report = {
      beforePeak: before.peak,
      beforeRms: before.rms,
      oldGainPeak: old.peak,
      oldGainRms: old.rms,
      afterPeak: rendered.after.peak,
      afterRms: rendered.after.rms,
    };
    try {
      mkdirSync("/opt/cursor/artifacts", { recursive: true });
      writeFileSync("/opt/cursor/artifacts/popbot-235-levels.json", JSON.stringify(report, null, 2));
    } catch {
      // The assertions above are the contract.
    }
    expect(report.afterPeak).toBeGreaterThan(report.oldGainPeak);
  });
});
