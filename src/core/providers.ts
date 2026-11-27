import type { SttBackend, SttPreference, TtsPreference, TtsProviderId } from "./types";

export interface TtsChoice {
  provider: TtsProviderId;
  reason: string;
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
  if (input.preference === "browser") {
    return { backend: "browser", reason: "Local Whisper in the app." };
  }
  if (input.preference === "sidecar") {
    if (input.sidecarReady) {
      return { backend: "sidecar", reason: "faster-whisper sidecar." };
    }
    return { backend: "browser", reason: "faster-whisper is not installed. Using local Whisper." };
  }
  if (input.sidecarReady) {
    return {
      backend: "sidecar",
      reason: "faster-whisper is installed and will use the NVIDIA GPU when CUDA is available.",
    };
  }
  return {
    backend: "browser",
    reason: "Local Whisper model inside the app. Install faster-whisper later for the GPU path.",
  };
}
