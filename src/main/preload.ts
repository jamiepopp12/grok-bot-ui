import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ScanConfig, ScanSecretPatch } from "../core/scan-types";
import type { OfficeCommand, OfficePrefs, OfficeProvider } from "../office/types";
import type { ApiMessage, ReasoningEffort, Settings, TtsPreference, VoiceSettings } from "../core/types";

interface ChatRequest {
  messages: ApiMessage[];
  model: string;
  reasoningEffort: ReasoningEffort;
}

interface SpeakRequest {
  text: string;
  voice: VoiceSettings;
  preference: TtsPreference;
  voiceMode?: "popp" | "legacy";
  pinnedVoice?: string;
}

let chatId: string | null = null;
let speakId: string | null = null;

contextBridge.exposeInMainWorld("desk", {
  isDesktop: true,
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings: Settings) => ipcRenderer.invoke("settings:set", settings),
  secretStatus: () => ipcRenderer.invoke("secrets:status"),
  saveSecret: (name: "xai" | "elevenlabs", value: string) => ipcRenderer.invoke("secrets:set", { name, value }),
  forgetSecrets: () => ipcRenderer.invoke("secrets:forget"),
  testXai: (key: string) => ipcRenderer.invoke("xai:test", key),
  testEleven: (key: string) => ipcRenderer.invoke("eleven:test", key),
  listCharacters: () => ipcRenderer.invoke("characters:list"),
  streamChat: (request: ChatRequest, onToken: (token: string) => void) =>
    new Promise<void>((resolve, reject) => {
      const id = crypto.randomUUID();
      chatId = id;
      const onEvent = (_event: IpcRendererEvent, message: { id: string; type: string; text?: string; message?: string }) => {
        if (message.id !== id) return;
        if (message.type === "token" && message.text) onToken(message.text);
        if (message.type === "done") {
          cleanup();
          resolve();
        }
        if (message.type === "error") {
          cleanup();
          reject(new Error(message.message || "Grok failed."));
        }
      };
      const cleanup = () => {
        ipcRenderer.removeListener("chat-event", onEvent);
        if (chatId === id) chatId = null;
      };
      ipcRenderer.on("chat-event", onEvent);
      ipcRenderer.send("chat-start", { id, ...request });
    }),
  cancelChat: () => {
    if (chatId) ipcRenderer.send("chat-cancel", chatId);
  },
  speak: (request: SpeakRequest) => {
    const id = crypto.randomUUID();
    speakId = id;
    return ipcRenderer.invoke("speak", { id, ...request }).finally(() => {
      if (speakId === id) speakId = null;
    });
  },
  cancelSpeak: () => {
    if (speakId) ipcRenderer.send("speak-cancel", speakId);
  },
  sttStatus: () => ipcRenderer.invoke("stt:status"),
  getPersonality: () => ipcRenderer.invoke("personality:get"),
  savePersonality: (book: unknown) => ipcRenderer.invoke("personality:set", book),
  voiceStatus: () => ipcRenderer.invoke("voice:status"),
  saveWake: (tune: { wakeThreshold: number; variants: string[] }) => ipcRenderer.invoke("voice:saveWake", tune),
  verifyVoice: (pcmB64: string) => ipcRenderer.invoke("voice:verify", pcmB64),
  transcribeSidecar: (pcmB64: string) => ipcRenderer.invoke("stt:transcribe", pcmB64),
  openCharactersFolder: () => ipcRenderer.invoke("characters:open"),
  setLaunchAtStartup: (on: boolean) => ipcRenderer.invoke("startup:set", on),
  windowControl: (action: "minimize" | "close" | "maximize" | "fullscreen") => ipcRenderer.invoke("window:control", action),
  setAlwaysOnTop: (on: boolean) => ipcRenderer.invoke("window:topmost", on),
  setCallCover: (on: boolean) => ipcRenderer.invoke("window:call-cover", on),
  setPointerPassthrough: (on: boolean) => ipcRenderer.invoke("window:passthrough", on),
  applyCallVolume: (level: number) => ipcRenderer.invoke("audio:call-volume", level),
  quit: () => ipcRenderer.invoke("app:quit"),
  syncTray: () => ipcRenderer.invoke("tray:sync"),
  openGrokBot: () => ipcRenderer.invoke("grok:open"),
  openExternal: (url: string) => ipcRenderer.invoke("shell:openExternal", url),
  callWatch: () => ipcRenderer.invoke("grok:callWatch"),
  summonBot: (url: string) => ipcRenderer.invoke("grok:summon", url),
  hangupCall: () => ipcRenderer.invoke("grok:hangup"),
  muteGrok: (on: boolean) => ipcRenderer.invoke("grok:mute", on),
  deliverMessage: (url: string, text: string) => ipcRenderer.invoke("grok:deliver", { url, text }),
  listVoices: () => ipcRenderer.invoke("voices:list"),
  reportActivity: (activity: { callActive: boolean; idle: boolean }) => ipcRenderer.invoke("updates:activity", activity),
  deskLog: (line: string) => ipcRenderer.send("desk:log", line),
  learnUia: (which: "call" | "hangup" | "composer" | "send") => ipcRenderer.invoke("uia:learn", which),
  discoverUia: () => ipcRenderer.invoke("uia:discover"),
  restoreWindow: () => ipcRenderer.invoke("window:restore"),
  snapHalf: (side: "left" | "right", hint?: string) => ipcRenderer.invoke("layout:half", { side, hint }),
  setCompact: (on: boolean) => ipcRenderer.invoke("layout:compact", on),
  mirrorChat: () => ipcRenderer.invoke("grok:mirror"),
  botDeskStatus: () => ipcRenderer.invoke("botdesk:status"),
  wipeBotDesk: () => ipcRenderer.invoke("botdesk:wipe"),
  appVersion: () => ipcRenderer.invoke("updates:status").then((status: { currentVersion: string }) => status.currentVersion),
  updateStatus: () => ipcRenderer.invoke("updates:status"),
  checkForUpdates: () => ipcRenderer.invoke("updates:check"),
  installUpdate: () => ipcRenderer.invoke("updates:install"),
  onUpdateStatus: (onStatus: (status: unknown) => void) => {
    const listener = (_event: IpcRendererEvent, status: unknown) => onStatus(status);
    ipcRenderer.on("update-status", listener);
    return () => ipcRenderer.removeListener("update-status", listener);
  },
  secretaryPoll: () => ipcRenderer.invoke("secretary:poll"),
  secretaryDrive: (actions: unknown) => ipcRenderer.invoke("secretary:drive", actions),
  setOverlayInteractive: (on: boolean) => ipcRenderer.invoke("overlay:interact", on),
  setOverlayLayout: (mode: "character" | "panel") => ipcRenderer.invoke("overlay:layout", mode),
  onTraySettings: (onOpen: () => void) => {
    const listener = () => onOpen();
    ipcRenderer.on("tray-settings", listener);
    return () => ipcRenderer.removeListener("tray-settings", listener);
  },
  onTrayKey: (onOpen: () => void) => {
    const listener = () => onOpen();
    ipcRenderer.on("tray-key", listener);
    return () => ipcRenderer.removeListener("tray-key", listener);
  },
  onTrayEmotes: (onOpen: () => void) => {
    const listener = () => onOpen();
    ipcRenderer.on("tray-emotes", listener);
    return () => ipcRenderer.removeListener("tray-emotes", listener);
  },
  onTrayAbout: (onOpen: () => void) => {
    const listener = () => onOpen();
    ipcRenderer.on("tray-about", listener);
    return () => ipcRenderer.removeListener("tray-about", listener);
  },
  onTrayPatch: (onPatch: (partial: Partial<Settings>) => void) => {
    const listener = (_event: IpcRendererEvent, partial: Partial<Settings>) => onPatch(partial);
    ipcRenderer.on("tray-patch", listener);
    return () => ipcRenderer.removeListener("tray-patch", listener);
  },
  scansSnapshot: () => ipcRenderer.invoke("scans:snapshot"),
  scansSaveConfig: (config: ScanConfig) => ipcRenderer.invoke("scans:config", config),
  scansSaveSecrets: (patch: ScanSecretPatch) => ipcRenderer.invoke("scans:secrets", patch),
  scansRun: (id: string) => ipcRenderer.invoke("scans:run", id),
  scansVoicePhase: (phase: string) => ipcRenderer.send("scans:voice-phase", phase),
  onScansUpdated: (onUpdate: () => void) => {
    const listener = () => onUpdate();
    ipcRenderer.on("scans-updated", listener);
    return () => ipcRenderer.removeListener("scans-updated", listener);
  },
  onTrayScans: (onOpen: () => void) => {
    const listener = () => onOpen();
    ipcRenderer.on("tray-scans", listener);
    return () => ipcRenderer.removeListener("tray-scans", listener);
  },
  onTrayDesk: (onOpen: () => void) => {
    const listener = () => onOpen();
    ipcRenderer.on("tray-desk", listener);
    return () => ipcRenderer.removeListener("tray-desk", listener);
  },
  officeStatus: () => ipcRenderer.invoke("office:status"),
  officeCommand: (command: OfficeCommand) => ipcRenderer.invoke("office:command", command),
  officeConnect: (provider: OfficeProvider) => ipcRenderer.invoke("office:connect", provider),
  officeDisconnect: (provider: OfficeProvider) => ipcRenderer.invoke("office:disconnect", provider),
  officeSave: (partial: Partial<OfficePrefs>) => ipcRenderer.invoke("office:save", partial),
  onOfficeAlert: (onAlert: (alert: { kind: string; title: string; body: string }) => void) => {
    const listener = (_event: IpcRendererEvent, alert: { kind: string; title: string; body: string }) => onAlert(alert);
    ipcRenderer.on("office:alert", listener);
    return () => ipcRenderer.removeListener("office:alert", listener);
  },
  onTransferProbe: (onMessage: (message: { id?: number; kind?: string; text?: string }) => void) => {
    const listener = (_event: IpcRendererEvent, message: { id?: number; kind?: string; text?: string }) => onMessage(message);
    ipcRenderer.on("secretary:probe", listener);
    return () => ipcRenderer.removeListener("secretary:probe", listener);
  },
});
