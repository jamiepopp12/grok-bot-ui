import { CancelledError, DeskError, isAbortError } from "./errors";
import { sanitizeProviderError } from "./sse";
import { ELEVEN_TTS_URL, ELEVEN_USER_URL } from "./types";

export function buildElevenRequest(input: {
  text: string;
  voiceId: string;
  modelId: string;
  speed: number;
}): { url: string; body: Record<string, unknown> } {
  const voice = encodeURIComponent(input.voiceId.trim());
  return {
    url: `${ELEVEN_TTS_URL}/${voice}?output_format=mp3_44100_128`,
    body: {
      text: input.text,
      model_id: input.modelId || "eleven_flash_v2_5",
      voice_settings: {
        stability: 0.32,
        similarity_boost: 0.75,
        style: 0.55,
        speed: Math.min(1.2, Math.max(0.7, input.speed)),
      },
    },
  };
}

export async function testElevenKey(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  if (!apiKey.trim()) return { ok: false, message: "Paste an ElevenLabs key, or leave it blank." };
  try {
    const response = await fetchImpl(ELEVEN_USER_URL, {
      headers: { "xi-api-key": apiKey.trim() },
    });
    if (response.ok) return { ok: true, message: "ElevenLabs key accepted." };
    if (response.status === 401) return { ok: false, message: "ElevenLabs rejected that key." };
    const body = sanitizeProviderError(await response.text().catch(() => ""));
    return { ok: false, message: body || `ElevenLabs returned ${response.status}.` };
  } catch {
    return { ok: false, message: "Could not reach ElevenLabs." };
  }
}

export async function synthesizeEleven(input: {
  apiKey: string;
  text: string;
  voiceId: string;
  modelId: string;
  speed: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<Uint8Array> {
  if (!input.voiceId.trim()) {
    throw new DeskError("Add an ElevenLabs voice id to this character first.", "eleven");
  }
  const request = buildElevenRequest(input);
  const fetchImpl = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(request.url, {
      method: "POST",
      signal: input.signal,
      headers: {
        "xi-api-key": input.apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify(request.body),
    });
  } catch (error) {
    if (isAbortError(error) || input.signal?.aborted) throw new CancelledError();
    throw new DeskError("Could not reach ElevenLabs.", "network");
  }
  if (!response.ok) {
    const body = sanitizeProviderError(await response.text().catch(() => ""));
    throw new DeskError(body || `ElevenLabs returned ${response.status}.`, "eleven");
  }
  return new Uint8Array(await response.arrayBuffer());
}
