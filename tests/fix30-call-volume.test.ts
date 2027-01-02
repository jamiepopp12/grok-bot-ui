import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CALL_VOLUME_PID_CACHE_MS,
  GROK_PID_COMMAND,
  createCallVolumeRunner,
  parsePids,
  type ExecFn,
} from "../src/main/call-volume-runner";

function handlerSource(): string {
  const src = readFileSync(fileURLToPath(new URL("../src/main/main.ts", import.meta.url)), "utf8");
  const start = src.indexOf('ipcMain.handle("audio:call-volume"');
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("ipcMain.handle(", start + 10);
  return src.slice(start, end === -1 ? undefined : end);
}

function fakeExec(opts: { pids?: string; session?: string; failSession?: boolean } = {}) {
  const calls: { args: string[]; options: Parameters<ExecFn>[2] }[] = [];
  const exec: ExecFn = async (_file, args, options) => {
    calls.push({ args, options });
    if (args.includes("-Command")) return opts.pids ?? "111\r\n222\r\n";
    if (opts.failSession) throw new Error("timeout");
    return opts.session ?? "before=1.00 after=0.50 found=1\n";
  };
  const pidCalls = () => calls.filter((c) => c.args.includes("-Command")).length;
  const sessionCalls = () => calls.filter((c) => c.args.includes("-File")).length;
  return { exec, calls, pidCalls, sessionCalls };
}

describe("audio:call-volume handler source", () => {
  it("uses no *Sync child_process calls", () => {
    const body = handlerSource();
    expect(body).not.toMatch(/\b\w*Sync\s*\(/);
    expect(body).toContain("call-volume-runner");
  });
});

describe("call-volume-runner", () => {
  it("parses PIDs", () => {
    expect(parsePids("12\r\n34\r\n12\r\nabc\r\n0\r\n")).toEqual([12, 34]);
  });

  it("fetches PIDs in one async call with timeout 4000 and windowsHide", async () => {
    const f = fakeExec();
    const r = createCallVolumeRunner({ scriptPath: "s.ps1", exec: f.exec });
    const res = await r.apply(0.5);
    expect(res.ok).toBe(true);
    expect(f.pidCalls()).toBe(1);
    expect(f.sessionCalls()).toBe(2);
    const pidCall = f.calls.find((c) => c.args.includes("-Command"))!;
    expect(pidCall.args).toContain(GROK_PID_COMMAND);
    expect(GROK_PID_COMMAND).toContain("'GrokBot','Grok Bot'");
    for (const c of f.calls) {
      expect(c.options.timeout).toBe(4000);
      expect(c.options.windowsHide).toBe(true);
    }
  });

  it("skips PowerShell completely when already at target", async () => {
    const f = fakeExec();
    const r = createCallVolumeRunner({ scriptPath: "s.ps1", exec: f.exec });
    await r.apply(0.5);
    const before = f.calls.length;
    const res = await r.apply(0.5);
    expect(res).toEqual({ ok: true, detail: "skipped already-at-target" });
    expect(f.calls.length).toBe(before);
  });

  it("caches PIDs for 15s across different levels, then refetches", async () => {
    const f = fakeExec();
    let t = 1000;
    const r = createCallVolumeRunner({ scriptPath: "s.ps1", exec: f.exec, now: () => t });
    await r.apply(0.5);
    t += CALL_VOLUME_PID_CACHE_MS - 1;
    await r.apply(0.3);
    expect(f.pidCalls()).toBe(1);
    t += 2;
    await r.apply(0.2);
    expect(f.pidCalls()).toBe(2);
  });

  it("found=0 (no PIDs) is not cached and does not set the target", async () => {
    const f = fakeExec({ pids: "" });
    const r = createCallVolumeRunner({ scriptPath: "s.ps1", exec: f.exec });
    expect((await r.apply(0.5)).ok).toBe(false);
    expect((await r.apply(0.5)).ok).toBe(false);
    expect(f.pidCalls()).toBe(2);
  });

  it("session error clears the PID cache and does not set the target", async () => {
    const f = fakeExec({ failSession: true });
    const r = createCallVolumeRunner({ scriptPath: "s.ps1", exec: f.exec });
    expect((await r.apply(0.5)).ok).toBe(false);
    await r.apply(0.5);
    expect(f.pidCalls()).toBe(2);
  });

  it("reset() forgets the last applied level", async () => {
    const f = fakeExec();
    const r = createCallVolumeRunner({ scriptPath: "s.ps1", exec: f.exec });
    await r.apply(0.5);
    r.reset();
    const res = await r.apply(0.5);
    expect(res.detail).not.toContain("skipped");
  });
});
