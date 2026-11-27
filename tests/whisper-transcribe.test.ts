import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resampleLinear } from "../src/audio/resample";
import {
  PACKAGED_WHISPER_MODEL,
  recognizeWithTranscriber,
  whisperGenerateOptions,
  type WhisperTranscriber,
} from "../src/stt/whisper";

function wavToFloat(file: string): { pcm: Float32Array; sampleRate: number } {
  const buf = readFileSync(file);
  if (buf.toString("ascii", 0, 4) !== "RIFF") throw new Error("sample is not a wav");
  let offset = 12;
  let sampleRate = 16_000;
  let data: Buffer | null = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "fmt ") sampleRate = buf.readUInt32LE(start + 4);
    if (id === "data") data = buf.subarray(start, start + size);
    offset = start + size + (size % 2);
  }
  if (!data) throw new Error("wav has no audio");
  const pcm = new Float32Array(data.length / 2);
  for (let i = 0; i < pcm.length; i++) pcm[i] = data.readInt16LE(i * 2) / 32_768;
  return { pcm, sampleRate };
}

describe("packaged whisper options", () => {
  it("omits task and language for the English-only model the app ships", async () => {
    expect(whisperGenerateOptions(PACKAGED_WHISPER_MODEL)).toEqual({});
    expect(whisperGenerateOptions("Xenova/whisper-tiny")).toEqual({
      language: "english",
      task: "transcribe",
    });
    let seen: { language?: string; task?: string } | undefined;
    const text = await recognizeWithTranscriber(
      async (_pcm, options) => {
        seen = options;
        return { text: "supreme leader" };
      },
      new Float32Array(1600),
      PACKAGED_WHISPER_MODEL,
    );
    expect(seen).toEqual({});
    expect(JSON.stringify(seen)).not.toContain("task");
    expect(JSON.stringify(seen)).not.toContain("language");
    expect(text).toBe("supreme leader");
  });

  it(
    "transcribes a real wav through the packaged recognition call",
    async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.allowLocalModels = false;
      const sample = wavToFloat(new URL("./fixtures/supreme-leader.wav", import.meta.url));
      const pcm = sample.sampleRate === 16_000 ? sample.pcm : resampleLinear(sample.pcm, sample.sampleRate, 16_000);
      const transcriber = (await pipeline("automatic-speech-recognition", PACKAGED_WHISPER_MODEL, {
        dtype: "q8",
      })) as unknown as WhisperTranscriber;
      const text = await recognizeWithTranscriber(transcriber, pcm, PACKAGED_WHISPER_MODEL);
      expect(text.length).toBeGreaterThan(0);
      expect(text.toLowerCase()).toMatch(/supreme|leader|suprem|leeder/);
    },
    180_000,
  );
});
