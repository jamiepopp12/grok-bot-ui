/** Model the packaged app loads for on-device speech. English-only. */
export const PACKAGED_WHISPER_MODEL = "Xenova/whisper-tiny.en";

/**
 * Hotword the sidecar passes as faster-whisper `initial_prompt`.
 * The packaged wasm path (transformers.js 4.x) accepts `prompt_ids` on the
 * generation config but does not apply them inside Whisper `generate()`,
 * so this build does not pass a prompt there. Passing `language` or `task`
 * throws on the English-only model.
 */
export const WHISPER_HOTWORD = "Supreme Leader";

export function isEnglishOnlyAsrModel(modelId: string): boolean {
  return /(?:^|[\\/])whisper-[^\\/]*\.en$/i.test(modelId);
}

/**
 * English-only Whisper checkpoints reject `task` and `language`.
 * Multilingual checkpoints still get both.
 */
export function whisperGenerateOptions(modelId: string): { language?: string; task?: string } {
  if (isEnglishOnlyAsrModel(modelId)) return {};
  return { language: "english", task: "transcribe" };
}

export function readAsrText(result: { text?: string } | Array<{ text?: string }>): string {
  const text = Array.isArray(result) ? result.map((part) => part.text ?? "").join(" ") : (result.text ?? "");
  return text.trim();
}

export type WhisperTranscriber = (
  audio: Float32Array,
  options: { language?: string; task?: string },
) => Promise<{ text?: string } | Array<{ text?: string }>>;

/** Same call the packaged worker makes after the model is loaded. */
export async function recognizeWithTranscriber(
  transcriber: WhisperTranscriber,
  pcm: Float32Array,
  modelId: string = PACKAGED_WHISPER_MODEL,
): Promise<string> {
  const result = await transcriber(pcm, whisperGenerateOptions(modelId));
  return readAsrText(result);
}
