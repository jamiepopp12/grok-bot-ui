import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { encodeCommand, parseHostLine, publicHostLog, type HostCommand, type HostResponse } from "../secretary/protocol";
import type { UiaPort } from "../secretary/drive";

export class UiaHost {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private seq = 1;
  private readonly pending = new Map<number, { resolve: (value: HostResponse) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();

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
      this.child = null;
      for (const [id, waiter] of this.pending) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("uia host exited"));
        this.pending.delete(id);
      }
    });
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    child?.kill();
  }

  request(command: Omit<HostCommand, "id">, timeoutMs = 8000): Promise<HostResponse> {
    if (process.platform !== "win32") return Promise.resolve({ id: 0, ok: false, error: "not_windows" });
    this.start();
    const child = this.child;
    if (!child) return Promise.resolve({ id: 0, ok: false, error: "not_windows" });
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("uia host timeout"));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${encodeCommand({ ...command, id })}\n`);
    });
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
      waiter.resolve(message);
    }
  }
}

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
