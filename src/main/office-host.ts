import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { app, BrowserWindow, ipcMain, Notification, safeStorage, shell } from "electron";
import { externalHttpsUrl } from "../core/external-link";
import { redactSecrets } from "../core/errors";
import type { OfficeLauncher, Settings } from "../core/types";
import { effectiveLaunchers, launchersFromShortcuts, quoteFolderCandidates } from "../office/launch";
import { OAUTH_PORT, parseOAuthCallback, redactOfficeLog } from "../office/oauth";
import { OfficeService } from "../office/service";
import { resolveNotesDir } from "../office/notes";
import type { NoteFile, OfficeCommand, OfficePrefs, OfficeProvider, Reminder, StoredAccount } from "../office/types";
import { scanAiBudget, scanNoteAi, scanOrderSources } from "./scan-host";

interface OfficeHostDeps {
  log: (line: string) => void;
  readSettings: () => Settings;
  writeSettings: (value: unknown) => Settings;
  xaiKey: () => Promise<string | null>;
  window: () => BrowserWindow | null;
}

let timer: NodeJS.Timeout | null = null;
let service: OfficeService | null = null;

function officeDir(): string {
  return path.join(app.getPath("userData"), "office");
}

function userData(): string {
  return app.getPath("userData");
}

function homeDir(): string {
  return process.env.USERPROFILE || process.env.HOME || "";
}

function tokenFile(): string {
  return path.join(userData(), "secrets", "office-tokens.bin");
}

function readBag(): Record<string, StoredAccount> {
  if (!fs.existsSync(tokenFile()) || !safeStorage.isEncryptionAvailable()) return {};
  try {
    const parsed = JSON.parse(safeStorage.decryptString(fs.readFileSync(tokenFile()))) as Record<string, StoredAccount>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeBag(bag: Record<string, StoredAccount>): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("This PC has no secure place to store a sign-in.");
  fs.mkdirSync(path.dirname(tokenFile()), { recursive: true });
  fs.writeFileSync(tokenFile(), safeStorage.encryptString(JSON.stringify(bag)), { mode: 0o600 });
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function prefsOf(settings: Settings): OfficePrefs {
  return {
    meetingLeadMin: settings.meetingLeadMin,
    weatherLabel: settings.weatherLabel,
    weatherLat: settings.weatherLat,
    weatherLon: settings.weatherLon,
    notesDir: settings.notesDir,
    googleClientId: settings.googleClientId,
    microsoftClientId: settings.microsoftClientId,
    launchers: settings.launchers,
  };
}

function walkShortcuts(dir: string, out: { name: string; fullPath: string }[], depth: number): void {
  if (depth > 3 || !dir || !fs.existsSync(dir)) return;
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkShortcuts(full, out, depth + 1);
    else if (entry.name.toLowerCase().endsWith(".lnk")) out.push({ name: entry.name.replace(/\.lnk$/i, ""), fullPath: full });
  }
}

let launcherCache: { at: number; rows: OfficeLauncher[] } = { at: 0, rows: [] };

function cachedLaunchers(): OfficeLauncher[] {
  if (Date.now() - launcherCache.at < 60_000 && launcherCache.at) return launcherCache.rows;
  launcherCache = { at: Date.now(), rows: discoveredLaunchers() };
  return launcherCache.rows;
}

function discoveredLaunchers(): OfficeLauncher[] {
  const files: { name: string; fullPath: string }[] = [];
  walkShortcuts(path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs"), files, 0);
  walkShortcuts(path.join(process.env.ProgramData || "", "Microsoft", "Windows", "Start Menu", "Programs"), files, 0);
  const found = launchersFromShortcuts(files);
  const quotes = quoteFolderCandidates(homeDir()).find((folder) => {
    try {
      return fs.existsSync(folder) && fs.statSync(folder).isDirectory();
    } catch {
      return false;
    }
  });
  if (quotes) found.push({ id: "quotes", label: "Quotes", kind: "folder", target: quotes });
  return found;
}

function notesFolder(settings: Settings): string {
  return resolveNotesDir(settings, homeDir());
}

function listNoteFiles(dir: string): NoteFile[] {
  if (!fs.existsSync(dir)) return [];
  const names = fs.readdirSync(dir).filter((name) => /\.(md|txt)$/i.test(name));
  return names
    .map((name) => {
      const full = path.join(dir, name);
      let body = "";
      let at = "";
      try {
        body = fs.readFileSync(full, "utf8");
        at = fs.statSync(full).mtime.toISOString();
      } catch {
        body = "";
      }
      const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || name.replace(/\.(md|txt)$/i, "");
      const preview = body.replace(/^#.+$/m, "").replace(/\s+/g, " ").trim().slice(0, 160);
      return { name, title, at, preview };
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 40);
}

function waitForCode(state: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname !== "/oauth/callback") {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not found");
        return;
      }
      const parsed = parseOAuthCallback(url.search, state);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><meta charset=utf-8><title>Popp Bot</title><p>Popp Bot has the sign-in. You can close this window.</p>");
      server.close();
      if (parsed.ok) resolve(parsed.code);
      else reject(new Error(parsed.message));
    });
    const timerId = setTimeout(() => {
      server.close();
      reject(new Error("timeout"));
    }, 180_000);
    server.on("close", () => clearTimeout(timerId));
    server.on("error", () => {
      clearTimeout(timerId);
      reject(new Error("listener"));
    });
    server.listen(OAUTH_PORT, "127.0.0.1");
  });
}

function pushAlert(deps: OfficeHostDeps, alert: { title: string; body: string }): void {
  if (Notification.isSupported()) new Notification({ title: alert.title, body: alert.body.slice(0, 180) }).show();
  const win = deps.window();
  if (win && !win.isDestroyed()) win.webContents.send("office:alert", alert);
}

export function startOfficeHost(deps: OfficeHostDeps): void {
  if (service) return;
  const safeLog = (line: string) => deps.log(redactSecrets(redactOfficeLog(line)).slice(0, 240));
  service = new OfficeService({
    now: () => new Date(),
    fetch: globalThis.fetch,
    settings: () => prefsOf(deps.readSettings()),
    saveSettings(partial) {
      const current = deps.readSettings();
      deps.writeSettings({ ...current, ...partial });
    },
    tokens: {
      async get(provider) {
        return readBag()[provider] ?? null;
      },
      async set(provider, token) {
        const bag = readBag();
        bag[provider] = token;
        writeBag(bag);
      },
      async clear(provider) {
        const bag = readBag();
        delete bag[provider];
        writeBag(bag);
      },
    },
    remindersLoad() {
      return readJson<Reminder[]>(path.join(officeDir(), "reminders.json"), []);
    },
    remindersSave(items) {
      fs.mkdirSync(officeDir(), { recursive: true });
      fs.writeFileSync(path.join(officeDir(), "reminders.json"), `${JSON.stringify(items)}\n`);
    },
    headsLoad() {
      return readJson<{ ids?: string[] }>(path.join(officeDir(), "headsup.json"), {}).ids ?? [];
    },
    headsSave(ids) {
      fs.mkdirSync(officeDir(), { recursive: true });
      fs.writeFileSync(path.join(officeDir(), "headsup.json"), `${JSON.stringify({ ids })}\n`);
    },
    notesDir: () => notesFolder(deps.readSettings()),
    writeNote(fileName, body) {
      const dir = notesFolder(deps.readSettings());
      fs.mkdirSync(dir, { recursive: true });
      const safeName = path.basename(fileName).replace(/[^a-z0-9._-]/gi, "");
      if (!safeName.endsWith(".md") && !safeName.endsWith(".txt")) throw new Error("note name");
      fs.writeFileSync(path.join(dir, safeName), body);
    },
    listNotes: () => listNoteFiles(notesFolder(deps.readSettings())),
    launchers: () => effectiveLaunchers(deps.readSettings().launchers, cachedLaunchers()),
    async openPath(target) {
      const error = await shell.openPath(target);
      return error;
    },
    orders: () => scanOrderSources(),
    xaiKey: async () => (await deps.xaiKey()) ?? "",
    xaiSpend: () => scanAiBudget(),
    xaiNote: (tokensIn, tokensOut) => scanNoteAi(tokensIn, tokensOut),
    log: safeLog,
  });
  const tick = () => {
    void service?.tick().then((alerts) => {
      for (const alert of alerts) pushAlert(deps, alert);
    }).catch(() => safeLog("office tick failed"));
  };
  timer = setInterval(tick, 15_000);
  tick();

  ipcMain.handle("office:status", () => service?.statusLive());
  ipcMain.handle("office:command", (_event, command: OfficeCommand) => service?.handle(command) ?? { ok: false, speech: "The desk is not ready.", view: null, alert: null, dashboard: null, agenda: [], email: null, notes: [], dictate: false, reminders: [] });
  ipcMain.handle("office:disconnect", async (_event, provider: OfficeProvider) => {
    if (provider !== "google" && provider !== "microsoft") return { ok: false };
    await service?.disconnect(provider);
    return { ok: true };
  });
  ipcMain.handle("office:save", (_event, partial: Partial<OfficePrefs>) => {
    const current = deps.readSettings();
    const next = { ...current };
    if (typeof partial.meetingLeadMin === "number") next.meetingLeadMin = partial.meetingLeadMin;
    if (typeof partial.weatherLabel === "string") next.weatherLabel = partial.weatherLabel.slice(0, 80);
    if (typeof partial.weatherLat === "number") next.weatherLat = partial.weatherLat;
    if (typeof partial.weatherLon === "number") next.weatherLon = partial.weatherLon;
    if (typeof partial.notesDir === "string") next.notesDir = partial.notesDir.slice(0, 260);
    if (typeof partial.googleClientId === "string") next.googleClientId = partial.googleClientId.trim().slice(0, 200);
    if (typeof partial.microsoftClientId === "string") next.microsoftClientId = partial.microsoftClientId.trim().slice(0, 80);
    if (Array.isArray(partial.launchers)) next.launchers = partial.launchers.slice(0, 24);
    deps.writeSettings(next);
    return service?.statusLive();
  });
  ipcMain.handle("office:connect", async (_event, provider: OfficeProvider) => {
    if (!service || (provider !== "google" && provider !== "microsoft")) return { ok: false, message: "That account is not available." };
    const start = service.beginAuth(provider);
    if (!start.ok) return start;
    const url = externalHttpsUrl(start.url);
    if (!url) return { ok: false, message: "The sign-in address was not valid." };
    const pending = waitForCode(service.authState());
    try {
      await shell.openExternal(url);
    } catch {
      return { ok: false, message: "The browser did not open. Nothing was saved." };
    }
    try {
      const code = await pending;
      return await service.finishAuth(code);
    } catch (error) {
      const listener = error instanceof Error && error.message === "listener";
      return { ok: false, message: listener ? "Popp Bot could not listen on 127.0.0.1:47332. Close the other sign-in window and try again." : "Sign-in did not finish. Nothing was saved." };
    }
  });
}

export function stopOfficeHost(): void {
  if (timer) clearInterval(timer);
  timer = null;
  service = null;
}
