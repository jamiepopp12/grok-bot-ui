export type Role = "system" | "user" | "assistant";

export interface ApiMessage {
  role: Role;
  content: string;
}

export interface ChatLine {
  role: "user" | "assistant";
  content: string;
  /** Voice lines are hidden in the chat unless show voice transcript is on. */
  channel?: "voice" | "typed";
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
  /** Start synthesis immediately. The returned function plays that audio, so the next sentence can be requested while this one plays. */
  begin?(
    text: string,
    opts?: { signal?: AbortSignal; onAmplitude?: (level: number) => void },
  ): Promise<() => Promise<void>>;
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
  /** Off until Jamie asks the window to stay above other programs. */
  alwaysOnTop: boolean;
  /** On so the Grok Bot window cannot cover Popp Bot. A separate switch from Always on top. */
  stayAboveGrok: boolean;
  /** Off until Jamie wants a surprise emote during idle. */
  funEmotes: boolean;
  /** Generic electron-updater feed. Empty means updates stay off. */
  updateFeedUrl: string;
  /** Optional per-bot chat addresses. Empty until Jamie saves one. */
  botChatUrls: Record<string, string>;
  /** Optional xAI cleanup of a heard line. Off by default. The desk does not type into Grok Bot. */
  polishTranscripts: boolean;
  /** Shell-controlled browser on this PC. On by default. */
  botDeskEnabled: boolean;
  /** Read the visible Grok Bot window with UI Automation. Off by default. */
  mirrorChat: boolean;
  /** Small always-on-top window so the Grok Bot chat can sit beside the overlay. */
  compactMode: boolean;
  /** Kept so older settings files still load. The half-screen control is gone. */
  halfSide: "left" | "right" | "off";
  /** The chat under the avatar. Jamie can hide it; the choice is saved. */
  chatOpen: boolean;
  /** Hang up a Grok Bot call after this many quiet seconds. 10 to 120. Default 60. Not Popp Bot's listen window. */
  silenceSeconds: number;
  /** True after 2.0 moved a saved 30 second hang-up to the 60 second default once. */
  silenceDefault60: boolean;
  /** Popp Bot returns to the wake word after this many quiet seconds. 0 means the listen timeout is off. */
  listenSeconds: number;
  /** True after the one-time move from the old 30 second default to 60. */
  listenWindowExtended: boolean;
  /** True after 1.0.16 forced the listen window to 60 once. */
  listenForced60: boolean;
  /** Spoken lines in this chat. Off keeps them in desk.log only. */
  showVoiceTranscript: boolean;
  /** Personality layer. Off restores the 1.0.14 prompt. */
  personalityEnabled: boolean;
  personalityIntensity: "low" | "medium" | "high";
  /** End-of-turn silence. 700 to 900. Default 800. */
  turnGapMs: number;
  /** Comma-separated accessible names for the voice-call button. */
  callButtonNames: string;
  /** Comma-separated accessible names for Hang up. */
  hangupButtonNames: string;
  /** One transfer prefix per line. The name may follow it anywhere in the sentence. */
  transferPhrases: string;
  /** One hang-up phrase per line. The whole utterance must match. */
  hangupPhrases: string;
  /** Recorded when Jamie clicks the Call button once. */
  learnedCall: { name: string; automationId: string; controlType: string; path: string[] } | null;
  /** Recorded when Jamie clicks Hang up once. */
  learnedHangup: { name: string; automationId: string; controlType: string; path: string[] } | null;
  /** Empty uses the calm US male list. A name pins one installed voice. */
  poppVoice: string;
  /** Wet mix for the light sheen. 0 is dry. */
  roboticEffect: number;
  /** App volume after peak normalization. 1 is full clean level. It does not change Windows volume. */
  voiceVolume: number;
  /** Grok Bot audio-session level, 0 to 1. 1 is the WASAPI ceiling. */
  callVolume: number;
  /** Seconds before another spoken reaction. 15 to 20. Default 18. */
  reactionCooldownSec: number;
  /** Avatar walks the work area when nothing is being said. */
  roamAvatar: boolean;
  /** Keep the avatar in the settled spot. */
  roamPinned: boolean;
  /** Seconds with no speech, click, or call before the sleep emote. 0 keeps him awake. */
  dozeAfterSec: number;
  /** Seconds without Jamie's microphone speech during a live call before hang-up. 0 stays up. */
  callerQuietSec: number;
  /** Speak "Sending to…" with local SAPI when no call is up. */
  speakConfirmations: boolean;
  /** Recorded when Jamie clicks the chat box once. */
  learnedComposer: { name: string; automationId: string; controlType: string; path: string[] } | null;
  /** Recorded when Jamie clicks Send once. */
  learnedSend: { name: string; automationId: string; controlType: string; path: string[] } | null;
  messageBoxNames: string;
  sendButtonNames: string;
  /** Minutes before a meeting to show a heads-up. Default 10. */
  meetingLeadMin: number;
  /** Place name for the desk weather card. */
  weatherLabel: string;
  weatherLat: number;
  weatherLon: number;
  /** Empty uses %USERPROFILE%\OneDrive\Popp Bot Notes. */
  notesDir: string;
  /** Public OAuth client ids. Tokens are not stored here. */
  googleClientId: string;
  microsoftClientId: string;
  /** Empty until Jamie saves a list. The app then discovers Start-menu defaults. */
  launchers: OfficeLauncher[];
}

export interface OfficeLauncher {
  id: string;
  label: string;
  kind: "app" | "folder";
  target: string;
}

export const DEFAULT_MODEL = "grok-4.7";
export const XAI_CHAT_URL = "https://api.x.ai/v1/chat/completions";
export const XAI_MODELS_URL = "https://api.x.ai/v1/models";
export const XAI_TTS_URL = "https://api.x.ai/v1/tts";
export const ELEVEN_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";
export const ELEVEN_USER_URL = "https://api.elevenlabs.io/v1/user";

export const SECRET_NAMES = ["xai", "elevenlabs"] as const;
export type SecretName = (typeof SECRET_NAMES)[number];
