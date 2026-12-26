import { redactSecrets } from "../core/errors";
import type { GrokMuteState } from "./call-signals";

/** Original host commands. Kept so src/main/uia-host.ts and existing tests still compile. */
export type LegacyHostCommandName = "ping" | "snapshot" | "audio" | "volume" | "focus" | "click" | "prepare";

/** UIA host commands used by the transfer runner. */
export type UiaCommandName =
  | "snapshot"
  | "click-end-and-chat"
  | "click-cancel-modal"
  | "click-hangup"
  | "click-start"
  | "click-mute-toggle"
  | "open-deep-link"
  | "click-sidebar-bot"
  | "boost-volume"
  | "focus-grok"
  | "drive";

export type HostCommandName = LegacyHostCommandName | UiaCommandName;

export interface HostCommand {
  id: number;
  cmd: HostCommandName;
  target?: "start-voice-chat" | "hang-up" | "return-to-call" | "sidebar";
  queries?: string[];
  /** grokbotprotocol link for "open-deep-link". */
  url?: string;
  /** Bot name for "click-sidebar-bot". */
  name?: string;
}

/** A command that only uses the new UIA command names. */
export type UiaCommand = HostCommand & { cmd: UiaCommandName };

/** Host snapshot. Same shape as GrokUiState in ./call-signals. */
export interface UiaHostSnapshot {
  hangup: boolean;
  mute: GrokMuteState;
  start: boolean;
  returnToCall: boolean;
  endChatModal: boolean;
  treeReady: boolean;
  seq: number;
  hangupName?: string | null;
  startName?: string | null;
  muteName?: string | null;
  modalNames?: string[];
}

export interface HostSession {
  name: string;
  peak: number;
  pid?: number;
}

export interface HostResponse {
  id: number;
  ok: boolean;
  error?: string;
  ready?: boolean;
  call?: string;
  connecting?: boolean;
  startName?: string;
  hangupName?: string;
  returnName?: string;
  endChat?: boolean;
  before?: number;
  after?: number;
  name?: string;
  windows?: number;
  signals?: string[];
  candidates?: string[];
  titles?: string[];
  note?: string;
  renderPeak?: number;
  micPeak?: number;
  sessionCount?: number;
  sessions?: HostSession[];
  /** Present on UIA snapshot replies. */
  state?: UiaHostSnapshot;
  /** Short failure reason on UIA click replies. */
  reason?: string;
  /** boost-volume: whether the audio session was found. */
  found?: boolean;
}

/** PowerShell emits a one-item array as a string. Keep both shapes. */
function stringList(value: unknown, limit: number): string[] | undefined {
  const rows = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  const names = rows.filter((item): item is string => typeof item === "string").slice(0, limit);
  return names.length ? names : undefined;
}

/**
 * Parse a UIA snapshot. Accepts the nested `state` object or a flat reply.
 * Returns null unless every required field has the right type.
 */
export function parseUiaSnapshot(value: unknown): UiaHostSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.hangup !== "boolean" ||
    typeof row.start !== "boolean" ||
    typeof row.returnToCall !== "boolean" ||
    typeof row.endChatModal !== "boolean" ||
    typeof row.treeReady !== "boolean" ||
    typeof row.seq !== "number" ||
    !Number.isFinite(row.seq) ||
    typeof row.mute !== "string"
  ) {
    return null;
  }
  const snap: UiaHostSnapshot = {
    hangup: row.hangup,
    mute: row.mute as GrokMuteState,
    start: row.start,
    returnToCall: row.returnToCall,
    endChatModal: row.endChatModal,
    treeReady: row.treeReady,
    seq: row.seq,
  };
  if (typeof row.hangupName === "string" || row.hangupName === null) snap.hangupName = row.hangupName;
  if (typeof row.startName === "string" || row.startName === null) snap.startName = row.startName;
  if (typeof row.muteName === "string" || row.muteName === null) snap.muteName = row.muteName;
  const modalNames = stringList(row.modalNames, 8);
  if (modalNames) snap.modalNames = modalNames;
  return snap;
}

/** Commands carry button names and links only. The API key is not a field on this channel. */
export function encodeCommand(command: HostCommand): string {
  return JSON.stringify({
    id: command.id,
    cmd: command.cmd,
    target: command.target,
    queries: command.queries,
    url: command.url,
    name: command.name,
  });
}

export function parseHostLine(line: string): HostResponse | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<HostResponse>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.id !== "number") return null;
    return {
      id: parsed.id,
      ok: parsed.ok === true,
      error: typeof parsed.error === "string" ? parsed.error : undefined,
      ready: parsed.ready === true,
      call: typeof parsed.call === "string" ? parsed.call : undefined,
      connecting: parsed.connecting === true,
      startName: typeof parsed.startName === "string" ? parsed.startName : undefined,
      hangupName: typeof parsed.hangupName === "string" ? parsed.hangupName : undefined,
      returnName: typeof parsed.returnName === "string" ? parsed.returnName : undefined,
      endChat: parsed.endChat === true,
      before: typeof parsed.before === "number" ? parsed.before : undefined,
      after: typeof parsed.after === "number" ? parsed.after : undefined,
      name: typeof parsed.name === "string" ? parsed.name : undefined,
      windows: typeof parsed.windows === "number" ? parsed.windows : undefined,
      signals: Array.isArray(parsed.signals) ? parsed.signals.filter((item): item is string => typeof item === "string").slice(0, 16) : undefined,
      candidates: stringList(parsed.candidates, 16),
      titles: stringList(parsed.titles, 8),
      note: typeof parsed.note === "string" ? parsed.note.slice(0, 180) : undefined,
      renderPeak: typeof parsed.renderPeak === "number" ? parsed.renderPeak : undefined,
      micPeak: typeof parsed.micPeak === "number" ? parsed.micPeak : undefined,
      sessionCount: typeof parsed.sessionCount === "number" ? parsed.sessionCount : undefined,
      sessions: Array.isArray(parsed.sessions)
        ? parsed.sessions.flatMap((session) => {
            if (!session || typeof session !== "object") return [];
            const row = session as { name?: unknown; peak?: unknown; pid?: unknown };
            if (typeof row.name !== "string" || typeof row.peak !== "number") return [];
            return [{ name: row.name, peak: row.peak, pid: typeof row.pid === "number" ? row.pid : undefined }];
          })
        : undefined,
      state: parseUiaSnapshot(parsed.state) ?? parseUiaSnapshot(parsed) ?? undefined,
      reason: typeof parsed.reason === "string" ? parsed.reason.slice(0, 180) : undefined,
      found: typeof parsed.found === "boolean" ? parsed.found : undefined,
    };
  } catch {
    return null;
  }
}

export function publicHostLog(line: string): string {
  return redactSecrets(line).slice(0, 300);
}
