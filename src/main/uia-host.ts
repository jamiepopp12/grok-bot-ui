import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { encodeCommand, parseHostLine, publicHostLog, type HostCommand, type HostResponse } from "../secretary/protocol";
import type { UiaPort } from "../secretary/drive";

/** Explicit 2.5.0 commands. The PowerShell UIA host must implement these names. */
export type ExplicitCommandName =
  | "click-end-and-chat"
  | "click-cancel-modal"
  | "click-hangup"
  | "click-start"
  | "click-mute-toggle"
  | "open-deep-link"
  | "click-sidebar-bot"
  | "boost-volume";

export interface ExplicitHostCommand {
  cmd: ExplicitCommandName;
  queries?: string[];
  url?: string;
  /** Volume target for boost-volume. Clamped to 0..1 before sending. */
  level?: number;
  grokPid?: number;
  excludePid?: number;
  /** fix32 I2: wanted mute state for click-mute-toggle; the host toggles only if the button differs. */
  target?: string;
}

/** Legacy commands keep the exact old shape. */
export type HostRequest = Omit<HostCommand, "id"> | ExplicitHostCommand;

/** HostResponse plus the unfiltered JSON object, so new host fields survive protocol.ts parsing. */
export type RawHostResponse = HostResponse & { raw?: Record<string, unknown> };

const EXPLICIT_COMMANDS: ReadonlySet<string> = new Set<string>([
  "click-end-and-chat",
  "click-cancel-modal",
  "click-hangup",
  "click-start",
  "click-mute-toggle",
  "open-deep-link",
  "click-sidebar-bot",
  "boost-volume",
]);

function isExplicit(command: HostRequest): command is ExplicitHostCommand {
  return EXPLICIT_COMMANDS.has(command.cmd);
}

const RESTART_AFTER_TIMEOUTS = 3;
const RESTART_BACKOFF_MS = 15000;

export class UiaHost {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private seq = 1;
  private readonly pending = new Map<number, { resolve: (value: RawHostResponse) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private failures = 0;
  private lastRestartAt = 0;

  constructor(
    private readonly scriptPath: () => string,
    private readonly log: (line: string) => void,
  ) {}

  start(): void {
    if (process.platform !== "win32" || this.child) return;
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-File", this.scriptPath()],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, POPP_PID: String(process.pid) } },
    );
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.onData(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      const line = publicHostLog(String(chunk)).trim();
      if (line) this.log(`uia-host ${line}`);
    });
    child.on("exit", () => {
      if (this.child && this.child !== child) return;
      this.child = null;
      this.flushPending("uia host exited");
    });
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    child?.kill();
  }

  private noteFailure(): void {
    this.failures += 1;
    if (this.failures < RESTART_AFTER_TIMEOUTS) return;
    const now = Date.now();
    if (now - this.lastRestartAt < RESTART_BACKOFF_MS) return;
    this.log(`uia host restart after ${this.failures} timeouts`);
    this.failures = 0;
    this.lastRestartAt = now;
    this.stop();
    this.flushPending("uia host restarted");
  }

  private flushPending(reason: string): void {
    for (const [id, waiter] of this.pending) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  request(command: HostRequest, timeoutMs = 8000): Promise<RawHostResponse> {
    if (process.platform !== "win32") return Promise.resolve({ id: 0, ok: false, error: "not_windows" });
    this.start();
    const child = this.child;
    if (!child) return Promise.resolve({ id: 0, ok: false, error: "not_windows" });
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.noteFailure();
        reject(new Error("uia host timeout"));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(`${this.encode(command, id)}\n`);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        this.noteFailure();
        reject(error instanceof Error ? error : new Error("uia host write failed"));
      }
    });
  }

  private encode(command: HostRequest, id: number): string {
    if (isExplicit(command)) {
      return JSON.stringify({
        id,
        cmd: command.cmd,
        queries: command.queries,
        url: command.url,
        level: command.level,
        grokPid: command.grokPid,
        excludePid: command.excludePid,
        target: command.target,
      });
    }
    return encodeCommand({ ...(command as Omit<HostCommand, "id">), id });
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      const message = parseHostLine(line);
      if (!message) continue;
      const waiter = this.pending.get(message.id);
      if (!waiter) continue;
      clearTimeout(waiter.timer);
      this.pending.delete(message.id);
      this.failures = 0;
      waiter.resolve({ ...message, raw: parseRaw(line) });
    }
  }
}

function parseRaw(line: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(line.trim());
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function rawString(raw: Record<string, unknown>, key: string, max = 200): string {
  const value = raw[key];
  return typeof value === "string" ? value.slice(0, max) : "";
}

function rawBool(raw: Record<string, unknown>, key: string): boolean {
  return raw[key] === true;
}

function rawNumber(raw: Record<string, unknown>, key: string): number | undefined {
  const value = raw[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function rawNumberList(raw: Record<string, unknown>, key: string, limit: number): number[] {
  const value = raw[key];
  const rows = typeof value === "number" ? [value] : Array.isArray(value) ? value : [];
  return rows.filter((item): item is number => typeof item === "number" && Number.isFinite(item)).slice(0, limit);
}

/** Existing UiaPort surface plus clickEndAndChat. main.ts keeps compiling against this. */
export function createHostPort(host: UiaHost): UiaPort {
  return {
    async focus() {
      const response = await host.request({ cmd: "focus" });
      return { ok: response.ok };
    },
    async snapshot() {
      const response = await host.request({ cmd: "snapshot" });
      return {
        startName: response.startName ?? "",
        hangupName: response.hangupName ?? "",
        returnName: response.returnName ?? "",
        endChat: response.endChat === true,
        connecting: response.connecting === true,
      };
    },
    async clickStart() {
      const response = await host.request({ cmd: "click", target: "start-voice-chat" });
      return { ok: response.ok, name: response.name ?? "" };
    },
    async clickHangup() {
      const response = await host.request({ cmd: "click", target: "hang-up" });
      return { ok: response.ok, name: response.name ?? "", error: response.error };
    },
    // fix36: sent straight to the host's click-end-and-chat command (windows/uia-host.ps1). Never goes through clickStart.
    clickEndAndChat: async () => {
      const response = await host.request({ cmd: "click-end-and-chat" });
      return { ok: Boolean(response.ok), name: response.name ?? "", error: response.error };
    },
    async clickReturn() {
      const response = await host.request({ cmd: "click", target: "return-to-call" });
      return { ok: response.ok, name: response.name ?? "" };
    },
    async ensureGrokReady() {
      const response = await host.request({ cmd: "prepare" });
      return { ok: response.ok };
    },
    async clickSidebar(queries) {
      const response = await host.request({ cmd: "click", target: "sidebar", queries });
      return { ok: response.ok, name: response.name ?? "" };
    },
    wait(ms: number) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    },
  };
}

/**
 * Full snapshot for 2.5.0. Field names beyond the legacy five are ASSUMED
 * (see notes.md) and default to ""/false/null when the host does not send them.
 */
export interface GrokUiState {
  ready: boolean;
  call: string;
  startName: string;
  hangupName: string;
  returnName: string;
  endChat: boolean;
  connecting: boolean;
  modalOpen: boolean;
  cancelName: string;
  endAndChatName: string;
  muteName: string;
  muted: boolean | null;
  windows: number;
  signals: string[];
}

export interface ClickResult {
  ok: boolean;
  name: string;
  error?: string;
}

export interface BoostVolumeResult {
  ok: boolean;
  found: boolean;
  matchedCount: number;
  before: number;
  after: number;
  pids: number[];
  error?: string;
}

export interface GrokUiCommands {
  snapshotState(): Promise<GrokUiState>;
  clickEndAndChat(): Promise<ClickResult>;
  clickCancelModal(): Promise<ClickResult>;
  clickHangup(): Promise<ClickResult>;
  clickStart(): Promise<ClickResult>;
  clickMuteToggle(): Promise<ClickResult>;
  openDeepLink(url: string): Promise<ClickResult>;
  clickSidebarBot(queries: string[]): Promise<ClickResult>;
  boostVolume(options?: { grokPid?: number; excludePid?: number; target?: number }): Promise<BoostVolumeResult>;
}

const BLOCKED_LINK_PROTOCOLS = new Set(["javascript:", "file:", "data:", "vbscript:"]);

function clampLevel(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0, value));
}

export function createExtendedPort(host: UiaHost): GrokUiCommands {
  async function click(cmd: ExplicitCommandName, extra: Partial<ExplicitHostCommand> = {}): Promise<ClickResult> {
    const response = await host.request({ ...extra, cmd });
    return { ok: response.ok, name: response.name ?? "", error: response.error };
  }

  return {
    async snapshotState() {
      const response = await host.request({ cmd: "snapshot" });
      const raw = response.raw ?? {};
      const cancelName = rawString(raw, "cancelName");
      const endAndChatName = rawString(raw, "endAndChatName");
      return {
        ready: response.ready === true,
        call: response.call ?? "",
        startName: response.startName ?? "",
        hangupName: response.hangupName ?? "",
        returnName: response.returnName ?? "",
        endChat: response.endChat === true,
        connecting: response.connecting === true,
        modalOpen: rawBool(raw, "modalOpen") || (cancelName !== "" && endAndChatName !== ""),
        cancelName,
        endAndChatName,
        muteName: rawString(raw, "muteName"),
        muted: typeof raw.muted === "boolean" ? raw.muted : null,
        windows: response.windows ?? 0,
        signals: response.signals ?? [],
      };
    },
    clickEndAndChat: () => click("click-end-and-chat"),
    clickCancelModal: () => click("click-cancel-modal"),
    clickHangup: () => click("click-hangup"),
    clickStart: () => click("click-start"),
    clickMuteToggle: () => click("click-mute-toggle"),
    async openDeepLink(url: string) {
      let protocol = "";
      try {
        protocol = new URL(url).protocol.toLowerCase();
      } catch {
        return { ok: false, name: "", error: "invalid_url" };
      }
      if (url.length > 2048 || BLOCKED_LINK_PROTOCOLS.has(protocol)) {
        return { ok: false, name: "", error: "blocked_url" };
      }
      return click("open-deep-link", { url });
    },
    clickSidebarBot: (queries: string[]) => click("click-sidebar-bot", { queries }),
    async boostVolume(options = {}) {
      const response = await host.request(
        {
          cmd: "boost-volume",
          grokPid: options.grokPid && options.grokPid > 0 ? Math.floor(options.grokPid) : 0,
          excludePid: options.excludePid ?? process.pid,
          level: clampLevel(options.target),
        },
        15000,
      );
      const raw = response.raw ?? {};
      return {
        ok: response.ok,
        found: rawBool(raw, "found"),
        matchedCount: rawNumber(raw, "matchedCount") ?? 0,
        before: response.before ?? -1,
        after: response.after ?? -1,
        pids: rawNumberList(raw, "pids", 32),
        error: response.error,
      };
    },
  };
}
