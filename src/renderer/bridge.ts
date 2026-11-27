import packageJson from "../../package.json";
import { parseCharacter } from "../core/characters";
import { testElevenKey } from "../core/elevenlabs";
import { offlineDeskReply } from "../core/preview";
import { parseSettings } from "../core/settings";
import { NEW_BOT_TEMPLATE } from "../core/template";
import type { ApiMessage, Character, ReasoningEffort, Settings, TtsPreference, VoiceSettings } from "../core/types";
import { testXaiKey } from "../core/xai";
import leaderJson from "../../public/characters/supreme-leader.json";

export interface SpeakResult {
  audioBase64?: string;
  mime?: string;
  browser?: boolean;
  provider?: string;
  error?: string;
}

export interface CharacterPayload {
  characters: Character[];
  errors: { source: string; message: string }[];
}

export interface DeskBridge {
  isDesktop: boolean;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
  secretStatus(): Promise<{ xai: boolean; elevenlabs: boolean }>;
  saveSecret(name: "xai" | "elevenlabs", value: string): Promise<void>;
  forgetSecrets(): Promise<void>;
  testXai(key: string): Promise<{ ok: boolean; message: string }>;
  testEleven(key: string): Promise<{ ok: boolean; message: string }>;
  listCharacters(): Promise<CharacterPayload>;
  streamChat(
    request: { messages: ApiMessage[]; model: string; reasoningEffort: ReasoningEffort },
    onToken: (token: string) => void,
  ): Promise<void>;
  cancelChat(): void;
  speak(request: { text: string; voice: VoiceSettings; preference: TtsPreference }): Promise<SpeakResult>;
  cancelSpeak(): void;
  sttStatus(): Promise<{ sidecarReady: boolean; device: string }>;
  transcribeSidecar(pcmB64: string): Promise<{ ok: boolean; text: string; error?: string }>;
  openCharactersFolder(): Promise<void>;
  setLaunchAtStartup(on: boolean): Promise<void>;
  windowControl(action: "minimize" | "close" | "fullscreen"): Promise<boolean>;
  openGrokBot(): Promise<{ ok: boolean; message: string }>;
  sendGrokPrompt(text: string): Promise<{ ok: boolean; message: string }>;
  appVersion(): Promise<string>;
  updateStatus(): Promise<UpdateStatus>;
  checkForUpdates(): Promise<UpdateStatus>;
  installUpdate(): Promise<void>;
  onUpdateStatus(onStatus: (status: UpdateStatus) => void): () => void;
}

export interface UpdateStatus {
  phase: "idle" | "checking" | "downloading" | "ready" | "none" | "error";
  currentVersion: string;
  version: string;
  message: string;
}

interface DesktopApi extends DeskBridge {
  isDesktop: true;
}

declare global {
  interface Window {
    desk?: DesktopApi;
  }
}

const SETTINGS_KEY = "supreme-leader-desk-settings";
const previewSecrets = new Map<string, string>();

function bundledCharacters(): CharacterPayload {
  return { characters: [parseCharacter(leaderJson, "supreme-leader.json")], errors: [] };
}

const previewBridge: DeskBridge = {
  isDesktop: false,
  async getSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return parseSettings(raw ? JSON.parse(raw) : {});
    } catch {
      return parseSettings({});
    }
  },
  async saveSettings(settings) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  },
  async secretStatus() {
    return { xai: previewSecrets.has("xai"), elevenlabs: previewSecrets.has("elevenlabs") };
  },
  async saveSecret(name, value) {
    if (!value.trim()) {
      previewSecrets.delete(name);
      return;
    }
    previewSecrets.set(name, value.trim());
  },
  async forgetSecrets() {
    previewSecrets.clear();
  },
  testXai: (key) => testXaiKey(key),
  testEleven: (key) => testElevenKey(key),
  async listCharacters() {
    try {
      const response = await fetch("./characters/supreme-leader.json");
      if (!response.ok) return bundledCharacters();
      return {
        characters: [parseCharacter(await response.json(), "supreme-leader.json")],
        errors: [],
      };
    } catch {
      return bundledCharacters();
    }
  },
  async streamChat(request, onToken) {
    const text = offlineDeskReply(request.messages.filter((message) => message.role === "user").at(-1)?.content ?? "");
    for (const token of text.split(/(\s+)/)) {
      if (!token) continue;
      onToken(token);
      await new Promise((resolve) => setTimeout(resolve, 18));
    }
  },
  cancelChat() {
    return;
  },
  async speak() {
    return { browser: true, provider: "offline" };
  },
  cancelSpeak() {
    return;
  },
  async sttStatus() {
    return { sidecarReady: false, device: "browser" };
  },
  async transcribeSidecar() {
    return { ok: false, text: "", error: "The faster-whisper sidecar is part of the installed app." };
  },
  async openCharactersFolder() {
    window.alert(
      `In the installed app this opens your characters folder.\n\nA new bot is a JSON file. Start from this shape:\n\n${JSON.stringify(NEW_BOT_TEMPLATE, null, 2).slice(0, 280)}…`,
    );
  },
  async setLaunchAtStartup() {
    return;
  },
  async windowControl() {
    return false;
  },
  async openGrokBot() {
    return { ok: false, message: "Grok Bot opens from the installed app." };
  },
  async sendGrokPrompt() {
    return { ok: false, message: "Couldn't reach the chat. This preview cannot open Grok Bot." };
  },
  async appVersion() {
    return packageJson.version;
  },
  async updateStatus() {
    return {
      phase: "none" as const,
      currentVersion: packageJson.version,
      version: "",
      message: "Updates run in the installed app.",
    };
  },
  async checkForUpdates() {
    return this.updateStatus();
  },
  async installUpdate() {
    return;
  },
  onUpdateStatus() {
    return () => undefined;
  },
};

export function getBridge(): DeskBridge {
  return window.desk ?? previewBridge;
}
