export type Role = "system" | "user" | "assistant";

export interface ApiMessage {
  role: Role;
  content: string;
}

export interface ChatLine {
  role: "user" | "assistant";
  content: string;
}

export type TtsProviderId = "xai" | "elevenlabs" | "offline";
export type TtsPreference = "auto" | TtsProviderId;
export type SttBackend = "sidecar" | "browser";
export type SttPreference = "auto" | SttBackend;
export type WakeSensitivity = "strict" | "normal" | "loose";
export type ReasoningEffort = "low" | "medium" | "high" | "xhigh";

export interface VoiceSettings {
  provider: TtsPreference;
  xaiVoiceId: string;
  xaiSpeed: number;
  useSpeechTags: boolean;
  elevenLabsVoiceId: string;
  elevenLabsModel: string;
  offlinePitch: number;
  offlineRate: number;
  offlineVoiceHints: string[];
  designNotes: string;
}

export interface Character {
  id: string;
  name: string;
  enabled: boolean;
  wakePhrase: string;
  wakeThreshold: number;
  cooldownMs: number;
  tagline: string;
  personaPrompt: string;
  voice: VoiceSettings;
  accent: string;
  accentSecondary: string;
  emblem: EmblemId;
  maxSpokenSentences: number;
}

export type EmblemId = "crown-seal";

export type Phase =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "muted";

export interface SpeechToText {
  transcribe(pcm: Float32Array, sampleRate: number): Promise<string>;
}

export interface LlmClient {
  streamReply(messages: ApiMessage[], signal?: AbortSignal): AsyncIterable<string>;
}

export interface TextToSpeech {
  readonly provider: TtsProviderId;
  speak(
    text: string,
    opts?: { signal?: AbortSignal; onAmplitude?: (level: number) => void },
  ): Promise<void>;
}

export interface Settings {
  onboardingComplete: boolean;
  model: string;
  reasoningEffort: ReasoningEffort;
  ttsProvider: TtsPreference;
  sttBackend: SttPreference;
  wakeThreshold: number | null;
  /** Strict, Normal, or Loose. Loose is the out-of-the-box setting. */
  wakeSensitivity: WakeSensitivity;
  micDeviceId: string;
  speakerDeviceId: string;
  launchAtStartup: boolean;
  /** Generic electron-updater feed. Empty means updates stay off. */
  updateFeedUrl: string;
  /** Optional per-bot chat addresses. Empty until Jamie saves one. */
  botChatUrls: Record<string, string>;
  /** When on, a short xAI pass cleans dictation before it is sent. On by default. */
  polishTranscripts: boolean;
}

export const DEFAULT_MODEL = "grok-4.7";
export const XAI_CHAT_URL = "https://api.x.ai/v1/chat/completions";
export const XAI_MODELS_URL = "https://api.x.ai/v1/models";
export const XAI_TTS_URL = "https://api.x.ai/v1/tts";
export const ELEVEN_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";
export const ELEVEN_USER_URL = "https://api.elevenlabs.io/v1/user";

export const SECRET_NAMES = ["xai", "elevenlabs"] as const;
export type SecretName = (typeof SECRET_NAMES)[number];
