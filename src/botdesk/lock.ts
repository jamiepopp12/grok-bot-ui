import fs from "node:fs";
import path from "node:path";
import type { DeskPaths } from "./paths";

export const DEFAULT_TTL_SEC = 600;
const OUT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface LockRecord {
  bot: string;
  ttlSec: number;
  claimedAt: number;
  expiresAt: number;
}

export interface BotDeskView {
  enabled: boolean;
  held: boolean;
  bot: string;
  expiresAt: string;
}

export function botDeskEnabled(settingsFile: string): boolean {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { botDeskEnabled?: unknown };
    if (typeof raw.botDeskEnabled === "boolean") return raw.botDeskEnabled;
    return true;
  } catch {
    return true;
  }
}

export function readLock(paths: DeskPaths, now: number): LockRecord | null {
  let parsed: LockRecord | null = null;
  try {
    const raw = JSON.parse(fs.readFileSync(paths.lockFile, "utf8")) as Partial<LockRecord>;
    if (!raw || typeof raw.bot !== "string" || typeof raw.expiresAt !== "number") return null;
    parsed = {
      bot: raw.bot,
      ttlSec: typeof raw.ttlSec === "number" ? raw.ttlSec : DEFAULT_TTL_SEC,
      claimedAt: typeof raw.claimedAt === "number" ? raw.claimedAt : raw.expiresAt,
      expiresAt: raw.expiresAt,
    };
  } catch {
    return null;
  }
  if (parsed.expiresAt <= now) {
    expireLock(paths);
    return null;
  }
  return parsed;
}

export function claimLock(paths: DeskPaths, bot: string, ttlSec: number, now: number): { ok: true; bot: string; ttl: number; expiresAt: string } | { ok: false; error: "claimed"; holder: string } {
  const current = readLock(paths, now);
  if (current && current.bot !== bot) return { ok: false, error: "claimed", holder: current.bot };
  const record: LockRecord = {
    bot,
    ttlSec,
    claimedAt: now,
    expiresAt: now + ttlSec * 1000,
  };
  fs.mkdirSync(paths.root, { recursive: true });
  fs.writeFileSync(paths.lockFile, JSON.stringify(record));
  return { ok: true, bot, ttl: ttlSec, expiresAt: new Date(record.expiresAt).toISOString() };
}

export function releaseLock(paths: DeskPaths, bot: string, now: number): { ok: true; bot: string; released: true } | { ok: false; error: "not_claimed" } {
  const current = readLock(paths, now);
  if (!current || current.bot !== bot) return { ok: false, error: "not_claimed" };
  fs.rmSync(paths.lockFile, { force: true });
  wipeProfile(paths.profileDir);
  return { ok: true, bot, released: true };
}

export function holderOrError(paths: DeskPaths, bot: string, now: number): LockRecord | { ok: false; error: "not_claimed" } {
  const current = readLock(paths, now);
  if (!current || current.bot !== bot) return { ok: false, error: "not_claimed" };
  return current;
}

export function viewStatus(paths: DeskPaths, now: number): BotDeskView {
  const enabled = botDeskEnabled(paths.settingsFile);
  const current = readLock(paths, now);
  if (!current) return { enabled, held: false, bot: "", expiresAt: "" };
  return { enabled, held: true, bot: current.bot, expiresAt: new Date(current.expiresAt).toISOString() };
}

export function expireLock(paths: DeskPaths): void {
  fs.rmSync(paths.lockFile, { force: true });
  wipeProfile(paths.profileDir);
}

export function wipeProfile(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

export function wipeOut(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

export function pruneOut(dir: string, now: number, maxAgeMs = OUT_MAX_AGE_MS): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) continue;
      if (now - stat.mtimeMs > maxAgeMs) fs.rmSync(file, { force: true });
    } catch {
      // A file that vanished mid-prune is already gone.
    }
  }
}
