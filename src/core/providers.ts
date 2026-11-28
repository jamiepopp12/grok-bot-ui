import type { SttBackend, SttPreference, TtsPreference, TtsProviderId } from "./types";

export interface TtsChoice {
  provider: TtsProviderId;
  reason: string;
}

/** Popp Bot tries xAI only. Other preferences no longer fall through to Windows speech. */
export function ttsProvidersToTry(input: {
  preference: TtsPreference;
  voiceMode?: "popp" | "legacy";
}): Array<"xai" | "elevenlabs" | "offline"> {
  if (input.voiceMode === "popp" || input.preference === "xai") return ["xai"];
  if (input.preference === "elevenlabs") return ["elevenlabs", "xai"];
  if (input.preference === "offline") return ["offline"];
  return ["xai", "elevenlabs"];
}

export function chooseTtsProvider(input: {
  preference: TtsPreference;
  hasXaiKey: boolean;
  hasElevenKey: boolean;
  hasElevenVoice: boolean;
}): TtsChoice {
  const elevenReady = input.hasElevenKey && input.hasElevenVoice;
  if (input.preference === "xai") {
    if (input.hasXaiKey) return { provider: "xai", reason: "xAI speech selected." };
    if (elevenReady) {
      return { provider: "elevenlabs", reason: "xAI key missing, using ElevenLabs." };
    }
    return { provider: "offline", reason: "xAI key missing, using the offline voice." };
  }
  if (input.preference === "elevenlabs") {
    if (elevenReady) return { provider: "elevenlabs", reason: "ElevenLabs voice selected." };
    if (input.hasXaiKey) {
      return { provider: "xai", reason: "ElevenLabs is not configured, using xAI speech." };
    }
    return { provider: "offline", reason: "No cloud voice is configured." };
  }
  if (input.preference === "offline") {
    return { provider: "offline", reason: "Offline voice selected." };
  }
  if (input.hasXaiKey) {
    return {
      provider: "xai",
      reason: "xAI speech is available on the same key as Grok.",
    };
  }
  if (elevenReady) return { provider: "elevenlabs", reason: "Using the ElevenLabs voice." };
  return { provider: "offline", reason: "No cloud key yet. Using the offline voice." };
}

export interface SttChoice {
  backend: SttBackend;
  reason: string;
}

export function chooseSttBackend(input: {
  preference: SttPreference;
  sidecarReady: boolean;
}): SttChoice {
  if (input.preference === "sidecar" && input.sidecarReady) {
    return { backend: "sidecar", reason: "faster-whisper sidecar is on. It is off unless you choose it." };
  }
  return { backend: "xai", reason: "Grok speech to text. The local gate only sends speech." };
}
