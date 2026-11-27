import type { ProgressInfo } from "@huggingface/transformers";
import {
  PACKAGED_WHISPER_MODEL,
  recognizeWithTranscriber,
  type WhisperTranscriber,
} from "../../stt/whisper";

self.onmessage = (event: MessageEvent<{ type: string; id?: number; pcm?: Float32Array }>) => {
  const message = event.data;
  void handle(message).catch((error: unknown) => {
    const text = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: "error", id: message.id, message: text });
  });
};

let transcriber: WhisperTranscriber | null = null;

async function handle(message: { type: string; id?: number; pcm?: Float32Array }): Promise<void> {
  if (message.type === "load") {
    const { pipeline, env } = await import("@huggingface/transformers");
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    const model = await pipeline("automatic-speech-recognition", PACKAGED_WHISPER_MODEL, {
      dtype: "q8",
      device: "wasm",
      progress_callback: (update: ProgressInfo) => {
        if (update.status !== "progress" && update.status !== "progress_total") return;
        const label = "file" in update ? update.file : "speech model";
        self.postMessage({
          type: "progress",
          ratio: Math.max(0, Math.min(1, update.progress / 100)),
          label,
        });
      },
    });
    transcriber = model as unknown as WhisperTranscriber;
    self.postMessage({ type: "ready" });
    return;
  }
  if (message.type === "transcribe") {
    if (!transcriber || !message.pcm || message.id === undefined) {
      throw new Error("Speech model is not ready yet.");
    }
    const text = await recognizeWithTranscriber(transcriber, message.pcm, PACKAGED_WHISPER_MODEL);
    self.postMessage({ type: "result", id: message.id, text });
  }
}
