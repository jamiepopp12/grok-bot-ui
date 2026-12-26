import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { idlePoppWake, scorePoppWake, segmentIsQuiet, segmentRms, SEGMENT_RMS_MIN } from "../src/bots/popp-wake";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const secretary = readFileSync(resolve(ROOT, "src/renderer/useSecretary.ts"), "utf8");
const mainSrc = readFileSync(resolve(ROOT, "src/main/main.ts"), "utf8");

/** Text after the marker up to the next declaration at the same or a lower indent. */
function body(source: string, marker: RegExp, indent: number): string {
  const found = marker.exec(source);
  expect(found, `missing ${marker}`).not.toBeNull();
  const rest = source.slice((found?.index ?? 0) + (found?.[0].length ?? 0));
  const next = rest.search(new RegExp(`\\n {0,${indent}}(?:const|let|function|export) `));
  return next < 0 ? rest : rest.slice(0, next);
}

describe("fix35 idlePoppWake", () => {
  it.each(["Popp Bot", "Hey Popp Bot", "Popp Bot, are you there?", "Okay Popp Bot", "Popp Bot, Popp Bot", "Hey there Popp Bot"])("wakes on %j", (text) => {
    expect(idlePoppWake(text).matched).toBe(true);
  });
  it.each(["Also now it's showing Popp Bot", "Jump button to end in chat. Popp Bot doesn't recognize that", "Are you there, Popp Bot?"])("does not wake on %j", (text) => {
    expect(idlePoppWake(text).matched).toBe(false);
  });
  it("leaves the loose scorePoppWake matcher unchanged", () => {
    expect(scorePoppWake("Also now it's showing Popp Bot").matched).toBe(true);
  });
});

describe("fix35 quiet segments", () => {
  it("segmentIsQuiet follows amplitude", () => {
    const quiet = new Float32Array(1600).fill(0.005);
    const speech = new Float32Array(1600).fill(0.2);
    expect(SEGMENT_RMS_MIN).toBe(0.03);
    expect(segmentRms(quiet)).toBeLessThan(SEGMENT_RMS_MIN);
    expect(segmentIsQuiet(quiet)).toBe(true);
    expect(segmentIsQuiet(speech)).toBe(false);
  });
  it("idle partial path takes a quiet flag and never wakes on quiet", () => {
    expect(secretary).toContain("const handlePartialText = (utteranceId: string, text: string, quiet = false) =>");
    const partial = body(secretary, /const handlePartialText = /, 2);
    expect(partial).toContain("quiet ? null : idlePoppWake(text, wakeTuneFrom(settingsRef.current))");
  });
  it("idle final path drops a quiet wake", () => {
    expect(secretary).toContain("const handleFinalText = async (utteranceId: string, text: string, rms?: number) =>");
    const final = body(secretary, /const handleFinalText = /, 2);
    expect(final).toContain("const quiet = rms !== undefined && rms < SEGMENT_RMS_MIN;");
    expect(final).toContain("addr.matched && quiet");
    expect(final).toContain("wake dropped quiet");
  });
  it("mic path computes quiet and rms from the pcm", () => {
    expect(secretary).toContain("const quiet = segmentIsQuiet(pcm);");
    expect(secretary).toContain("handlePartialText(utteranceId, text, quiet)");
    expect(secretary).toContain("handleFinalText(utteranceId, text, segmentRms(pcm))");
  });
  it("probe reads an optional rms and treats low rms as quiet", () => {
    expect(secretary).toContain('typeof probeRms === "number" && Number.isFinite(probeRms)');
    expect(secretary).toContain("handlePartialText(utteranceId, text, rms !== undefined && rms < SEGMENT_RMS_MIN)");
    expect(secretary).toContain("endProbeUtterance(utteranceId, text, rms)");
  });
});

describe("fix35 whisper prompt", () => {
  it("drops the misheard-name list from the sidecar prompt", () => {
    expect(mainSrc).toContain("GROK_UI_WHISPER_PROMPT: sidecarPrompt().slice(0, 800)");
    expect(mainSrc).not.toContain("hop bot, up bot, papa bot, pot bot");
  });
});

describe("fix35 idle wake paths", () => {
  it("partial, final and probe idle wakes use idlePoppWake", () => {
    expect(body(secretary, /const handlePartialText = /, 2)).toContain("idlePoppWake(");
    expect(body(secretary, /const handleFinalText = /, 2)).toContain("idlePoppWake(");
    const probe = body(secretary, /const endProbeUtterance = /, 4);
    expect(probe).toContain("idlePoppWake(text, wakeTuneFrom(settingsRef.current)).matched) void handleFinalText(utteranceId, text, rms)");
  });
  it("liveCallCommand still uses poppAddress", () => {
    expect(body(secretary, /(?:const|function) liveCallCommand\b/, 2)).toContain("poppAddress(");
  });
});

describe("fix35 wake log lines", () => {
  it("include score and text", () => {
    expect(secretary).toContain("wake phrase heard (partial) score=${addr.score.toFixed(2)} text=${text.slice(0, 70)}");
    expect(secretary).toContain("wake phrase heard score=${addr.score.toFixed(2)} text=${text.slice(0, 70)}");
  });
});
