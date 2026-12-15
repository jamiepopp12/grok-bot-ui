import fs from "node:fs";
import path from "node:path";
import type { ScanCounts, ScanEventLine, ScanItem } from "../core/scan-types";
import type { EventDraft } from "./dedupe";
import { eventIdFor, SEEN_ID_CAP } from "./dedupe";
import { scrubValue } from "./redact";
import { formatEtIso } from "./time";

export interface StatusSource {
  last_run_at: string | null;
  last_ok_at: string | null;
  next_run_at: string | null;
  last_error: string | null;
  api_calls_today: number;
  token_expires_at: string | null;
}

export interface StatusFile {
  updated_at: string;
  engine_version: string;
  sources: Record<string, StatusSource>;
  xai?: { month: string; tokens_in: number; tokens_out: number; cost_usd: number; cap_usd: number };
}

export interface LatestFile {
  source: string;
  fetched_at: string;
  ok: boolean;
  items: ScanItem[];
  counts: ScanCounts;
  summary?: string;
}

export interface SourceState {
  seenIds: string[];
  wokenIds: string[];
  pendingWakes: EventDraft[];
  cursor: Record<string, unknown>;
  failStreak: number;
  apiDay: string;
  apiCalls: number;
  notice: string;
}

export function emptyState(): SourceState {
  return { seenIds: [], wokenIds: [], pendingWakes: [], cursor: {}, failStreak: 0, apiDay: "", apiCalls: 0, notice: "" };
}

export function sourceFolder(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

function readJson<T>(file: string): T | null {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export function statusPath(root: string): string {
  return path.join(root, "status.json");
}

export function latestPath(root: string, id: string): string {
  return path.join(root, sourceFolder(id), "latest.json");
}

export function eventsPath(root: string, id: string): string {
  return path.join(root, sourceFolder(id), "events.jsonl");
}

export function statePath(root: string, id: string): string {
  return path.join(root, sourceFolder(id), "state.json");
}

export function readStatus(root: string): StatusFile | null {
  return readJson<StatusFile>(statusPath(root));
}

export function readState(root: string, id: string): SourceState {
  const parsed = readJson<Partial<SourceState>>(statePath(root, id));
  return { ...emptyState(), ...parsed, cursor: parsed?.cursor ?? {}, pendingWakes: parsed?.pendingWakes ?? [], seenIds: parsed?.seenIds ?? [], wokenIds: parsed?.wokenIds ?? [] };
}

export function writeState(root: string, id: string, state: SourceState, secrets: string[]): void {
  const scrubbed = scrubValue(state, secrets) as SourceState;
  const seen = (scrubbed.seenIds ?? []).slice(-SEEN_ID_CAP);
  const woken = (scrubbed.wokenIds ?? []).slice(-SEEN_ID_CAP);
  writeJson(statePath(root, id), { ...scrubbed, seenIds: seen, wokenIds: woken });
}

export function writeLatest(root: string, latest: LatestFile, secrets: string[]): void {
  writeJson(latestPath(root, latest.source), scrubValue(latest, secrets));
}

export function readLatest(root: string, id: string): LatestFile | null {
  return readJson<LatestFile>(latestPath(root, id));
}

export function writeStatus(root: string, status: StatusFile, secrets: string[]): void {
  writeJson(statusPath(root), scrubValue(status, secrets));
}

export function readEvents(root: string, id: string, limit = 40): ScanEventLine[] {
  const file = eventsPath(root, id);
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split(/\n/).filter(Boolean);
  const out: ScanEventLine[] = [];
  for (const line of lines.slice(-limit)) {
    try {
      out.push(JSON.parse(line) as ScanEventLine);
    } catch {
      // A torn line is skipped. The next run appends a clean one.
    }
  }
  return out;
}

export function appendEvents(root: string, id: string, lines: ScanEventLine[], secrets: string[]): void {
  if (!lines.length) return;
  const file = eventsPath(root, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = lines.map((line) => JSON.stringify(scrubValue(line, secrets))).join("\n") + "\n";
  fs.appendFileSync(file, text);
  trimEvents(file);
}

export function markEventsWoken(root: string, id: string, woke: Map<string, ScanEventLine["woke_bot"]>, secrets: string[]): void {
  const file = eventsPath(root, id);
  if (!fs.existsSync(file) || woke.size === 0) return;
  const lines = fs.readFileSync(file, "utf8").split(/\n/).filter(Boolean);
  const next = lines.map((line) => {
    try {
      const parsed = JSON.parse(line) as ScanEventLine;
      if (woke.has(parsed.event_id)) parsed.woke_bot = woke.get(parsed.event_id) ?? null;
      return JSON.stringify(scrubValue(parsed, secrets));
    } catch {
      return line;
    }
  });
  writeRaw(file, `${next.join("\n")}\n`);
}

function writeRaw(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function trimEvents(file: string): void {
  const stat = fs.statSync(file);
  if (stat.size < 1_000_000) return;
  const lines = fs.readFileSync(file, "utf8").split(/\n/).filter(Boolean).slice(-2000);
  writeRaw(file, `${lines.join("\n")}\n`);
}

export function eventLine(draft: EventDraft, detectedAt: Date, woke: ScanEventLine["woke_bot"]): ScanEventLine {
  return {
    event_id: eventIdFor(draft),
    source: draft.source,
    shop: draft.shop,
    type: draft.type,
    title: draft.title,
    detected_at: formatEtIso(detectedAt),
    important: draft.important,
    woke_bot: woke,
  };
}

export function emptyStatusSource(): StatusSource {
  return { last_run_at: null, last_ok_at: null, next_run_at: null, last_error: null, api_calls_today: 0, token_expires_at: null };
}
