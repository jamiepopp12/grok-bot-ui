import { CancelledError, DeskError, isAbortError } from "./errors";
import { contentFromChatChunk, iterateSseData, sanitizeProviderError } from "./sse";
import {
  XAI_CHAT_URL,
  XAI_MODELS_URL,
  XAI_STT_MODEL,
  XAI_STT_URL,
  XAI_TTS_URL,
  type ApiMessage,
  type ReasoningEffort,
} from "./types";

export interface ChatRequest {
  url: string;
  body: {
    model: string;
    messages: ApiMessage[];
    stream: true;
    reasoning_effort: ReasoningEffort;
  };
}

export function buildChatRequest(input: {
  model: string;
  messages: ApiMessage[];
  reasoningEffort: ReasoningEffort;
}): ChatRequest {
  return {
    url: XAI_CHAT_URL,
    body: {
      model: input.model,
      messages: input.messages,
      stream: true,
      reasoning_effort: input.reasoningEffort,
    },
  };
}

export interface TtsRequest {
  url: string;
  body: {
    text: string;
    voice_id: string;
    language: string;
    speed: number;
    text_normalization: boolean;
    output_format: { codec: "mp3"; sample_rate: number; bit_rate: number };
  };
}

export function buildXaiTtsRequest(input: {
  text: string;
  voiceId: string;
  speed: number;
}): TtsRequest {
  const speed = Math.min(1.5, Math.max(0.7, input.speed));
  const voice = input.voiceId.trim() || "eve";
  return {
    url: XAI_TTS_URL,
    body: {
      text: input.text,
      voice_id: voice,
      language: "en",
      speed,
      text_normalization: true,
      output_format: { codec: "mp3", sample_rate: 24000, bit_rate: 128000 },
    },
  };
}

async function readError(response: Response): Promise<string> {
  const body = sanitizeProviderError(await response.text().catch(() => ""));
  if (response.status === 401) return "The xAI key was rejected. Paste a fresh key from console.x.ai.";
  if (response.status === 429) return "xAI is rate limiting this key. Wait a moment and try again.";
  return body ? `xAI returned ${response.status}: ${body}` : `xAI returned ${response.status}.`;
}

export async function testXaiKey(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  if (!apiKey.trim()) return { ok: false, message: "Paste an xAI API key first." };
  try {
    const response = await fetchImpl(XAI_MODELS_URL, {
      headers: { Authorization: `Bearer ${apiKey.trim()}` },
    });
    if (response.ok) return { ok: true, message: "Key accepted. Grok can hear this desk." };
    return { ok: false, message: await readError(response) };
  } catch (error) {
    if (isAbortError(error)) return { ok: false, message: "The key check was cancelled." };
    return { ok: false, message: "Could not reach api.x.ai. Check the network and try again." };
  }
}

export async function streamXaiChat(input: {
  apiKey: string;
  model: string;
  messages: ApiMessage[];
  reasoningEffort: ReasoningEffort;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<AsyncGenerator<string>> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const request = buildChatRequest(input);
  let response: Response;
  try {
    response = await fetchImpl(request.url, {
      method: "POST",
      signal: input.signal,
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request.body),
    });
  } catch (error) {
    if (isAbortError(error) || input.signal?.aborted) throw new CancelledError();
    throw new DeskError("Could not reach api.x.ai.", "network");
  }
  if (!response.ok) throw new DeskError(await readError(response), "xai");
  if (!response.body) throw new DeskError("xAI returned an empty stream.", "xai");
  return readContent(response.body, input.signal);
}

async function* readContent(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  for await (const data of iterateSseData(stream, signal)) {
    const token = contentFromChatChunk(data);
    if (token) yield token;
  }
}

export async function synthesizeXaiSpeech(input: {
  apiKey: string;
  text: string;
  voiceId: string;
  speed: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<Uint8Array> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const request = buildXaiTtsRequest(input);
  let response: Response;
  try {
    response = await fetchImpl(request.url, {
      method: "POST",
      signal: input.signal,
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request.body),
    });
  } catch (error) {
    if (isAbortError(error) || input.signal?.aborted) throw new CancelledError();
    throw new DeskError("Could not reach xAI speech.", "network");
  }
  if (!response.ok) throw new DeskError(await readError(response), "xai-tts");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength) throw new DeskError("xAI speech returned silence.", "xai-tts");
  return bytes;
}

/**
 * 128 kb/s MP3 at 24 kHz uses 384-byte frames of 576 samples.
 * 135552 bytes is 353 frames, 8.472 seconds. That size is the whole xAI body.
 */
export function mp3SecondsAt128k(bytes: number): number {
  return (bytes / 384) * (576 / 24000);
}

/**
 * File transcription. Only a VAD speech clip is posted. Silence stays on this PC.
 * https://docs.x.ai/developers/model-capabilities/audio/speech-to-text
 * Streaming alternative, not used here: wss://api.x.ai/v1/stt
 */
export async function transcribeXaiSpeech(input: {
  apiKey: string;
  wav: Uint8Array;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const form = new FormData();
  form.append("model", XAI_STT_MODEL);
  form.append("language", "en");
  form.append("keyterm", "Popp Bot");
  form.append("keyterm", "Comic Book Guy");
  form.append("keyterm", "Frink");
  form.append("file", new Blob([input.wav.buffer as ArrayBuffer]), "turn.wav");
  let response: Response;
  try {
    response = await fetchImpl(XAI_STT_URL, {
      method: "POST",
      signal: input.signal,
      headers: { Authorization: `Bearer ${input.apiKey}` },
      body: form,
    });
  } catch (error) {
    if (isAbortError(error) || input.signal?.aborted) throw new CancelledError();
    throw new DeskError("Could not reach xAI speech to text.", "network");
  }
  if (!response.ok) throw new DeskError(await readError(response), "xai-stt");
  const payload = (await response.json()) as { text?: string };
  return (payload.text ?? "").trim();
}
