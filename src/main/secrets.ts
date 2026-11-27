import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app, safeStorage } from "electron";
import type { SecretName } from "../core/types";

const TARGETS: Record<SecretName, string> = {
  xai: "JarvisDesk/xai",
  elevenlabs: "JarvisDesk/elevenlabs",
};

function scriptPath(): string {
  const root = app.isPackaged ? process.resourcesPath : app.getAppPath();
  return path.join(root, "windows", "credman.ps1");
}

function secretFile(name: SecretName): string {
  return path.join(app.getPath("userData"), "secrets", `${name}.bin`);
}

function runCredman(action: "get" | "set" | "delete", target: string, secret?: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath(), "-Action", action, "-Target", target],
      { windowsHide: true },
    );
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (action === "get" && code === 2) {
        resolve(null);
        return;
      }
      if (code !== 0) {
        reject(new Error(Buffer.concat(err).toString("utf8").trim() || `Credential Manager exited ${code}`));
        return;
      }
      resolve(action === "get" ? Buffer.concat(out).toString("utf8") : "ok");
    });
    if (secret !== undefined) child.stdin.end(secret);
    else child.stdin.end();
  });
}

function readDpapi(name: SecretName): string | null {
  const file = secretFile(name);
  if (!fs.existsSync(file) || !safeStorage.isEncryptionAvailable()) return null;
  return safeStorage.decryptString(fs.readFileSync(file));
}

function writeDpapi(name: SecretName, value: string): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("This PC has no secure place to store a key.");
  }
  fs.mkdirSync(path.dirname(secretFile(name)), { recursive: true });
  fs.writeFileSync(secretFile(name), safeStorage.encryptString(value));
}

function deleteDpapi(name: SecretName): void {
  if (fs.existsSync(secretFile(name))) fs.unlinkSync(secretFile(name));
}

export class SecretVault {
  async get(name: SecretName): Promise<string | null> {
    if (process.platform === "win32") {
      try {
        const value = await runCredman("get", TARGETS[name]);
        if (value) return value;
      } catch {
        // DPAPI is the fallback when Credential Manager cannot be reached.
      }
    }
    return readDpapi(name);
  }

  async set(name: SecretName, value: string): Promise<void> {
    const trimmed = value.trim();
    if (!trimmed) throw new Error("The key is empty.");
    if (process.platform === "win32") {
      try {
        await runCredman("set", TARGETS[name], trimmed);
        deleteDpapi(name);
        return;
      } catch {
        writeDpapi(name, trimmed);
        return;
      }
    }
    writeDpapi(name, trimmed);
  }

  async delete(name: SecretName): Promise<void> {
    if (process.platform === "win32") {
      try {
        await runCredman("delete", TARGETS[name]);
      } catch {
        // Still remove the encrypted fallback.
      }
    }
    deleteDpapi(name);
  }

  async forget(): Promise<void> {
    await this.delete("xai");
    await this.delete("elevenlabs");
  }

  async status(): Promise<{ xai: boolean; elevenlabs: boolean }> {
    const [xai, elevenlabs] = await Promise.all([this.get("xai"), this.get("elevenlabs")]);
    return { xai: Boolean(xai), elevenlabs: Boolean(elevenlabs) };
  }
}
