import { spawn, execFile, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, safeStorage, screen, session, shell, Tray } from "electron";
import { collectJsonEntries, loadRegistry } from "../core/characters";
import { testElevenKey } from "../core/elevenlabs";
import { synthesizeEleven } from "../core/elevenlabs";
import { isAbortError, messageOf, redactSecrets } from "../core/errors";
import { chooseTtsProvider } from "../core/providers";
import { buildSapiSsml } from "../core/sapi";
import { poppVoiceHints, selectPoppVoice, type InstalledVoice } from "../core/popp-voice";
import { focusTarget } from "../core/window-policy";
import { defaultSettings, parseSettings } from "../core/settings";
import { applyVoicePerformance } from "../core/speech";
import { NEW_BOT_TEMPLATE } from "../core/template";
import type { ApiMessage, ReasoningEffort, SecretName, Settings, TtsPreference, VoiceSettings } from "../core/types";
import { streamXaiChat, synthesizeXaiSpeech, testXaiKey } from "../core/xai";
import { SecretVault } from "./secrets";
import { BOTS } from "../bots/map";
import { parsePhraseBook, type PhraseBook } from "../bots/personality";
import { cosine, speakerDecision, SPEAKER_NEEDS_INSTALL, SPEAKER_THRESHOLD } from "../bots/speaker";
import { mergeSavedTransferPhrases } from "../bots/phrases";
import { summonTarget } from "../bots/switcher";
import { halfLayout } from "../core/layout";
import { externalHttpsUrl } from "../core/external-link";
import { chromeMousePassthrough, windowControlEffect } from "../core/window-chrome";
import { coverLevel, foregroundIsGrok } from "../core/window-cover";
import { overlayEffect } from "../core/window-policy";
import { invokeResult, parseLearnedButton, parseUiaPayload } from "../core/uia";
import { driveCall, grokbotProtocolReady, parseActions } from "../secretary/drive";
import { wipeBotDesk } from "../botdesk/dispatch";
import { viewStatus } from "../botdesk/lock";
import { deskPaths } from "../botdesk/paths";
import { backupFileName, hangupPhrasesNeedBye, migrateListenWindow, migrateRelease1016, shouldReplacePersona, withBye } from "./persona-migrate";
import { APP_VISIBLE_NAME, secretaryChrome } from "../secretary/chrome";
import { migrateSilenceDefault } from "../secretary/silence";
import { createHostPort, UiaHost } from "./uia-host";
import { buildSecretaryPollResult, raiseGrokVolumeViaHost, toggleGrokMuteViaHost } from "./secretary-poll";
import { checkForUpdatesNow, currentUpdateStatus, installDownloadedUpdate, noteDeskActivity, setupUpdates } from "./updates";
import { startScanHost, stopScanHost } from "./scan-host";

const vault = new SecretVault();
const chatJobs = new Map<string, AbortController>();
const speakJobs = new Map<string, AbortController>();
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let callCover = false;
let sidecar: ChildProcessWithoutNullStreams | null = null;
let sidecarReady = false;
let sidecarDevice = "none";
let sidecarQueue: Promise<unknown> = Promise.resolve();
let pythonBin = "";
const uiaHost = new UiaHost(() => resource("windows", "uia-host.ps1"), log);

app.setName(APP_VISIBLE_NAME);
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
    const rawText = fs.readFileSync(settingsPath(), "utf8");
    const raw = JSON.parse(rawText) as {
      hangupPhrases?: unknown;
      listenSeconds?: unknown;
      listenWindowExtended?: unknown;
      listenForced60?: unknown;
      transferPhrases?: unknown;
      silenceSeconds?: unknown;
      silenceDefault60?: unknown;
    };
    let migrated = raw;
    let changed = false;
    if (typeof raw.hangupPhrases === "string" && hangupPhrasesNeedBye(raw.hangupPhrases)) {
      migrated = { ...raw, hangupPhrases: withBye(raw.hangupPhrases) };
      changed = true;
    }
    const listen = migrateListenWindow(migrated);
    if (listen.changed) {
      migrated = { ...migrated, listenSeconds: listen.listenSeconds, listenWindowExtended: true };
      changed = true;
    }
    const transfers = mergeSavedTransferPhrases(migrated.transferPhrases);
    if (transfers.changed) {
      migrated = { ...migrated, transferPhrases: transfers.text };
      changed = true;
    }
    const release = migrateRelease1016(migrated as { listenSeconds?: unknown; listenForced60?: unknown });
    if (release.changed) {
      migrated = { ...migrated, listenSeconds: release.listenSeconds, listenForced60: true };
      changed = true;
    }
    const silence = migrateSilenceDefault(migrated);
    if (silence.changed) {
      migrated = {
        ...migrated,
        ...(silence.silenceSeconds !== undefined ? { silenceSeconds: silence.silenceSeconds } : {}),
        silenceDefault60: true,
      };
      changed = true;
    }
    if (raw.listenSeconds === undefined) changed = true;
    if (changed) {
      const backups = path.join(app.getPath("userData"), "backups");
      fs.mkdirSync(backups, { recursive: true });
      fs.copyFileSync(settingsPath(), path.join(backups, backupFileName(new Date().toISOString(), "settings")));
      log("backed up settings before migrating listen timeout and hang-up phrases");
    }
    const settings = parseSettings(migrated);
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

function seedPoppBot(): void {
  const dir = path.join(app.getPath("userData"), "characters");
  fs.mkdirSync(dir, { recursive: true });
  const bundledJson = path.join(
    app.isPackaged ? resource("characters") : path.join(app.getAppPath(), "public", "characters"),
    "popp-bot.json",
  );
  const legacy = path.join(dir, "supreme-leader.json");
  const editable = path.join(dir, "popp-bot.json");
  if (fs.existsSync(legacy)) {
    const text = fs.readFileSync(legacy, "utf8");
    if (shouldReplacePersona(text)) {
      const backups = path.join(dir, "backups");
      fs.mkdirSync(backups, { recursive: true });
      const stamp = new Date().toISOString();
      fs.copyFileSync(legacy, path.join(backups, backupFileName(stamp, "supreme-leader")));
      const settingsFile = settingsPath();
      if (fs.existsSync(settingsFile)) fs.copyFileSync(settingsFile, path.join(backups, backupFileName(stamp, "settings")));
      fs.renameSync(legacy, path.join(backups, backupFileName(stamp, "replaced-supreme-leader")));
      log(`backed up Supreme Leader persona to ${backups}`);
    }
  }
  if (!fs.existsSync(editable) && fs.existsSync(bundledJson)) fs.copyFileSync(bundledJson, editable);
  const avatarDir = path.join(dir, "popp-bot");
  fs.mkdirSync(avatarDir, { recursive: true });
  const avatarDest = path.join(avatarDir, "avatar.png");
  const avatarSrc = path.join(app.getAppPath(), "assets", "characters", "popp-bot", "idle.png");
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

function applyTopmost(): void {
  applyWindowLevel();
}

function raisePopp(): void {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  applyWindowLevel();
  // showInactive only when the window is hidden. Calling it on a visible window
  // can take keyboard focus away from Notepad or whatever Jamie is using.
  if (!win.isVisible()) win.showInactive();
}

function applyWindowLevel(): void {
  if (!win) return;
  const settings = readSettings();
  if (settings.stayAboveGrok && coverLevel(true) === "screen-saver") {
    win.setAlwaysOnTop(true, "screen-saver");
    return;
  }
  const on = settings.alwaysOnTop === true;
  if (win.isAlwaysOnTop() === on) return;
  win.setAlwaysOnTop(on);
}

function reveal(channel?: string): void {
  if (!win) return;
  applyTopmost();
  win.setIgnoreMouseEvents(false);
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
  if (channel) win.webContents.send(channel);
}

function openSettingsFromTray(): void {
  reveal("tray-settings");
}

let foregroundWatch: ChildProcess | null = null;
let foregroundWatchStop = false;
let foregroundWatchFailures = 0;

function startForegroundWatch(): void {
  if (process.platform !== "win32" || foregroundWatchStop || foregroundWatch) return;
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resource("windows", "foreground-watch.ps1"), "-PoppPid", String(process.pid)],
    { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
  );
  foregroundWatch = child;
  child.on("error", (error) => {
    log(`foreground watch ${messageOf(error)}`);
    if (foregroundWatch === child) foregroundWatch = null;
  });
  child.on("exit", (code) => {
    log(`foreground watch exit ${code ?? ""}`);
    if (foregroundWatch === child) foregroundWatch = null;
    foregroundWatchFailures += 1;
    if (foregroundWatchFailures >= 2) {
      foregroundWatchStop = true;
      log("foreground watch stopped");
      return;
    }
    if (!foregroundWatchStop) setTimeout(() => startForegroundWatch(), 1000);
  });
  if (!child.stdout) return;
  child.stdout.setEncoding("utf8");
  let buffer = "";
  let grokForeground = false;
  let lastRaise = 0;
  let lastRaiseLog = 0;
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const match = line.match(/"foreground"\s*:\s*"([^"]*)"/);
      const name = match?.[1] ?? "";
      const failure = line.match(/"error"\s*:\s*"([^"]*)"/);
      if (failure?.[1]) log(`foreground watch ${failure[1].slice(0, 240)}`);
      if (line.includes('"raise"')) {
        try {
          const failed = /"ok"\s*:\s*false/.test(line) || /"stillBelow"\s*:\s*true/.test(line) || /"err"\s*:\s*(?!0\b)\d+/.test(line);
          const stamp = Date.now();
          if (failed || stamp - lastRaiseLog >= 250) {
            lastRaiseLog = stamp;
            log(`foreground watch raise ${line.slice(0, 300)}`);
          }
        } catch {
          // Raise logging must never break foreground handling.
        }
      }
      if (name) foregroundWatchFailures = 0;
      const grok = foregroundIsGrok(name) && readSettings().stayAboveGrok;
      const now = Date.now();
      if (grok && (!grokForeground || now - lastRaise >= 80)) {
        grokForeground = true;
        lastRaise = now;
        log("cover grok foreground");
        raisePopp();
      } else if (!grok) {
        grokForeground = false;
      }
    }
  });
  log("foreground watch started");
}

function stopForegroundWatch(): void {
  foregroundWatchStop = true;
  const child = foregroundWatch;
  foregroundWatch = null;
  child?.kill();
}

function startTransferProbe(): void {
  if (process.env.POPP_TRANSFER_PROBE !== "1") return;
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission !== "media");
  });
  const dir = path.join(app.getPath("userData"), "probe", "in");
  fs.mkdirSync(dir, { recursive: true });
  log("transfer probe armed");
  const pending: unknown[] = [];
  const flush = () => {
    const window = win;
    if (!window || window.isDestroyed() || window.webContents.isLoading()) return;
    while (pending.length) window.webContents.send("secretary:probe", pending.shift());
  };
  const drain = () => {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        pending.push(JSON.parse(fs.readFileSync(file, "utf8")) as unknown);
        fs.unlinkSync(file);
        log(`probe file ${name}`);
      } catch (error) {
        log(`probe file ${name} ${messageOf(error)}`);
        try {
          fs.unlinkSync(file);
        } catch {
          // A bad command must not stop the watcher.
        }
      }
    }
    flush();
  };
  setInterval(drain, 100);
  win?.webContents.on("did-finish-load", flush);
}

function createWindow(): void {
  const chrome = secretaryChrome();
  win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 880,
    minHeight: 640,
    show: false,
    frame: chrome.frame,
    transparent: chrome.transparent,
    backgroundColor: "#05060a",
    alwaysOnTop: chrome.alwaysOnTop,
    resizable: chrome.resizable,
    minimizable: chrome.minimizable,
    maximizable: chrome.maximizable,
    fullscreenable: true,
    skipTaskbar: chrome.skipTaskbar,
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    title: APP_VISIBLE_NAME,
    icon: path.join(app.getAppPath(), "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      backgroundThrottling: false,
    },
  });
  applyTopmost();
  win.setMovable(true);
  win.setIgnoreMouseEvents(false);
  win.on("restore", () => applyWindowLevel());
  win.setMenu(null);
  const openHttps = (raw: string): boolean => {
    const url = externalHttpsUrl(raw);
    if (!url) return false;
    void shell.openExternal(url);
    log(`open external ${new URL(url).host}`);
    return true;
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openHttps(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (externalHttpsUrl(url)) {
      event.preventDefault();
      openHttps(url);
      return;
    }
    const current = win?.webContents.getURL() ?? "";
    const local = url.startsWith("file:") || url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:");
    if (!local && url !== current) event.preventDefault();
  });
  // A right-click on the custom title bar is a Windows non-client click. Letting
  // the system menu run re-raises this window in a loop.
  win.on("system-context-menu", (event) => {
    event.preventDefault();
  });
  win.once("ready-to-show", () => {
    win?.show();
    ensureTray();
    startForegroundWatch();
  });
  const dev = process.env.GROK_UI_DEV_SERVER;
  if (dev) void win.loadURL(dev);
  else void win.loadFile(path.join(__dirname, "../dist/index.html"));
  win.on("closed", () => {
    win = null;
  });
}

function keepOverlayVisible(): void {
  const effect = overlayEffect("switch");
  if (!win || effect.alwaysOnTop) return;
  applyTopmost();
}

function restoreOverlay(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.show();
}

async function focusGrokWindow(): Promise<boolean> {
  if (process.platform !== "win32") {
    log("focus grok skipped platform");
    return false;
  }
  const result = await runCapture(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resource("windows", "focus-grok.ps1")],
    8000,
  );
  const parsed = lastJson(result.out);
  const focused = parsed?.focused === true;
  log(`focus grok focused=${focused}`);
  return focused;
}

function focusOwnWindow(): void {
  if (!win) return;
  applyTopmost();
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  log("show popbot");
}

function applyHalf(side: "left" | "right") {
  if (!win) return null;
  if (win.isFullScreen()) win.setFullScreen(false);
  applyTopmost();
  const layout = halfLayout(screen.getDisplayMatching(win.getBounds()).workArea, side);
  win.setBounds(layout.ours);
  win.show();
  return layout;
}

async function placeGrokBeside(side: "left" | "right", hint = ""): Promise<boolean> {
  const layout = applyHalf(side);
  if (!layout || process.platform !== "win32") return false;
  const result = await runCapture(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      resource("windows", "place-grok.ps1"),
      "-X",
      String(layout.other.x),
      "-Y",
      String(layout.other.y),
      "-Width",
      String(layout.other.width),
      "-Height",
      String(layout.other.height),
      "-Hint",
      hint,
    ],
    8000,
  );
  const parsed = lastJson(result.out);
  log(`half ${side} grok moved=${parsed?.moved === true}`);
  return parsed?.moved === true;
}

function applyCompact(on: boolean): void {
  if (!win) return;
  if (on) {
    if (win.isFullScreen()) win.setFullScreen(false);
    applyTopmost();
    win.setMinimumSize(880, 640);
    win.setSize(1100, 800);
  } else {
    applyTopmost();
    win.setMinimumSize(880, 640);
  }
  win.show();
}

function ensureTray(): void {
  if (tray) return;
  const iconPath = path.join(app.getAppPath(), "build", "icon.png");
  if (!fs.existsSync(iconPath)) return;
  const image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) return;
  tray = new Tray(image.resize({ width: 16, height: 16 }));
  tray.setToolTip(APP_VISIBLE_NAME);
  refreshTray();
  let trayRightClick = false;
  tray.on("right-click", () => {
    trayRightClick = true;
  });
  tray.on("click", () => {
    if (trayRightClick) {
      trayRightClick = false;
      return;
    }
    restoreOverlay();
  });
}

function refreshTray(): void {
  if (!tray) return;
  const settings = readSettings();
  const toggle = (partial: Partial<Settings>) => {
    const next = writeSettings({ ...readSettings(), ...partial });
    if (partial.launchAtStartup !== undefined && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: next.launchAtStartup });
    }
    applyTopmost();
    refreshTray();
    win?.webContents.send("tray-patch", partial);
  };
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Settings", click: () => openSettingsFromTray() },
      { label: "Scans", click: () => reveal("tray-scans") },
      { label: "xAI key", click: () => reveal("tray-key") },
      { label: "Emotes", click: () => reveal("tray-emotes") },
      {
        label: "Always on top",
        type: "checkbox",
        checked: settings.alwaysOnTop,
        click: (item) => toggle({ alwaysOnTop: item.checked }),
      },
      {
        label: "Keep Popp Bot above Grok Bot",
        type: "checkbox",
        checked: settings.stayAboveGrok,
        click: (item) => toggle({ stayAboveGrok: item.checked }),
      },
      {
        label: "Start with Windows",
        type: "checkbox",
        checked: settings.launchAtStartup,
        click: (item) => toggle({ launchAtStartup: item.checked }),
      },
      {
        label: "Random fun emote while idle",
        type: "checkbox",
        checked: settings.funEmotes,
        click: (item) => toggle({ funEmotes: item.checked }),
      },
      { label: "About", click: () => reveal("tray-about") },
      { type: "separator" },
      { label: "Show", click: () => restoreOverlay() },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
}

function appDeskPaths() {
  return { ...deskPaths(process.env), settingsFile: settingsPath() };
}

function promptLinkFor(chatUrl: string, text: string): string | null {
  const target = summonTarget(chatUrl);
  if (!target.ok) return null;
  let id = "";
  try {
    id = new URL(target.url).searchParams.get("id") ?? "";
  } catch {
    return null;
  }
  if (!id) return null;
  const single = text.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 1000);
  if (!single) return null;
  return `grokbot://app/v1/prompt?id=${id}&text=${encodeURIComponent(single)}`;
}

async function runMessage(text: string): Promise<{ code: number; out: string }> {
  if (process.platform !== "win32") return { code: 1, out: '{"ok":false,"method":"fallback","error":"not_windows"}' };
  const settings = readSettings();
  const learned = Buffer.from(
    JSON.stringify({ composer: settings.learnedComposer, send: settings.learnedSend }),
    "utf8",
  ).toString("base64");
  keepOverlayVisible();
  const result = await runCapture(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      resource("windows", "uia-message.ps1"),
      "-Text",
      text,
      "-BoxNames",
      settings.messageBoxNames,
      "-SendNames",
      settings.sendButtonNames,
      "-Learned",
      learned,
      "-LogFile",
      uiaLogPath(),
    ],
    20000,
  );
  keepOverlayVisible();
  return result;
}

function uiaLogPath(): string {
  const dir = path.join(app.getPath("userData"), "logs");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, "uia.log");
}

async function runUia(
  action: "discover" | "learn" | "invoke",
  which: "call" | "hangup" | "mute" | "unmute",
): Promise<{ code: number; out: string }> {
  if (process.platform !== "win32") return { code: 1, out: '{"ok":false,"method":"fallback","error":"not_windows"}' };
  const settings = readSettings();
  const learned = which === "call" ? settings.learnedCall : which === "hangup" ? settings.learnedHangup : null;
  const names =
    which === "call"
      ? settings.callButtonNames
      : which === "hangup"
        ? settings.hangupButtonNames
        : which === "mute"
          ? "Mute"
          : "Unmute";
  const learnedArg = Buffer.from(JSON.stringify(learned ?? {}), "utf8").toString("base64");
  if (action === "invoke") keepOverlayVisible();
  const result = await runCapture(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      resource("windows", "uia-call.ps1"),
      "-Action",
      action,
      "-Which",
      which,
      "-Names",
      names,
      "-Learned",
      learnedArg,
      "-LogFile",
      uiaLogPath(),
    ],
    action === "learn" ? 25000 : 15000,
  );
  if (action === "invoke") keepOverlayVisible();
  const summary = result.out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .at(-1);
  log(`uia ${action} ${which} ${summary ?? "no-json"}`);
  return result;
}

function lastJson(raw: string): Record<string, unknown> | null {
  const line = raw
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter((item) => item.startsWith("{"))
    .at(-1);
  if (!line) return null;
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function runCapture(bin: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { windowsHide: true, env: { ...process.env, POPP_PID: String(process.pid) } });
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

function sidecarPythonCandidates(): string[] {
  const bins: string[] = [];
  const fromEnv = process.env.GROK_UI_PYTHON?.trim() ?? "";
  if (fromEnv) bins.push(fromEnv);
  const local = process.env.LOCALAPPDATA;
  if (local) {
    const venv = path.join(local, "Grok UI", "sidecar-venv", "Scripts", "python.exe");
    if (fs.existsSync(venv)) bins.push(venv);
  }
  bins.push(...(process.platform === "win32" ? ["py", "python", "python3"] : ["python3", "python"]));
  return bins;
}

function sidecarPrompt(): string {
  const names = ["Popp Bot", ...BOTS.map((bot) => bot.name).filter((name) => name && name !== "Popp Bot")];
  return names.join(", ").slice(0, 800);
}

async function probeSidecar(): Promise<void> {
  for (const bin of sidecarPythonCandidates()) {
    const result = await runCapture(bin, ["-c", "import faster_whisper; print('ok')"], 20000);
    if (result.code === 0 && result.out.includes("ok")) {
      pythonBin = bin;
      log(`stt sidecar available via ${bin}`);
      const started = Date.now();
      log(`sidecar spawn ${bin}`);
      void ensureSidecar()
        .then(() => log(`sidecar ready device=${sidecarDevice} ms=${Date.now() - started}`))
        .catch((error: unknown) => log(`sidecar spawn failed ${messageOf(error)}`));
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
    const child = spawn(pythonBin, [resource("sidecar", "faster_whisper_server.py")], {
      windowsHide: true,
      env: {
        ...process.env,
        GROK_UI_WHISPER_MODEL: process.env.GROK_UI_WHISPER_MODEL?.trim() || "small.en",
        GROK_UI_WHISPER_PROMPT: `Popp Bot, pop bot, hop bot, up bot, papa bot, pot bot, ${sidecarPrompt()}`.slice(0, 800),
        HF_HUB_DISABLE_SYMLINKS_WARNING: "1",
      },
    });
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
          const modelName = (message as { model?: string }).model ?? "small.en";
          const cuda = (message as { cuda?: number }).cuda ?? 0;
          log(`sidecar ready device=${sidecarDevice} model=${modelName} cuda=${cuda}`);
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
    child.stderr.on("data", (chunk: Buffer) => {
      const line = chunk.toString("utf8").trim();
      if (line) log(`sidecar stderr ${line.slice(0, 400)}`);
    });
    child.on("exit", (code) => {
      log(`sidecar exit code=${code ?? "null"}`);
      sidecar = null;
      sidecarReady = false;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function sidecarRequest(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  await ensureSidecar();
  const child = sidecar;
  if (!child) throw new Error("faster-whisper is not running.");
  const id = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Sidecar timed out.")), 60000);
    const onData = (chunk: Buffer) => {
      consumeSidecar(chunk, (line) => {
        if (!line.trim()) return;
        try {
          const message = JSON.parse(line) as Record<string, unknown>;
          if (message.id !== id) return;
          clearTimeout(timer);
          child.stdout.off("data", onData);
          resolve(message);
        } catch {
          // Not a JSON line from the sidecar.
        }
      });
    };
    child.stdout.on("data", onData);
    child.stdin.write(`${JSON.stringify({ ...payload, id })}\n`);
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

let voiceCache: InstalledVoice[] | null = null;

async function installedVoices(script: string): Promise<InstalledVoice[]> {
  if (voiceCache) return voiceCache;
  if (process.platform !== "win32") return [];
  const result = await runCapture(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-List"],
    20000,
  );
  const parsed = lastJson(result.out);
  const rows = Array.isArray(parsed?.voices) ? parsed.voices : [];
  const voices: InstalledVoice[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as { name?: unknown; culture?: unknown; engine?: unknown };
    if (typeof record.name !== "string" || !record.name) continue;
    voices.push({
      name: record.name,
      culture: typeof record.culture === "string" ? record.culture : "",
      engine: record.engine === "winrt" ? "winrt" : "sapi",
    });
  }
  voiceCache = voices;
  return voices;
}

async function speakSapi(ssml: string, hints: string[], mode: "legacy" | "popp", pinned: string): Promise<Buffer> {
  const wav = path.join(app.getPath("temp"), `desk-${Date.now()}.wav`);
  const script = resource("windows", "sapi-speak.ps1");
  let voice = "";
  let engine = "";
  const hintList = mode === "popp" ? poppVoiceHints(pinned) : hints;
  if (mode === "popp") {
    const installed = await installedVoices(script);
    if (installed.length) {
      const pick = selectPoppVoice(installed, pinned);
      voice = pick.name;
      engine = pick.engine === "default" ? "" : pick.engine;
      log(`offline voice selected name="${pick.name || "default"}" via=${pick.via} engine=${pick.engine} matched="${pick.matched}"`);
    } else {
      log("offline voice list empty; script tries the Popp Bot order");
    }
  }
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-WavPath", wav, "-Hints", hintList.join("|")];
  if (voice) args.push("-Voice", voice);
  if (engine) args.push("-Engine", engine);
  const spoken = await new Promise<string>((resolve, reject) => {
    const child = spawn("powershell.exe", args, { windowsHide: true });
    let err = "";
    let out = "";
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err || "Windows voice failed."))));
    child.stdin.end(ssml);
  });
  const used = spoken
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("VOICE:") || line.startsWith("ENGINE:"));
  if (used.length) log(`offline voice used ${used.join(" ")}`);
  const bytes = fs.readFileSync(wav);
  fs.unlinkSync(wav);
  return bytes;
}

function personalityFile(): string {
  return path.join(app.getPath("userData"), "personality.json");
}

function readPersonalityFile(): PhraseBook {
  try {
    return parsePhraseBook(JSON.parse(fs.readFileSync(personalityFile(), "utf8")) as unknown);
  } catch {
    return parsePhraseBook(null);
  }
}

function writePersonalityFile(value: unknown): PhraseBook {
  const book = parsePhraseBook(value);
  fs.mkdirSync(path.dirname(personalityFile()), { recursive: true });
  fs.writeFileSync(personalityFile(), JSON.stringify(book, null, 2));
  return book;
}

interface StoredVoice {
  embedding: number[] | null;
  threshold: number;
  wakeThreshold: number;
  variants: string[];
}

function voiceFile(): string {
  return path.join(app.getPath("userData"), "voice-profile.bin");
}

function emptyVoice(): StoredVoice {
  return { embedding: null, threshold: SPEAKER_THRESHOLD, wakeThreshold: 0, variants: [] };
}

function readVoice(): StoredVoice {
  try {
    if (!fs.existsSync(voiceFile()) || !safeStorage.isEncryptionAvailable()) return emptyVoice();
    const parsed = JSON.parse(safeStorage.decryptString(fs.readFileSync(voiceFile()))) as Partial<StoredVoice>;
    return {
      embedding: Array.isArray(parsed.embedding) ? parsed.embedding.filter((item) => typeof item === "number") : null,
      threshold: typeof parsed.threshold === "number" ? parsed.threshold : SPEAKER_THRESHOLD,
      wakeThreshold: typeof parsed.wakeThreshold === "number" ? parsed.wakeThreshold : 0,
      variants: Array.isArray(parsed.variants) ? parsed.variants.filter((item) => typeof item === "string").slice(0, 12) : [],
    };
  } catch {
    return emptyVoice();
  }
}

function writeVoice(profile: StoredVoice): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("This PC has no secure place to store a voice profile.");
  fs.mkdirSync(path.dirname(voiceFile()), { recursive: true });
  fs.writeFileSync(voiceFile(), safeStorage.encryptString(JSON.stringify(profile)));
  log(`voice profile saved variants=${profile.variants.length} speaker=${profile.embedding?.length ? "yes" : "no"}`);
}

function voiceStatus() {
  const profile = readVoice();
  return {
    speakerEnrolled: Boolean(profile.embedding?.length),
    wakeTrained: profile.variants.length > 0,
    wakeThreshold: profile.wakeThreshold,
    variants: profile.variants,
    needsInstall: !profile.embedding?.length,
    note: SPEAKER_NEEDS_INSTALL,
  };
}

function registerIpc(): void {
  ipcMain.on("desk:log", (_event, line: string) => log(String(line ?? "").slice(0, 500)));
  ipcMain.handle("settings:get", () => readSettings());
  ipcMain.handle("settings:set", async (_event, value: unknown) => {
    const previous = readSettings();
    const settings = writeSettings(value);
    if (previous.botDeskEnabled && !settings.botDeskEnabled) await wipeBotDesk(appDeskPaths());
    if (settings.compactMode !== previous.compactMode) applyCompact(settings.compactMode);
    if (settings.stayAboveGrok !== previous.stayAboveGrok || settings.alwaysOnTop !== previous.alwaysOnTop) applyWindowLevel();
    return settings;
  });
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
    seedPoppBot();
    const dir = path.join(app.getPath("userData"), "characters");
    fs.mkdirSync(dir, { recursive: true });
    const template = path.join(dir, "TEMPLATE.json");
    if (!fs.existsSync(template)) fs.writeFileSync(template, JSON.stringify(NEW_BOT_TEMPLATE, null, 2));
    const editable = path.join(dir, "popp-bot.json");
    const bundled = path.join(app.isPackaged ? resource("characters") : path.join(app.getAppPath(), "public", "characters"), "popp-bot.json");
    if (!fs.existsSync(editable) && fs.existsSync(bundled)) fs.copyFileSync(bundled, editable);
    await shell.openPath(dir);
  });
  ipcMain.handle("startup:set", (_event, on: boolean) => {
    if (!app.isPackaged) return;
    app.setLoginItemSettings({ openAtLogin: Boolean(on) });
  });
  ipcMain.handle("stt:status", () => ({
    sidecarReady,
    sidecarInstalled: Boolean(pythonBin),
    device: sidecarDevice,
  }));
  ipcMain.handle("stt:transcribe", async (_event, pcmB64: string) => {
    try {
      sidecarQueue = sidecarQueue.then(() => transcribeSidecar(String(pcmB64)), () => transcribeSidecar(String(pcmB64)));
      const text = await sidecarQueue;
      return { ok: true, text };
    } catch (error) {
      return { ok: false, text: "", error: messageOf(error) };
    }
  });
  ipcMain.handle("personality:get", () => readPersonalityFile());
  ipcMain.handle("personality:set", (_event, value: unknown) => writePersonalityFile(value));
  ipcMain.handle("voice:status", () => voiceStatus());
  ipcMain.handle("voice:saveWake", (_event, payload: { wakeThreshold?: number; variants?: string[] }) => {
    const current = readVoice();
    writeVoice({
      ...current,
      wakeThreshold: typeof payload?.wakeThreshold === "number" ? payload.wakeThreshold : current.wakeThreshold,
      variants: Array.isArray(payload?.variants) ? payload.variants.filter((item) => typeof item === "string").slice(0, 12) : current.variants,
    });
    return voiceStatus();
  });
  ipcMain.handle("voice:delete", () => {
    if (fs.existsSync(voiceFile())) fs.unlinkSync(voiceFile());
    log("voice profile deleted");
    return voiceStatus();
  });
  ipcMain.handle("voice:verify", async (_event, pcmB64: string) => {
    const profile = readVoice();
    if (!profile.embedding?.length) return { decision: "open" as const, enrolled: false };
    try {
      const message = await sidecarRequest({ cmd: "embed", pcm_b64: String(pcmB64 ?? "") });
      const embedding = Array.isArray(message.embedding) ? message.embedding.filter((item): item is number => typeof item === "number") : [];
      if (message.ok !== true || !embedding.length) {
        log(`voice embed unavailable ${String(message.error ?? "missing")}`);
        return { decision: "open" as const, enrolled: true, error: "speechbrain-not-installed" };
      }
      const decision = speakerDecision({
        enrolled: true,
        similarity: cosine(profile.embedding, embedding),
        threshold: profile.threshold,
      });
      log(`desk speaker decision=${decision}`);
      return { decision, enrolled: true };
    } catch (error) {
      log(`voice embed unavailable ${messageOf(error)}`);
      return { decision: "open" as const, enrolled: true, error: "speechbrain-not-installed" };
    }
  });
  ipcMain.handle("window:control", (event, action: string) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) return false;
    window.setIgnoreMouseEvents(false);
    window.setMovable(true);
    const effect = windowControlEffect(String(action));
    if (effect === "minimize") {
      if (window.isFullScreen()) window.setFullScreen(false);
      window.setAlwaysOnTop(false);
      window.minimize();
    } else if (effect === "close") {
      window.setAlwaysOnTop(false);
      window.close();
    } else if (effect === "toggle-maximize") {
      if (window.isMaximized()) window.unmaximize();
      else window.maximize();
    } else if (effect === "toggle-fullscreen") {
      window.setFullScreen(!window.isFullScreen());
    }
    return window.isDestroyed() ? false : window.isFullScreen() || window.isMaximized();
  });
  ipcMain.handle("window:topmost", () => {
    if (!win) return false;
    // The always-on-top switch is saved first. This must not clear the Grok cover.
    applyWindowLevel();
    return win.isAlwaysOnTop();
  });
  ipcMain.handle("app:quit", () => {
    app.quit();
  });
  ipcMain.handle("tray:sync", () => {
    refreshTray();
  });
  ipcMain.handle("window:call-cover", (_event, on: boolean) => {
    callCover = Boolean(on);
    applyWindowLevel();
    if (callCover) raisePopp();
    return callCover;
  });
  ipcMain.handle("window:passthrough", () => {
    if (!win || win.isDestroyed()) return;
    if (chromeMousePassthrough()) return;
    win.setIgnoreMouseEvents(false);
    win.setMovable(true);
  });
  ipcMain.handle("audio:call-volume", async (_event, level: number) => {
    const { callSessionLevel } = await import("../secretary/call-volume");
    const clamped = callSessionLevel(Number(level));
    if (process.platform !== "win32") return { ok: false, detail: `before=none after=${clamped.toFixed(2)} note=WASAPI runs on Windows. The ceiling is 1.0.` };
    const script = resource("windows", "session-volume.ps1");
    const names = ["GrokBot", "Grok Bot"];
    const details: string[] = [];
    for (const name of names) {
      let pids: number[] = [];
      try {
        pids = (await import("node:child_process")).execSync(`powershell -NoProfile -Command "(Get-Process -Name '${name}' -ErrorAction SilentlyContinue).Id"`, { encoding: "utf8" })
          .split(/\s+/)
          .map((part) => Number(part))
          .filter((pid) => Number.isInteger(pid) && pid > 0);
      } catch {
        pids = [];
      }
      for (const pid of pids) {
        try {
          const out = (await import("node:child_process")).execSync(
            `powershell -NoProfile -ExecutionPolicy Bypass -File "${script}" -ProcessId ${pid} -Level ${clamped}`,
            { encoding: "utf8" },
          );
          details.push(out.trim());
        } catch (error) {
          details.push(messageOf(error));
        }
      }
    }
    const detail = details[0] || `before=none after=${clamped.toFixed(2)} note=No Grok Bot audio session yet. ISimpleAudioVolume cannot exceed 1.0.`;
    log(`call volume ${detail}`);
    return { ok: details.some((line) => line.includes("found=1")), detail };
  });
  ipcMain.handle("shell:openExternal", (_event, raw: string) => {
    const url = externalHttpsUrl(String(raw ?? ""));
    if (!url) return false;
    void shell.openExternal(url);
    log(`open external ${new URL(url).host}`);
    return true;
  });
  ipcMain.handle("grok:open", async () => {
    log("open grok bot clicked");
    if (await focusGrokWindow()) {
      log("open grok bot focused");
      raisePopp();
      return { ok: true, message: "Grok Bot is in front." };
    }
    log("open grok bot no window, launching");
    try {
      await shell.openExternal("grokbot://");
      log("open grok bot launch requested");
      raisePopp();
      return { ok: true, message: "Launching Grok Bot." };
    } catch (error) {
      const message = messageOf(error);
      log(`open grok bot launch failed ${message}`);
      return { ok: false, message };
    }
  });
  ipcMain.handle("grok:callWatch", async () => {
    if (process.platform !== "win32") return { ok: false, window: false, state: "unknown" as const, names: [] as string[] };
    const ran = await runCapture(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resource("windows", "uia-call.ps1"), "-Action", "watch", "-LogFile", uiaLogPath()],
      8000,
    );
    const parsed = lastJson(ran.out);
    const names = Array.isArray(parsed?.names) ? parsed.names.filter((name): name is string => typeof name === "string") : [];
    const state = parsed?.state === "live" || parsed?.state === "idle" ? parsed.state : "unknown";
    return { ok: parsed?.ok === true, window: parsed?.window === true, state, names };
  });
async function registryKeyExists(key: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("reg", ["query", key], { windowsHide: true, timeout: 2000 }, (error) => resolve(!error));
  });
}

/** HKCU or HKCR. Missing means grokbot:// is not installed, so openExternal must not run. */
async function grokbotProtocolRegistered(): Promise<boolean> {
  if (process.platform !== "win32") return false;
  const hkcu = await registryKeyExists("HKCU\\Software\\Classes\\grokbot");
  const hkcr = hkcu ? false : await registryKeyExists("HKCR\\grokbot");
  return grokbotProtocolReady({ hkcu, hkcr });
}

function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

ipcMain.handle("grok:summon", async (_event, payload: unknown) => {
    const request = typeof payload === "string" ? { url: payload, botName: "" } : (payload as { url?: unknown; botName?: unknown } | null);
    const url = String(request?.url ?? "");
    const botName = String(request?.botName ?? "");
    const target = summonTarget(url);
    if (!target.ok) return { ok: false, started: false, message: "That is not a Grok Bot chat link." };
    const registered = await grokbotProtocolRegistered();
    log(`summon ${botName || "bot"} registered=${registered}`);
    if (!registered) return { ok: false, started: false, message: "grokbot-unregistered" };
    try {
      keepOverlayVisible();
      raisePopp();
      const opened = await within(shell.openExternal(target.url).then(() => true), 1500);
      raisePopp();
      if (!opened) return { ok: false, started: false, message: "chat-open-timeout" };
      let invoked: { ok: boolean; method: "invoke" | "click" | "fallback" } = { ok: false, method: "fallback" };
      for (const wait of [200, 350]) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        const ran = await runUia("invoke", "call");
        invoked = invokeResult(ran.out);
        if (invoked.ok) break;
      }
      keepOverlayVisible();
      focusOwnWindow();
      raisePopp();
      if (invoked.ok) return { ok: true, started: true, message: "" };
      return { ok: true, started: false, message: "Tap Call in Grok Bot." };
    } catch (error) {
      return { ok: false, started: false, message: messageOf(error) };
    }
  });
  ipcMain.handle("grok:hangup", async () => {
    const ran = await runUia("invoke", "hangup");
    const invoked = invokeResult(ran.out);
    if (focusTarget(false) === "self") focusOwnWindow();
    return { ok: invoked.ok, method: invoked.method };
  });
  ipcMain.handle("grok:mute", async (_event, on: boolean) => {
    const fallback = async () => {
      const ran = await runUia("invoke", on ? "mute" : "unmute");
      const invoked = invokeResult(ran.out);
      return { ok: invoked.ok, method: invoked.method };
    };
    const result = await toggleGrokMuteViaHost(uiaHost, Boolean(on), fallback, log);
    log(`uia mute on=${Boolean(on)} ok=${result.ok} method=${result.method}`);
    return { ok: result.ok, method: result.method };
  });
  ipcMain.handle("grok:deliver", async (_event, payload: { url?: string; text?: string }) => {
    const target = summonTarget(String(payload?.url ?? ""));
    const text = String(payload?.text ?? "").replace(/\s+/g, " ").trim();
    if (!target.ok || !text) return { ok: false, sent: false, message: "Nothing to send." };
    const logUia = (line: string) => {
      try {
        fs.appendFileSync(uiaLogPath(), `${new Date().toISOString()} ${line}\n`);
      } catch {
        // The desk log is optional.
      }
    };
    try {
      keepOverlayVisible();
      logUia(`deliver open ${target.url}`);
      await shell.openExternal(target.url);
      await new Promise((resolve) => setTimeout(resolve, 700));
      const ran = await runMessage(text);
      logUia(`deliver uia ${ran.out.replace(/\s+/g, " ").slice(0, 400)}`);
      const invoked = invokeResult(ran.out);
      keepOverlayVisible();
      if (invoked.ok) return { ok: true, sent: true, message: "" };
      const prompt = promptLinkFor(target.url, text);
      if (prompt) {
        logUia("deliver fallback prompt link");
        await shell.openExternal(prompt);
        return { ok: true, sent: false, message: "Filled the composer. Send was not pressed." };
      }
      return { ok: false, sent: false, message: "Could not deliver the message." };
    } catch (error) {
      return { ok: false, sent: false, message: messageOf(error) };
    }
  });
  ipcMain.handle("voices:list", async () => {
    const script = resource("windows", "sapi-speak.ps1");
    return installedVoices(script);
  });
  ipcMain.handle("updates:activity", (_event, payload: { callActive?: boolean; idle?: boolean }) => {
    noteDeskActivity({ callActive: Boolean(payload?.callActive), idle: Boolean(payload?.idle) });
    return currentUpdateStatus();
  });
  ipcMain.handle("uia:learn", async (_event, which: string) => {
    const kind = which === "hangup" || which === "composer" || which === "send" ? which : "call";
    const ran = await runUia("learn", kind === "hangup" ? "hangup" : "call");
    const parsed = parseUiaPayload(ran.out);
    const button = parseLearnedButton(parsed?.button);
    if (parsed?.ok === true && button && (button.name || button.automationId)) {
      const settings = readSettings();
      const patch =
        kind === "hangup"
          ? { learnedHangup: button }
          : kind === "composer"
            ? { learnedComposer: button }
            : kind === "send"
              ? { learnedSend: button }
              : { learnedCall: button };
      writeSettings({ ...settings, ...patch });
      return { ok: true, button, message: `Saved ${button.name || button.automationId}.` };
    }
    return {
      ok: false,
      button: null,
      message: parsed?.error === "timeout" ? "No click within 20 seconds." : "Could not read that control.",
    };
  });
  ipcMain.handle("uia:discover", async () => {
    const ran = await runUia("discover", "call");
    const parsed = parseUiaPayload(ran.out);
    const count = typeof parsed?.count === "number" ? parsed.count : 0;
    return {
      ok: parsed?.ok === true,
      message: parsed?.ok === true ? `Logged ${count} buttons. See uia.log on this PC.` : "Grok Bot was not in a visible window.",
    };
  });
  ipcMain.handle("window:restore", () => {
    restoreOverlay();
  });
  ipcMain.handle("layout:compact", (_event, on: boolean) => {
    applyCompact(Boolean(on));
  });
  ipcMain.handle("layout:half", async (_event, payload: { side?: string; hint?: string }) => {
    const side = payload?.side === "right" ? "right" : "left";
    const moved = await placeGrokBeside(side, String(payload?.hint ?? ""));
    return { ok: true, moved };
  });
  ipcMain.handle("grok:mirror", async () => {
    if (process.platform !== "win32") {
      return { ok: false, lines: [], note: "The chat mirror only runs on Windows." };
    }
    const result = await runCapture(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resource("windows", "mirror-grok.ps1")],
      8000,
    );
    const parsed = lastJson(result.out);
    const lines = Array.isArray(parsed?.lines) ? parsed.lines.filter((line): line is string => typeof line === "string") : [];
    return {
      ok: parsed?.ok === true,
      lines: lines.map((line) => line.replace(/\bxai-[A-Za-z0-9_-]{6,}\b/g, "xai-…").slice(0, 400)),
      note: typeof parsed?.note === "string" ? parsed.note : "Could not read the Grok Bot window.",
    };
  });
  ipcMain.handle("botdesk:status", () => viewStatus(appDeskPaths(), Date.now()));
  ipcMain.handle("botdesk:wipe", () => wipeBotDesk(appDeskPaths()));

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

  let grokVolumeRaised = false;
  ipcMain.handle("secretary:poll", async () => {
    try {
      const snap = await uiaHost.request({ cmd: "snapshot" });
      const audio = await uiaHost.request({ cmd: "audio" });
      const result = buildSecretaryPollResult(snap, audio);
      if (result.hangup && !grokVolumeRaised) {
        grokVolumeRaised = true;
        const volume = await raiseGrokVolumeViaHost(uiaHost, log);
        if (!volume.ok) grokVolumeRaised = false;
      }
      if (!result.hangup) grokVolumeRaised = false;
      return result;
    } catch (error) {
      log(`secretary poll ${messageOf(error)}`);
      return { ok: false, startName: "", hangupName: "", connecting: false, windows: 0, signals: [], candidates: [], renderPeak: 0, sessions: [] };
    }
  });
  ipcMain.handle("secretary:drive", async (_event, payload: unknown) => {
    try {
      return await driveCall(parseActions(payload), createHostPort(uiaHost));
    } catch (error) {
      log(`secretary drive ${messageOf(error)}`);
      return { ok: false, clicks: [] as string[], error: "drive_failed" };
    } finally {
      raisePopp();
    }
  });
  ipcMain.handle("overlay:interact", () => {
    if (!win) return;
    applyTopmost();
    win.setIgnoreMouseEvents(false);
  });
  ipcMain.handle("overlay:layout", () => {
    if (!win) return;
    applyTopmost();
  });

  ipcMain.handle(
    "speak",
    async (
      _event,
      payload: {
        id: string;
        text: string;
        voice: VoiceSettings;
        preference: TtsPreference;
        voiceMode?: "popp" | "legacy";
        pinnedVoice?: string;
      },
    ) => {
      if (!secretaryChrome().speaks) {
        log("speak skipped");
        return { silent: true, provider: "none" };
      }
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
                voiceId: payload.voice.xaiVoiceId || "leo",
                speed: payload.voice.xaiSpeed || 0.88,
                signal: controller.signal,
              });
              if (bytes.byteLength < 64) throw new Error("xAI speech returned silence.");
              log(`speak xai bytes=${bytes.byteLength} voice=${payload.voice.xaiVoiceId || "leo"}`);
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
              const mode = payload.voiceMode === "popp" ? "popp" : "legacy";
              const ssml = buildSapiSsml(
                payload.text,
                payload.voice.offlinePitch,
                payload.voice.offlineRate,
                "en-US",
              );
              const bytes = await speakSapi(ssml, payload.voice.offlineVoiceHints ?? [], mode, payload.pinnedVoice ?? "");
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
    seedPoppBot();
    registerIpc();
    createWindow();
    void probeSidecar();
    uiaHost.start();
    try {
      globalShortcut.register("CommandOrControl+Shift+S", () => openSettingsFromTray());
    } catch (error) {
      log(`shortcut ${messageOf(error)}`);
    }
    const settings = readSettings();
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.launchAtStartup });
    startTransferProbe();
    startScanHost(log, () => vault.get("xai"));
    void setupUpdates({ packaged: app.isPackaged, log });
  });
}

app.on("window-all-closed", () => {
  sidecar?.kill();
  uiaHost.stop();
  stopForegroundWatch();
  stopScanHost();
  app.quit();
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  uiaHost.stop();
  stopForegroundWatch();
  stopScanHost();
});
