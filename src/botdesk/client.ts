import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import crypto from "node:crypto";
import type { DeskPaths } from "./paths";

export interface DaemonInfo {
  pid: number;
  token: string;
}

export function readDaemon(paths: DeskPaths): DaemonInfo | null {
  try {
    const raw = JSON.parse(fs.readFileSync(paths.daemonFile, "utf8")) as Partial<DaemonInfo>;
    if (!raw || typeof raw.pid !== "number" || typeof raw.token !== "string" || !raw.token) return null;
    if (!pidAlive(raw.pid)) {
      fs.rmSync(paths.daemonFile, { force: true });
      return null;
    }
    return { pid: raw.pid, token: raw.token };
  } catch {
    return null;
  }
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function spawnDaemon(): void {
  const script = process.argv[1];
  if (!script) return;
  const child = spawn(process.execPath, [script, "--internal-daemon"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  child.unref();
}

export function newToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

export function requestDaemon(paths: DeskPaths, payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
  const info = readDaemon(paths);
  if (!info) return Promise.resolve({ ok: false, error: "browser" });
  return new Promise((resolve) => {
    const socket = net.connect(paths.socketPath);
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ ok: false, error: "browser" });
    }, timeoutMs);
    let buffer = "";
    socket.on("connect", () => {
      socket.write(`${JSON.stringify({ ...payload, token: info.token })}\n`);
    });
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      clearTimeout(timer);
      socket.end();
      try {
        resolve(JSON.parse(buffer.slice(0, end)) as Record<string, unknown>);
      } catch {
        resolve({ ok: false, error: "browser" });
      }
    });
    socket.on("error", () => {
      clearTimeout(timer);
      resolve({ ok: false, error: "browser" });
    });
  });
}

export async function shutdownDaemon(paths: DeskPaths): Promise<void> {
  if (!readDaemon(paths)) return;
  await requestDaemon(paths, { op: "shutdown" }, 3000);
}
