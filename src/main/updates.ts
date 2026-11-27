import { app, BrowserWindow } from "electron";
import { messageOf } from "../core/errors";

export type UpdatePhase = "idle" | "checking" | "downloading" | "ready" | "none" | "error";

export interface UpdateStatus {
  phase: UpdatePhase;
  currentVersion: string;
  version: string;
  message: string;
}

const GITHUB_FEED = {
  provider: "github" as const,
  owner: "jamiepopp12",
  repo: "grok-bot-ui",
};

const CHECK_EVERY_MS = 3 * 60 * 60 * 1000;

let status: UpdateStatus = {
  phase: "idle",
  currentVersion: "",
  version: "",
  message: "",
};
let wired = false;
let timer: ReturnType<typeof setInterval> | null = null;

function publish(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send("update-status", status);
  }
}

function setStatus(next: Partial<UpdateStatus>): void {
  status = { ...status, ...next };
  publish();
}

export function currentUpdateStatus(): UpdateStatus {
  return { ...status, currentVersion: app.getVersion() };
}

async function wire(log: (line: string) => void): Promise<void> {
  if (wired) return;
  const { autoUpdater } = await import("electron-updater");
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.setFeedURL(GITHUB_FEED);
  autoUpdater.on("checking-for-update", () => {
    log("checking GitHub releases");
    setStatus({ phase: "checking", message: "Checking GitHub releases…" });
  });
  autoUpdater.on("update-available", (info: { version?: string }) => {
    log(`update available ${info.version ?? ""}`);
    setStatus({
      phase: "downloading",
      version: info.version ?? "",
      message: "Downloading the update…",
    });
  });
  autoUpdater.on("update-not-available", () => {
    log("no update");
    setStatus({ phase: "none", message: "You're on the latest version." });
  });
  autoUpdater.on("update-downloaded", (info: { version?: string }) => {
    log("update downloaded");
    setStatus({
      phase: "ready",
      version: info.version ?? status.version,
      message: "Update ready",
    });
  });
  autoUpdater.on("error", (error: Error) => {
    const message = messageOf(error);
    log(`update ${message}`);
    setStatus({ phase: "error", message });
  });
  wired = true;
}

export async function setupUpdates(options: { packaged: boolean; log: (line: string) => void }): Promise<void> {
  status.currentVersion = app.getVersion();
  if (!options.packaged) {
    setStatus({ phase: "none", message: "Updates run in the installed app." });
    return;
  }
  await wire(options.log);
  if (!timer) timer = setInterval(() => void checkForUpdatesNow(options.log), CHECK_EVERY_MS);
  await checkForUpdatesNow(options.log);
}

export async function checkForUpdatesNow(log: (line: string) => void = () => undefined): Promise<UpdateStatus> {
  status.currentVersion = app.getVersion();
  if (!app.isPackaged) {
    setStatus({ phase: "none", message: "Updates run in the installed app." });
    return currentUpdateStatus();
  }
  try {
    await wire(log);
    const { autoUpdater } = await import("electron-updater");
    await autoUpdater.checkForUpdates();
  } catch (error) {
    const message = messageOf(error);
    log(`update ${message}`);
    setStatus({ phase: "error", message });
  }
  return currentUpdateStatus();
}

export async function installDownloadedUpdate(): Promise<void> {
  if (status.phase !== "ready") return;
  const { autoUpdater } = await import("electron-updater");
  autoUpdater.quitAndInstall(false, true);
}
