import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, ipcMain, Notification, safeStorage } from "electron";
import type { ScanSecretPatch } from "../core/scan-types";
import { defaultScanConfig, parseScanConfig, stripConfigSecrets } from "../scans/config";
import { ScanEngine } from "../scans/engine";
import { redactText } from "../scans/redact";
import { emptySecrets, loadScanSecrets } from "../scans/secrets";

let engine: ScanEngine | null = null;

function offloadRoot(): string {
  const base = process.env.LOCALAPPDATA || path.join(app.getPath("appData"), "..", "Local");
  return path.join(base, "Grok UI", "offload");
}

function configFile(): string {
  return path.join(app.getPath("userData"), "scans.json");
}

function secretFile(): string {
  return path.join(app.getPath("userData"), "secrets", "scans.bin");
}

function readConfig() {
  try {
    return parseScanConfig(JSON.parse(fs.readFileSync(configFile(), "utf8")));
  } catch {
    return defaultScanConfig();
  }
}

function writeConfig(config: ReturnType<typeof parseScanConfig>): void {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), `${JSON.stringify(parseScanConfig(stripConfigSecrets(config)), null, 2)}\n`);
}

function readSecrets() {
  if (!fs.existsSync(secretFile()) || !safeStorage.isEncryptionAvailable()) return emptySecrets();
  try {
    return loadScanSecrets(JSON.parse(safeStorage.decryptString(fs.readFileSync(secretFile()))));
  } catch {
    return emptySecrets();
  }
}

function writeSecrets(secrets: ReturnType<typeof emptySecrets>): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("This PC has no secure place to store scan secrets.");
  fs.mkdirSync(path.dirname(secretFile()), { recursive: true });
  fs.writeFileSync(secretFile(), safeStorage.encryptString(JSON.stringify(secrets)), { mode: 0o600 });
}

function safeMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Scan settings could not be saved.";
  const clean = redactText(message, []).slice(0, 180);
  return clean || "Scan settings could not be saved.";
}

export function startScanHost(log: (line: string) => void, xaiKey: () => Promise<string | null>): void {
  if (engine) return;
  engine = new ScanEngine({
    root: offloadRoot(),
    now: () => new Date(),
    readConfig,
    writeConfig,
    readSecrets,
    writeSecrets,
    fetchImpl: globalThis.fetch,
    notify: (title, body) => {
      if (!Notification.isSupported()) return;
      new Notification({ title, body: body.slice(0, 180) }).show();
    },
    log,
    xaiKey: async () => readSecrets().xaiKey || (await xaiKey()),
    onUpdated: () => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send("scans-updated");
      }
    },
  });
  ipcMain.handle("scans:snapshot", () => engine?.snapshot());
  ipcMain.handle("scans:config", (_event, raw: unknown) => {
    try {
      return engine?.saveConfig(stripConfigSecrets(raw)) ?? { ok: false, message: "Scans are not running." };
    } catch (error) {
      return { ok: false, message: safeMessage(error) };
    }
  });
  ipcMain.handle("scans:run", (_event, id: unknown) => engine?.runNow(String(id ?? "")) ?? { ok: false, message: "Scans are not running." });
  ipcMain.handle("scans:secrets", (_event, patch: ScanSecretPatch) => {
    try {
      if (!patch || typeof patch !== "object" || typeof patch.kind !== "string") return { ok: false, message: "That secret update was empty." };
      return engine?.saveSecrets(patch) ?? { ok: false, message: "Scans are not running." };
    } catch (error) {
      return { ok: false, message: safeMessage(error) };
    }
  });
  ipcMain.on("scans:voice-phase", (_event, phase: unknown) => {
    engine?.setVoicePhase(typeof phase === "string" ? phase : "idle");
  });
  void engine.start().catch((error) => log(`scan start ${safeMessage(error)}`));
}

export function stopScanHost(): void {
  engine?.stop();
  engine = null;
}

export function scanOrderSources() {
  const snap = engine?.snapshot();
  if (!snap) return [];
  return snap.sources
    .filter((source) => source.kind === "etsy" || source.kind === "ebay" || source.kind === "shopify")
    .map((source) => ({
      id: source.id,
      name: source.name,
      kind: source.kind,
      phase: source.phase,
      items: source.items.map((item) => ({ id: item.id, type: item.type, title: item.title, at: item.at, shop: item.shop })),
    }));
}

export function scanAiBudget(): { spentUsd: number; capUsd: number } {
  return engine?.aiBudget() ?? { spentUsd: 0, capUsd: 5 };
}

export function scanNoteAi(tokensIn: number, tokensOut: number): void {
  engine?.noteAiSpend(tokensIn, tokensOut);
}
