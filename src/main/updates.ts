import { messageOf } from "../core/errors";

/**
 * Checks a generic electron-updater feed. Does nothing when the feed is blank,
 * so a normal install never phones home.
 */
export async function checkForAppUpdates(options: {
  feedUrl: string;
  packaged: boolean;
  log: (line: string) => void;
}): Promise<void> {
  const feed = options.feedUrl.trim();
  if (!feed) return;
  if (!options.packaged) {
    options.log("updates stay off until the app is installed");
    return;
  }
  try {
    const { autoUpdater } = await import("electron-updater");
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.setFeedURL({ provider: "generic", url: feed });
    autoUpdater.removeAllListeners();
    autoUpdater.on("error", (error: Error) => options.log(`update ${messageOf(error)}`));
    autoUpdater.on("update-available", () => options.log("update available"));
    autoUpdater.on("update-not-available", () => options.log("no update"));
    autoUpdater.on("update-downloaded", () => options.log("update downloaded; it installs when the desk quits"));
    await autoUpdater.checkForUpdates();
  } catch (error) {
    options.log(`update ${messageOf(error)}`);
  }
}
