import os from "node:os";
import path from "node:path";

export interface DeskPaths {
  root: string;
  lockFile: string;
  profileDir: string;
  outDir: string;
  daemonFile: string;
  socketPath: string;
  settingsFile: string;
}

export function deskPaths(env: NodeJS.ProcessEnv = process.env, rootOverride?: string, settingsOverride?: string): DeskPaths {
  const home = env.USERPROFILE || env.HOME || os.homedir();
  const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const roaming = env.APPDATA || path.join(home, "AppData", "Roaming");
  const root = rootOverride || path.join(local, "GrokBotUI", "botdesk");
  return {
    root,
    lockFile: path.join(root, "lock.json"),
    profileDir: path.join(root, "profile"),
    outDir: path.join(root, "out"),
    daemonFile: path.join(root, "daemon.json"),
    socketPath: process.platform === "win32" ? "\\\\.\\pipe\\GrokBotUI-botdesk" : path.join(root, "daemon.sock"),
    settingsFile: settingsOverride || path.join(roaming, "Grok UI", "settings.json"),
  };
}
