import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow } from "electron";
import { messageOf } from "../core/errors";
import { mayInstallUpdate, UPDATE_CHECK_MS } from "../core/update-gate";

export type UpdatePhase = "idle" | "checking" | "downloading" | "ready" | "installed" | "none" | "error";

export interface UpdateStatus {
  phase: UpdatePhase;
  currentVersion: string;
  version: string;
  message: string;
  /** ISO time of the last completed check. Empty until a check finishes. */
  checkedAt: string;
}

const GITHUB_FEED = {
  provider: "github" as const,
  owner: "jamiepopp12",
  repo: "grok-bot-ui",
};

let status: UpdateStatus = {
  phase: "idle",
  currentVersion: "",
  version: "",
  message: "",
  checkedAt: "",
};
let wired = false;
let timer: ReturnType<typeof setInterval> | null = null;
let installing = false;
let activity = { callActive: false, idle: false };

function updaterLog(line: string): void {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "updater.log"), `${new Date().toISOString()} ${line}\n`);
  } catch {
    // A log failure must not block the desk.
  }
}

function pendingPath(): string {
  return path.join(app.getPath("userData"), "update-pending.json");
}

function readPending(): string {
  try {
    const parsed = JSON.parse(fs.readFileSync(pendingPath(), "utf8")) as { version?: string };
    return typeof parsed.version === "string" ? parsed.version : "";
  } catch {
    return "";
  }
}

function writePending(version: string): void {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(pendingPath(), JSON.stringify({ version }));
}

function clearPending(): void {
  fs.rmSync(pendingPath(), { force: true });
}

function publish(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send("update-status", status);
  }
}

function setStatus(next: Partial<UpdateStatus>): void {
  status = { ...status, ...next };
  publish();
}

function noteChecked(): void {
  setStatus({ checkedAt: new Date().toISOString() });
}

export function currentUpdateStatus(): UpdateStatus {
  return { ...status, currentVersion: app.getVersion() };
}

export function noteDeskActivity(next: { callActive: boolean; idle: boolean }): void {
  activity = { callActive: Boolean(next.callActive), idle: Boolean(next.idle) };
  if (status.phase === "ready") void installIfAllowed("idle");
}

function gateFor(quitting: boolean) {
  return mayInstallUpdate({
    callActive: activity.callActive,
    idle: activity.idle,
    quitting,
    downloaded: status.phase === "ready",
  });
}

async function installIfAllowed(reason: "idle" | "quit"): Promise<void> {
  const allowed = gateFor(reason === "quit");
  updaterLog(`install gate ${reason} allowed=${allowed} call=${activity.callActive} idle=${activity.idle} phase=${status.phase}`);
  if (!allowed || installing || status.phase !== "ready") return;
  installing = true;
  try {
    writePending(status.version || app.getVersion());
    const { autoUpdater } = await import("electron-updater");
    updaterLog(`silent install ${status.version}`);
    autoUpdater.quitAndInstall(true, true);
  } catch (error) {
    installing = false;
    updaterLog(`install failed ${messageOf(error)}`);
  }
}

async function wire(log: (line: string) => void): Promise<void> {
  if (wired) return;
  const { autoUpdater } = await import("electron-updater");
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.setFeedURL(GITHUB_FEED);
  autoUpdater.on("checking-for-update", () => {
    const line = "checking GitHub releases";
    log(line);
    updaterLog(line);
    setStatus({ phase: "checking", message: "Checking GitHub releases…" });
  });
  autoUpdater.on("update-available", (info: { version?: string }) => {
    const line = `update available ${info.version ?? ""}`;
    log(line);
    updaterLog(line);
    noteChecked();
    setStatus({ phase: "downloading", version: info.version ?? "", message: "Downloading the update…" });
  });
  autoUpdater.on("update-not-available", () => {
    log("no update");
    updaterLog("no update");
    noteChecked();
    setStatus({ phase: "none", message: "You're on the latest version." });
  });
  autoUpdater.on("update-downloaded", (info: { version?: string }) => {
    const version = info.version ?? status.version;
    log(`update downloaded ${version}`);
    updaterLog(`update downloaded ${version}`);
    setStatus({ phase: "ready", version, message: "Update downloaded" });
    void installIfAllowed("idle");
  });
  autoUpdater.on("error", (error: Error) => {
    const message = messageOf(error);
    log(`update ${message}`);
    updaterLog(`error ${message}`);
    noteChecked();
    setStatus({ phase: "error", message });
  });
  app.on("before-quit", (event) => {
    if (installing) return;
    if (!gateFor(true)) {
      updaterLog(`quit skipped call=${activity.callActive} phase=${status.phase}`);
      return;
    }
    event.preventDefault();
    void installIfAllowed("quit");
  });
  wired = true;
}

export async function setupUpdates(options: { packaged: boolean; log: (line: string) => void }): Promise<void> {
  status.currentVersion = app.getVersion();
  const pending = readPending();
  if (pending && pending === app.getVersion()) {
    clearPending();
    updaterLog(`relaunched on ${pending}`);
    setStatus({ phase: "installed", version: pending, message: `Updated to ${pending}` });
  }
  if (!options.packaged) {
    if (status.phase !== "installed") setStatus({ phase: "none", message: "Updates run in the installed app." });
    return;
  }
  await wire(options.log);
  if (!timer) timer = setInterval(() => void checkForUpdatesNow(options.log), UPDATE_CHECK_MS);
  await checkForUpdatesNow(options.log);
}

export async function checkForUpdatesNow(log: (line: string) => void = () => undefined): Promise<UpdateStatus> {
  status.currentVersion = app.getVersion();
  if (!app.isPackaged) {
    if (status.phase !== "installed") setStatus({ phase: "none", message: "Updates run in the installed app." });
    return currentUpdateStatus();
  }
  try {
    await wire(log);
    const { autoUpdater } = await import("electron-updater");
    await autoUpdater.checkForUpdates();
  } catch (error) {
    const message = messageOf(error);
    log(`update ${message}`);
    updaterLog(`error ${message}`);
    noteChecked();
    setStatus({ phase: "error", message });
  }
  return currentUpdateStatus();
}

export async function installDownloadedUpdate(): Promise<void> {
  await installIfAllowed("idle");
}
