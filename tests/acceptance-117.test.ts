import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOCAL_TURN_WAIT_MS, listenExpired, planUtterance, touchListen, type ListenClock } from "../src/bots/turn-route";
import { tuneWakeFromTakes } from "../src/bots/speaker";
import { describeGpu } from "../src/core/gpu";
import { XAI_DEFAULT_VOICE, XAI_STT_URL, XAI_TTS_URL } from "../src/core/types";
import { buildXaiTtsRequest } from "../src/core/xai";
import { s16leToWav } from "../src/core/wav";

/**
 * Scripted conversation. Transcripts stand in for audio. xAI and UIA are not called.
 * The local wait after a transcript is what used to hide the 10 second gap.
 */
describe("1.0.17 scripted desk", () => {
  const steps: { line: string; onCall: boolean; asleep: boolean; expect: string }[] = [
    { line: "Hey Popp Bot", onCall: false, asleep: true, expect: "ack" },
    { line: "What's the weather like?", onCall: false, asleep: false, expect: "talk" },
    { line: "Remind me to check the printer", onCall: false, asleep: false, expect: "talk" },
    { line: "Hey Popp Bot, transfer me to Comic Book Guy", onCall: false, asleep: false, expect: "transfer" },
    { line: "transfer me to Frink", onCall: false, asleep: false, expect: "transfer" },
    { line: "how is the weather over there", onCall: true, asleep: false, expect: "ignore" },
    { line: "bye", onCall: true, asleep: false, expect: "hangup" },
  ];

  it("follows the script with no local wait after the transcript", () => {
    expect(LOCAL_TURN_WAIT_MS).toBe(0);
    const results = steps.map((step) => planUtterance(step.line, { onCall: step.onCall, asleep: step.asleep }));
    expect(results.map((plan) => plan.type)).toEqual(steps.map((step) => step.expect));
    const comic = results[3];
    const frink = results[4];
    if (comic.type === "transfer") expect(comic.botId).toBe("comic-book-guy");
    if (frink.type === "transfer") expect(frink.botId).toBe("frink");
    const typed = planUtterance("transfer me to Comic Book Guy", { onCall: false, asleep: false });
    expect(typed.type).toBe("transfer");
    if (typed.type === "transfer") expect(typed.botId).toBe("comic-book-guy");
  });

  it("keeps the session awake for 60 seconds and restarts on speech", () => {
    let clock: ListenClock = { awake: false, lastSpeechAt: 0 };
    clock = touchListen(clock, 0, true);
    expect(listenExpired(clock, 59_000)).toBe(false);
    expect(listenExpired(clock, 60_000)).toBe(true);
    clock = touchListen(clock, 50_000, true);
    expect(listenExpired(clock, 109_000)).toBe(false);
    expect(listenExpired(clock, 110_000)).toBe(true);
  });

  it("saves wake variants from a Grok transcript and does not install a speaker model", () => {
    const tune = tuneWakeFromTakes(["Hey Popp Bot"]);
    expect(tune.trained).toBe(true);
    expect(tune.variants.length).toBeGreaterThan(0);
  });

  it("points speech at the documented Grok endpoints and the default voice", () => {
    expect(XAI_STT_URL).toBe("https://api.x.ai/v1/stt");
    expect(XAI_TTS_URL).toBe("https://api.x.ai/v1/tts");
    expect(XAI_DEFAULT_VOICE).toBe("eve");
    expect(buildXaiTtsRequest({ text: "Yeah?", voiceId: XAI_DEFAULT_VOICE, speed: 1 }).body.voice_id).toBe("eve");
    const wav = s16leToWav(new Uint8Array([0, 0, 0, 0]));
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe("RIFF");
  });
});

describe("graphics status", () => {
  it("names the discrete GPU when Chromium reports it", () => {
    const report = describeGpu(
      { gpu_compositing: "enabled", webgl: "enabled", rasterization: "enabled", video_decode: "enabled" },
      { auxAttributes: { glRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Ti Direct3D11)" } },
    );
    expect(report.software).toBe(false);
    expect(report.line).toBe("Graphics: NVIDIA RTX 3050 Ti, hardware");
  });

  it("flags software fallback and an Intel-only renderer", () => {
    const software = describeGpu(
      { gpu_compositing: "disabled_software", webgl: "enabled", rasterization: "enabled", video_decode: "enabled" },
      { auxAttributes: { glRenderer: "Google SwiftShader" } },
    );
    expect(software.software).toBe(true);
    expect(software.line).toContain("software fallback");
    const intel = describeGpu(
      { gpu_compositing: "enabled", webgl: "enabled", rasterization: "enabled", video_decode: "enabled" },
      { auxAttributes: { glRenderer: "ANGLE (Intel, Intel(R) UHD Graphics)" } },
    );
    expect(intel.software).toBe(true);
  });
});

describe("settings copy and recognizers", () => {
  it("keeps revision notes out of the settings screen", () => {
    const source = readFileSync(new URL("../src/renderer/components/SettingsDialog.tsx", import.meta.url), "utf8");
    expect(source).not.toMatch(/revision/i);
    expect(source).not.toMatch(/new in/i);
    expect(source).not.toMatch(/percent over/i);
    expect(source).not.toMatch(/1\.0\.(9|1[0-6])/);
  });

  it("does not import a Windows recognizer or the in-app whisper worker", () => {
    const desk = readFileSync(new URL("../src/renderer/useDesk.ts", import.meta.url), "utf8");
    const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    const joined = `${desk}\n${main}`;
    expect(joined).not.toMatch(/SpeechRecognition|webkitSpeechRecognition|System\.Speech|Windows\.Media\.SpeechRecognition/);
    expect(desk).not.toMatch(/WhisperClient/);
    expect(main).not.toMatch(/disableHardwareAcceleration|disable-gpu/);
  });
});
