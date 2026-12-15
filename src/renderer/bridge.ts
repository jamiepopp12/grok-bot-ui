import packageJson from "../../package.json";
import { parseCharacter } from "../core/characters";
import { testElevenKey } from "../core/elevenlabs";
import { offlineDeskReply } from "../core/preview";
import { externalHttpsUrl } from "../core/external-link";
import { parseSettings } from "../core/settings";
import { NEW_BOT_TEMPLATE } from "../core/template";
import type { PhraseBook } from "../bots/personality";
import { freshPhraseBook, parsePhraseBook } from "../bots/personality";
import type { ScanCommandResult, ScanConfig, ScanSecretPatch, ScanSnapshot } from "../core/scan-types";
import { SHOT_AGENDA, SHOT_DASHBOARD, SHOT_EMAIL, SHOT_NOTES, SHOT_STATUS } from "../office/fixtures";
import type { OfficeCommand, OfficePrefs, OfficeProvider, OfficeResult, OfficeStatus } from "../office/types";
import type { ApiMessage, Character, ReasoningEffort, Settings, TtsPreference, VoiceSettings } from "../core/types";
import { testXaiKey } from "../core/xai";
import { previewRun, previewSaveConfig, previewSaveSecrets, previewSnapshot, previewSubscribe } from "./scan-preview";
import leaderJson from "../../public/characters/popp-bot.json";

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
  speak(request: {
    text: string;
    voice: VoiceSettings;
    preference: TtsPreference;
    voiceMode?: "popp" | "legacy";
    pinnedVoice?: string;
  }): Promise<SpeakResult>;
  cancelSpeak(): void;
  sttStatus(): Promise<{ sidecarReady: boolean; device: string; sidecarInstalled?: boolean }>;
  getPersonality(): Promise<PhraseBook>;
  savePersonality(book: PhraseBook): Promise<PhraseBook>;
  voiceStatus(): Promise<{ speakerEnrolled: boolean; wakeTrained: boolean; wakeThreshold: number; variants: string[]; needsInstall: boolean; note: string }>;
  saveWake(tune: { wakeThreshold: number; variants: string[] }): Promise<void>;
  verifyVoice(pcmB64: string): Promise<{ decision: "jamie" | "stranger" | "open"; enrolled: boolean }>;
  transcribeSidecar(pcmB64: string): Promise<{ ok: boolean; text: string; error?: string }>;
  openCharactersFolder(): Promise<void>;
  setLaunchAtStartup(on: boolean): Promise<void>;
  windowControl(action: "minimize" | "close" | "maximize" | "fullscreen"): Promise<boolean>;
  setAlwaysOnTop(on: boolean): Promise<boolean>;
  setCallCover(on: boolean): Promise<boolean>;
  setPointerPassthrough(on: boolean): Promise<void>;
  applyCallVolume(level: number): Promise<{ ok: boolean; detail: string }>;
  quit(): Promise<void>;
  syncTray(): Promise<void>;
  openGrokBot(): Promise<{ ok: boolean; message: string }>;
  openExternal(url: string): Promise<boolean>;
  callWatch(): Promise<{ ok: boolean; window: boolean; state: "live" | "idle" | "unknown"; names: string[] }>;
  summonBot(url: string): Promise<{ ok: boolean; started: boolean; message: string }>;
  hangupCall(): Promise<{ ok: boolean; method: "invoke" | "click" | "fallback" }>;
  muteGrok(on: boolean): Promise<{ ok: boolean; method: "invoke" | "click" | "fallback" }>;
  deliverMessage(url: string, text: string): Promise<{ ok: boolean; sent: boolean; message: string }>;
  listVoices(): Promise<{ name: string; culture?: string; engine?: string }[]>;
  reportActivity(activity: { callActive: boolean; idle: boolean }): Promise<void>;
  deskLog(line: string): void;
  learnUia(which: "call" | "hangup" | "composer" | "send"): Promise<{ ok: boolean; button: { name: string; automationId: string; controlType: string; path: string[] } | null; message: string }>;
  discoverUia(): Promise<{ ok: boolean; message: string }>;
  restoreWindow(): Promise<void>;
  snapHalf(side: "left" | "right", hint?: string): Promise<{ ok: boolean; moved: boolean }>;
  setCompact(on: boolean): Promise<void>;
  mirrorChat(): Promise<{ ok: boolean; lines: string[]; note: string }>;
  botDeskStatus(): Promise<{ enabled: boolean; held: boolean; bot: string; expiresAt: string }>;
  wipeBotDesk(): Promise<{ ok: boolean }>;
  appVersion(): Promise<string>;
  updateStatus(): Promise<UpdateStatus>;
  checkForUpdates(): Promise<UpdateStatus>;
  installUpdate(): Promise<void>;
  onUpdateStatus(onStatus: (status: UpdateStatus) => void): () => void;
  secretaryPoll(): Promise<SecretaryPoll>;
  secretaryDrive(actions: unknown): Promise<SecretaryDriveResult>;
  setOverlayInteractive(on: boolean): Promise<void>;
  setOverlayLayout(mode: "character" | "panel"): Promise<void>;
  onTraySettings(onOpen: () => void): () => void;
  onTrayKey(onOpen: () => void): () => void;
  onTrayEmotes(onOpen: () => void): () => void;
  onTrayAbout(onOpen: () => void): () => void;
  onTrayPatch(onPatch: (partial: Partial<Settings>) => void): () => void;
  onTransferProbe(onMessage: (message: { id?: number; kind?: string; text?: string }) => void): () => void;
  scansSnapshot(): Promise<ScanSnapshot>;
  scansSaveConfig(config: ScanConfig): Promise<ScanCommandResult>;
  scansSaveSecrets(patch: ScanSecretPatch): Promise<ScanCommandResult>;
  scansRun(id: string): Promise<ScanCommandResult>;
  scansVoicePhase(phase: string): void;
  onScansUpdated(onUpdate: () => void): () => void;
  onTrayScans(onOpen: () => void): () => void;
  onTrayDesk(onOpen: () => void): () => void;
  officeStatus(): Promise<OfficeStatus>;
  officeCommand(command: OfficeCommand): Promise<OfficeResult>;
  officeConnect(provider: OfficeProvider): Promise<{ ok: boolean; message: string }>;
  officeDisconnect(provider: OfficeProvider): Promise<{ ok: boolean }>;
  officeSave(partial: Partial<OfficePrefs>): Promise<OfficeStatus | void>;
  onOfficeAlert(onAlert: (alert: { kind: "reminder" | "timer" | "meeting"; title: string; body: string }) => void): () => void;
}

export interface SecretaryPoll {
  ok: boolean;
  startName: string;
  hangupName: string;
  connecting: boolean;
  windows?: number;
  signals?: string[];
  candidates?: string[];
  titles?: string[];
  note?: string;
  renderPeak: number;
  sessions: { name: string; peak: number; pid?: number }[];
}

export interface SecretaryDriveResult {
  ok: boolean;
  clicks: string[];
  error?: string;
}

export interface UpdateStatus {
  phase: "idle" | "checking" | "downloading" | "ready" | "installed" | "none" | "error";
  currentVersion: string;
  version: string;
  message: string;
  checkedAt: string;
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
let previewCheckedAt = "";
const previewSecrets = new Map<string, string>();

function bundledCharacters(): CharacterPayload {
  return { characters: [parseCharacter(leaderJson, "popp-bot.json")], errors: [] };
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
      const response = await fetch("./characters/popp-bot.json");
      if (!response.ok) return bundledCharacters();
      return {
        characters: [parseCharacter(await response.json(), "popp-bot.json")],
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
    return { sidecarReady: false, sidecarInstalled: false, device: "browser" };
  },
  async getPersonality() {
    try {
      return parsePhraseBook(JSON.parse(localStorage.getItem("grok-ui-personality") || "null"));
    } catch {
      return freshPhraseBook();
    }
  },
  async savePersonality(book) {
    const clean = parsePhraseBook(book);
    localStorage.setItem("grok-ui-personality", JSON.stringify(clean));
    return clean;
  },
  async voiceStatus() {
    return {
      speakerEnrolled: false,
      wakeTrained: false,
      wakeThreshold: 0,
      variants: [],
      needsInstall: true,
      note: "Speaker check needs SpeechBrain. It is not installed.",
    };
  },
  async saveWake() {
    return;
  },
  async verifyVoice() {
    return { decision: "open" as const, enrolled: false };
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
  async setAlwaysOnTop() {
    return false;
  },
  async setCallCover() {
    return false;
  },
  async setPointerPassthrough() {
    return;
  },
  async applyCallVolume() {
    return { ok: false, detail: "Call volume is applied on Windows." };
  },
  async quit() {
    return;
  },
  async syncTray() {
    return;
  },
  async openGrokBot() {
    return { ok: false, message: "Grok Bot opens from the installed app." };
  },
  async openExternal(url: string) {
    const allowed = externalHttpsUrl(url);
    if (!allowed) return false;
    window.open(allowed, "_blank", "noopener,noreferrer");
    return true;
  },
  async callWatch() {
    return { ok: false, window: false, state: "unknown" as const, names: [] as string[] };
  },
  async summonBot() {
    return { ok: false, started: false, message: "Tap Call in Grok Bot. This preview cannot open the desktop app." };
  },
  async hangupCall() {
    return { ok: false, method: "fallback" as const };
  },
  async muteGrok() {
    return { ok: false, method: "fallback" as const };
  },
  async deliverMessage() {
    return { ok: false, sent: false, message: "Messages send from the installed app." };
  },
  async listVoices() {
    return [];
  },
  async reportActivity() {
    return;
  },
  deskLog(line: string) {
    console.debug(line);
  },
  async learnUia() {
    return { ok: false, button: null, message: "Button learning runs in the installed app on Windows." };
  },
  async discoverUia() {
    return { ok: false, message: "Button discovery runs in the installed app on Windows." };
  },
  async restoreWindow() {
    return;
  },
  async snapHalf() {
    return { ok: false, moved: false };
  },
  async setCompact() {
    return;
  },
  async mirrorChat() {
    return { ok: false, lines: [], note: "The chat mirror runs in the installed app." };
  },
  async botDeskStatus() {
    return { enabled: true, held: false, bot: "", expiresAt: "" };
  },
  async wipeBotDesk() {
    return { ok: true };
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
      checkedAt: previewCheckedAt,
    };
  },
  async checkForUpdates() {
    previewCheckedAt = new Date().toISOString();
    return this.updateStatus();
  },
  async installUpdate() {
    return;
  },
  onUpdateStatus() {
    return () => undefined;
  },
  async secretaryPoll() {
    return { ok: false, startName: "", hangupName: "", connecting: false, windows: 0, signals: [], candidates: [], renderPeak: 0, sessions: [] };
  },
  async secretaryDrive() {
    return { ok: false, clicks: [], error: "not_windows" };
  },
  async setOverlayInteractive() {
    return;
  },
  async setOverlayLayout() {
    return;
  },
  onTraySettings() {
    return () => undefined;
  },
  onTrayKey() {
    return () => undefined;
  },
  onTrayEmotes() {
    return () => undefined;
  },
  onTrayAbout() {
    return () => undefined;
  },
  onTrayPatch() {
    return () => undefined;
  },
  onTransferProbe() {
    return () => undefined;
  },
  async scansSnapshot() {
    return previewSnapshot();
  },
  async scansSaveConfig(config) {
    return previewSaveConfig(config);
  },
  async scansSaveSecrets(patch) {
    return previewSaveSecrets(patch);
  },
  async scansRun(id) {
    return previewRun(id);
  },
  scansVoicePhase() {
    return;
  },
  onScansUpdated(onUpdate) {
    return previewSubscribe(onUpdate);
  },
  onTrayScans() {
    return () => undefined;
  },
  onTrayDesk() {
    return () => undefined;
  },
  async officeStatus() {
    return SHOT_STATUS;
  },
  async officeCommand(command) {
    const base: OfficeResult = { ok: true, speech: "", view: null, alert: null, dashboard: null, agenda: [], email: null, notes: [], dictate: false, reminders: [] };
    if (command.type === "dashboard") return { ...base, speech: "74 degrees and partly cloudy in ChampionsGate / Celebration. The 10-year is 4.18.", view: "dashboard", dashboard: SHOT_DASHBOARD };
    if (command.type === "agenda") return { ...base, speech: "You have 3 things today.", view: "agenda", agenda: SHOT_AGENDA };
    if (command.type === "email") return { ...base, speech: "Two messages need you. From Bob Carter, Invoice 14 is due Friday.", view: "email", email: SHOT_EMAIL };
    if (command.type === "notes-list" || command.type === "note" || command.type === "dictate-stop") return { ...base, speech: "Saved.", view: "notes", notes: SHOT_NOTES };
    if (command.type === "accounts") return { ...base, view: "accounts" };
    if (command.type === "timer") return { ...base, speech: "Timer set." };
    if (command.type === "reminder") return { ...base, speech: "I'll remind you." };
    if (command.type === "open") return { ...base, speech: "That opens from the installed app." };
    return base;
  },
  async officeConnect() {
    return { ok: false, message: "Sign-in opens in the installed app after the client ID is saved." };
  },
  async officeDisconnect() {
    return { ok: true };
  },
  async officeSave() {
    return SHOT_STATUS;
  },
  onOfficeAlert() {
    return () => undefined;
  },
};

export function getBridge(): DeskBridge {
  return window.desk ?? previewBridge;
}
