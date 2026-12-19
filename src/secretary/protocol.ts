import { redactSecrets } from "../core/errors";

export interface HostCommand {
  id: number;
  cmd: "ping" | "snapshot" | "audio" | "volume" | "focus" | "click" | "prepare";
  target?: "start-voice-chat" | "hang-up" | "return-to-call" | "sidebar";
  queries?: string[];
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
}

/** PowerShell emits a one-item array as a string. Keep both shapes. */
function stringList(value: unknown, limit: number): string[] | undefined {
  const rows = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  const names = rows.filter((item): item is string => typeof item === "string").slice(0, limit);
  return names.length ? names : undefined;
}

/** Commands carry button names only. The API key is not a field on this channel. */
export function encodeCommand(command: HostCommand): string {
  return JSON.stringify({
    id: command.id,
    cmd: command.cmd,
    target: command.target,
    queries: command.queries,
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
    };
  } catch {
    return null;
  }
}

export function publicHostLog(line: string): string {
  return redactSecrets(line).slice(0, 300);
}
