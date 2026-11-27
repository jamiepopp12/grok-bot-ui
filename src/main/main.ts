import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, ipcMain, shell } from "electron";
import { collectJsonEntries, loadRegistry } from "../core/characters";
import { testElevenKey } from "../core/elevenlabs";
import { synthesizeEleven } from "../core/elevenlabs";
import { isAbortError, messageOf, redactSecrets } from "../core/errors";
import { chooseTtsProvider } from "../core/providers";
import { buildSapiSsml } from "../core/sapi";
import { defaultSettings, parseSettings } from "../core/settings";
import { applyVoicePerformance } from "../core/speech";
import { NEW_BOT_TEMPLATE } from "../core/template";
import type { ApiMessage, ReasoningEffort, SecretName, Settings, TtsPreference, VoiceSettings } from "../core/types";
import { streamXaiChat, synthesizeXaiSpeech, testXaiKey } from "../core/xai";
import { SecretVault } from "./secrets";
import { SUPREME_APP_LINK, supremePromptLink } from "../bots/supreme";
import { checkForUpdatesNow, currentUpdateStatus, installDownloadedUpdate, setupUpdates } from "./updates";

const vault = new SecretVault();
const chatJobs = new Map<string, AbortController>();
const speakJobs = new Map<string, AbortController>();
let win: BrowserWindow | null = null;
let sidecar: ChildProcessWithoutNullStreams | null = null;
let sidecarReady = false;
let sidecarDevice = "none";
let sidecarQueue: Promise<unknown> = Promise.resolve();
let pythonBin = "";

app.setName("Grok Bot UI");
app.setAppUserModelId("com.jamiepopp.grokui");
// Folder name stays so an in-place upgrade keeps the saved key and settings.
app.setPath("userData", path.join(app.getPath("appData"), "Grok UI"));

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

function log(line: string): void {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "desk.log"), `${new Date().toISOString()} ${redactSecrets(line)}\n`);
  } catch {
    // Logging must never take the desk down.
  }
}

function resource(...parts: string[]): string {
  return path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), ...parts);
}

function settingsPath(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

function readSettings(): Settings {
  try {
    const settings = parseSettings(JSON.parse(fs.readFileSync(settingsPath(), "utf8")));
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
    return settings;
  } catch {
    return defaultSettings();
  }
}

function writeSettings(value: unknown): Settings {
  const settings = parseSettings(value);
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
  return settings;
}

function characterDirs(): string[] {
  const bundled = app.isPackaged ? resource("characters") : path.join(app.getAppPath(), "public", "characters");
  return [bundled, path.join(app.getPath("userData"), "characters")];
}

function seedSupremeLeader(): void {
  const dir = path.join(app.getPath("userData"), "characters");
  fs.mkdirSync(dir, { recursive: true });
  const bundledJson = path.join(
    app.isPackaged ? resource("characters") : path.join(app.getAppPath(), "public", "characters"),
    "supreme-leader.json",
  );
  const editable = path.join(dir, "supreme-leader.json");
  if (!fs.existsSync(editable) && fs.existsSync(bundledJson)) fs.copyFileSync(bundledJson, editable);
  const avatarDir = path.join(dir, "supreme-leader");
  fs.mkdirSync(avatarDir, { recursive: true });
  const avatarDest = path.join(avatarDir, "avatar.png");
  const avatarSrc = app.isPackaged
    ? resource("characters", "supreme-leader", "avatar.png")
    : path.join(app.getAppPath(), "assets", "characters", "supreme-leader", "avatar.png");
  if (!fs.existsSync(avatarDest) && fs.existsSync(avatarSrc)) fs.copyFileSync(avatarSrc, avatarDest);
}

function listCharacters() {
  const files = characterDirs().flatMap((dir) => {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).map((name) => ({
      source: path.join(dir, name),
      name,
      json: name.toLowerCase().endsWith(".json") ? fs.readFileSync(path.join(dir, name), "utf8") : "",
    }));
  });
  return loadRegistry(collectJsonEntries(files));
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 880,
    minHeight: 640,
    show: false,
    backgroundColor: "#05060a",
    autoHideMenuBar: true,
    title: "Grok Bot UI",
    icon: path.join(app.getAppPath(), "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  win.once("ready-to-show", () => {
    win?.show();
    win?.setFullScreen(true);
  });
  const dev = process.env.GROK_UI_DEV_SERVER;
  if (dev) void win.loadURL(dev);
  else void win.loadFile(path.join(__dirname, "../dist/index.html"));
  win.on("closed", () => {
    win = null;
  });
}

function runCapture(bin: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { windowsHide: true });
    let out = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.on("error", () => resolve({ code: 1, out }));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out });
    });
  });
}

async function probeSidecar(): Promise<void> {
  const bins = process.platform === "win32" ? ["py", "python", "python3"] : ["python3", "python"];
  for (const bin of bins) {
    const result = await runCapture(
      bin,
      ["-c", "import faster_whisper, torch; print('cuda' if torch.cuda.is_available() else 'cpu')"],
      20000,
    );
    if (result.code === 0) {
      pythonBin = bin;
      sidecarDevice = result.out.trim() || "cpu";
      sidecarReady = true;
      log(`stt sidecar available via ${bin} device=${sidecarDevice}`);
      return;
    }
  }
  sidecarReady = false;
  log("stt sidecar not installed; using in-app Whisper");
}

let sidecarBuffer = "";

function consumeSidecar(chunk: Buffer, onLine: (line: string) => void): void {
  sidecarBuffer += chunk.toString("utf8");
  const lines = sidecarBuffer.split("\n");
  sidecarBuffer = lines.pop() ?? "";
  for (const line of lines) onLine(line);
}

function ensureSidecar(): Promise<void> {
  if (!pythonBin) return Promise.reject(new Error("faster-whisper is not installed."));
  if (sidecar && sidecarReady) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [resource("sidecar", "faster_whisper_server.py")], { windowsHide: true });
    sidecar = child;
    sidecarBuffer = "";
    const timer = setTimeout(() => reject(new Error("faster-whisper took too long to start.")), 180000);
    const onLine = (line: string) => {
      if (!line.trim()) return;
      try {
        const message = JSON.parse(line) as { ready?: boolean; error?: string; device?: string };
        if (message.ready) {
          clearTimeout(timer);
          sidecarDevice = message.device || sidecarDevice;
          sidecarReady = true;
          child.stdout.off("data", onData);
          resolve();
        } else if (message.ready === false) {
          clearTimeout(timer);
          reject(new Error(message.error || "faster-whisper failed to start."));
        }
      } catch {
        // The model loader can print extra lines before the ready JSON.
      }
    };
    const onData = (chunk: Buffer) => consumeSidecar(chunk, onLine);
    child.stdout.on("data", onData);
    child.on("exit", () => {
      sidecar = null;
      sidecarReady = false;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function transcribeSidecar(pcmB64: string): Promise<string> {
  await ensureSidecar();
  const child = sidecar;
  if (!child) throw new Error("faster-whisper is not running.");
  const id = `${Date.now()}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Transcription timed out.")), 60000);
    const onData = (chunk: Buffer) => {
      consumeSidecar(chunk, (line) => {
        if (!line.trim()) return;
        try {
          const message = JSON.parse(line) as { id?: string; ok?: boolean; text?: string; error?: string };
          if (message.id !== id) return;
          clearTimeout(timer);
          child.stdout.off("data", onData);
          if (message.ok) resolve(message.text ?? "");
          else reject(new Error(message.error || "Transcription failed."));
        } catch {
          // Not a JSON line from the sidecar.
        }
      });
    };
    child.stdout.on("data", onData);
    child.stdin.write(`${JSON.stringify({ id, cmd: "transcribe", pcm_b64: pcmB64 })}\n`);
  });
}

async function speakSapi(ssml: string, hints: string[]): Promise<Buffer> {
  const wav = path.join(app.getPath("temp"), `desk-${Date.now()}.wav`);
  const script = resource("windows", "sapi-speak.ps1");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-WavPath", wav, "-Hints", hints.join("|")],
      { windowsHide: true },
    );
    let err = "";
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err || "Windows voice failed."))));
    child.stdin.end(ssml);
  });
  const bytes = fs.readFileSync(wav);
  fs.unlinkSync(wav);
  return bytes;
}

function registerIpc(): void {
  ipcMain.handle("settings:get", () => readSettings());
  ipcMain.handle("settings:set", (_event, value: unknown) => writeSettings(value));
  ipcMain.handle("updates:status", () => currentUpdateStatus());
  ipcMain.handle("updates:check", () => checkForUpdatesNow(log));
  ipcMain.handle("updates:install", () => installDownloadedUpdate());
  ipcMain.handle("secrets:status", () => vault.status());
  ipcMain.handle("secrets:set", async (_event, payload: { name?: SecretName; value?: string }) => {
    if (payload.name !== "xai" && payload.name !== "elevenlabs") throw new Error("Unknown secret.");
    await vault.set(payload.name, payload.value ?? "");
    log(`stored ${payload.name} secret`);
  });
  ipcMain.handle("secrets:forget", async () => {
    await vault.forget();
    log("forgot secrets");
  });
  ipcMain.handle("xai:test", (_event, key: string) => testXaiKey(String(key ?? "")));
  ipcMain.handle("eleven:test", (_event, key: string) => testElevenKey(String(key ?? "")));
  ipcMain.handle("characters:list", () => listCharacters());
  ipcMain.handle("characters:open", async () => {
    seedSupremeLeader();
    const dir = path.join(app.getPath("userData"), "characters");
    fs.mkdirSync(dir, { recursive: true });
    const template = path.join(dir, "TEMPLATE.json");
    if (!fs.existsSync(template)) fs.writeFileSync(template, JSON.stringify(NEW_BOT_TEMPLATE, null, 2));
    const editable = path.join(dir, "supreme-leader.json");
    const bundled = path.join(app.isPackaged ? resource("characters") : path.join(app.getAppPath(), "public", "characters"), "supreme-leader.json");
    if (!fs.existsSync(editable) && fs.existsSync(bundled)) fs.copyFileSync(bundled, editable);
    await shell.openPath(dir);
  });
  ipcMain.handle("startup:set", (_event, on: boolean) => {
    if (!app.isPackaged) return;
    app.setLoginItemSettings({ openAtLogin: Boolean(on) });
  });
  ipcMain.handle("stt:status", () => ({ sidecarReady: Boolean(pythonBin), device: sidecarDevice }));
  ipcMain.handle("stt:transcribe", async (_event, pcmB64: string) => {
    try {
      sidecarQueue = sidecarQueue.then(() => transcribeSidecar(String(pcmB64)), () => transcribeSidecar(String(pcmB64)));
      const text = await sidecarQueue;
      return { ok: true, text };
    } catch (error) {
      return { ok: false, text: "", error: messageOf(error) };
    }
  });
  ipcMain.handle("window:control", (event, action: string) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return false;
    if (action === "minimize") window.minimize();
    if (action === "close") window.close();
    if (action === "fullscreen") window.setFullScreen(!window.isFullScreen());
    return window.isFullScreen();
  });
  ipcMain.handle("grok:open", async () => {
    try {
      await shell.openExternal(SUPREME_APP_LINK);
      return { ok: true, message: "Opened Grok Bot." };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });
  ipcMain.handle("grok:send", async (_event, text: string) => {
    try {
      await shell.openExternal(supremePromptLink(String(text ?? "")));
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
    if (process.platform === "win32") {
      const script = resource("windows", "send-enter.ps1");
      await runCapture("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], 8000);
    }
    return { ok: true, message: "Placed in Supreme Leader's composer." };
  });

  ipcMain.on("chat-start", (event, payload: { id: string; messages: ApiMessage[]; model: string; reasoningEffort: ReasoningEffort }) => {
    const controller = new AbortController();
    chatJobs.set(payload.id, controller);
    void (async () => {
      try {
        const key = await vault.get("xai");
        if (!key) throw new Error("Save an xAI key in Settings.");
        log(`chat start model=${payload.model} messages=${payload.messages?.length ?? 0}`);
        const stream = await streamXaiChat({
          apiKey: key,
          model: payload.model || "grok-4.7",
          messages: payload.messages,
          reasoningEffort: payload.reasoningEffort || "low",
          signal: controller.signal,
        });
        let count = 0;
        for await (const token of stream) {
          count += token.length;
          event.sender.send("chat-event", { id: payload.id, type: "token", text: token });
        }
        log(`chat done chars=${count}`);
        event.sender.send("chat-event", { id: payload.id, type: "done" });
      } catch (error) {
        const message = isAbortError(error) ? "cancelled" : messageOf(error);
        if (message !== "cancelled") log(`chat error ${message}`);
        event.sender.send("chat-event", { id: payload.id, type: "error", message });
      } finally {
        chatJobs.delete(payload.id);
      }
    })();
  });

  ipcMain.on("chat-cancel", (_event, id: string) => chatJobs.get(id)?.abort());
  ipcMain.on("speak-cancel", (_event, id: string) => speakJobs.get(id)?.abort());

  ipcMain.handle(
    "speak",
    async (
      _event,
      payload: { id: string; text: string; voice: VoiceSettings; preference: TtsPreference },
    ) => {
      const controller = new AbortController();
      speakJobs.set(payload.id, controller);
      try {
        const status = await vault.status();
        const chain: Array<"xai" | "elevenlabs" | "offline"> =
          payload.preference === "offline"
            ? ["offline"]
            : payload.preference === "elevenlabs"
              ? ["elevenlabs", "xai", "offline"]
              : payload.preference === "xai"
                ? ["xai", "offline"]
                : ["xai", "elevenlabs", "offline"];
        const chosen = chooseTtsProvider({
          preference: payload.preference,
          hasXaiKey: status.xai,
          hasElevenKey: status.elevenlabs,
          hasElevenVoice: Boolean(payload.voice.elevenLabsVoiceId),
        });
        log(`speak via ${chosen.provider}`);
        for (const provider of chain) {
          if (controller.signal.aborted) throw new Error("cancelled");
          try {
            if (provider === "xai" && status.xai) {
              const key = await vault.get("xai");
              if (!key) continue;
              const text = applyVoicePerformance(payload.text, payload.voice.useSpeechTags, "xai");
              const bytes = await synthesizeXaiSpeech({
                apiKey: key,
                text,
                voiceId: payload.voice.xaiVoiceId || "sirius",
                speed: payload.voice.xaiSpeed || 1.15,
                signal: controller.signal,
              });
              return { audioBase64: Buffer.from(bytes).toString("base64"), mime: "audio/mpeg", provider: "xai" };
            }
            if (provider === "elevenlabs" && status.elevenlabs && payload.voice.elevenLabsVoiceId) {
              const key = await vault.get("elevenlabs");
              if (!key) continue;
              const bytes = await synthesizeEleven({
                apiKey: key,
                text: payload.text,
                voiceId: payload.voice.elevenLabsVoiceId,
                modelId: payload.voice.elevenLabsModel || "eleven_flash_v2_5",
                speed: Math.min(1.2, payload.voice.xaiSpeed || 1),
                signal: controller.signal,
              });
              return { audioBase64: Buffer.from(bytes).toString("base64"), mime: "audio/mpeg", provider: "elevenlabs" };
            }
            if (provider === "offline") {
              if (process.platform !== "win32") return { browser: true, provider: "offline" };
              const ssml = buildSapiSsml(payload.text, payload.voice.offlinePitch, payload.voice.offlineRate);
              const bytes = await speakSapi(ssml, payload.voice.offlineVoiceHints ?? []);
              return { audioBase64: bytes.toString("base64"), mime: "audio/wav", provider: "offline" };
            }
          } catch (error) {
            if (isAbortError(error)) throw error;
            log(`speak ${provider} failed ${messageOf(error)}`);
          }
        }
        return { browser: true, provider: "offline" };
      } finally {
        speakJobs.delete(payload.id);
      }
    },
  );
}

app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

if (gotLock) {
  app.whenReady().then(() => {
    seedSupremeLeader();
    registerIpc();
    createWindow();
    void probeSidecar();
    const settings = readSettings();
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.launchAtStartup });
    void setupUpdates({ packaged: app.isPackaged, log });
  });
}

app.on("window-all-closed", () => {
  sidecar?.kill();
  app.quit();
});
