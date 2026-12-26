import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createTransferRunner, type UiaPort } from "../src/secretary/transfer";
import { guardPort } from "../src/secretary/transfer-guard";
import type { GrokUiState } from "../src/secretary/call-signals";

// ---------------------------------------------------------------------------
// Helper (moved in from tests/fix22-count-helper.ts)
// Simulated Grok + the real createTransferRunner, optionally wrapped by guardPort.
// ---------------------------------------------------------------------------

type Kind = "wake" | "transfer";
type Mode = "live-other" | "idle-start";

interface SimEvent {
  type: "call" | "log";
  text: string;
}

interface Sim {
  port: UiaPort;
  counts: Record<string, number>;
  /** Port calls only, in order. */
  calls: string[];
  /** Port calls and runner log lines, interleaved in order. */
  events: SimEvent[];
}

interface RunResult {
  kind: Kind;
  guarded: boolean;
  ok: boolean;
  counts: Record<string, number>;
  /** Space-joined call sequence. */
  seq: string;
  calls: string[];
  /** Snapshot count between consecutive runner log lines (last entry = after the final log line). */
  snapshotsPerStep: number[];
  logLines: string[];
}

function makeSim(mode: Mode): Sim {
  let clock = 0;
  let seq = 0;
  let state: Partial<GrokUiState> = mode === "live-other" ? { hangup: true } : { start: true };
  const calls: string[] = [];
  const events: SimEvent[] = [];
  const counts: Record<string, number> = {};
  const c = (k: string): void => {
    counts[k] = (counts[k] ?? 0) + 1;
    calls.push(k);
    events.push({ type: "call", text: k });
  };
  const port: UiaPort = {
    async snapshot() {
      c("snapshot");
      seq++;
      return {
        hangup: false,
        mute: "unknown",
        start: false,
        returnToCall: false,
        endChatModal: false,
        treeReady: true,
        seq,
        ...state,
      } as GrokUiState;
    },
    async clickHangup() {
      c("clickHangup");
      state = {};
      return { ok: true };
    },
    async openDeepLink() {
      c("openDeepLink");
      state = { start: true };
      return { ok: true };
    },
    async clickSidebarBot() {
      c("clickSidebarBot");
      state = { start: true };
      return { ok: true };
    },
    async clickEndAndChat() {
      c("clickEndAndChat");
      return { ok: true };
    },
    async clickStartVoiceChat() {
      c("clickStartVoiceChat");
      seq++;
      state = { hangup: true };
      return { ok: true };
    },
    async clickMuteToggle() {
      c("clickMuteToggle");
      return { ok: true };
    },
    async boostVolume() {
      return { ok: true, before: 1, after: 1 };
    },
    async sleep(ms: number) {
      clock += ms;
    },
    now() {
      return clock;
    },
    // Records runner step log lines (if the runner logs any) so snapshots can be counted per step.
    log(line: string) {
      events.push({ type: "log", text: line });
    },
  };
  return { port, counts, calls, events };
}

function snapshotsBetweenLogs(events: SimEvent[]): number[] {
  const segments: number[] = [];
  let current = 0;
  for (const event of events) {
    if (event.type === "log") {
      segments.push(current);
      current = 0;
    } else if (event.text === "snapshot") {
      current++;
    }
  }
  segments.push(current);
  return segments;
}

async function run(kind: Kind, guarded: boolean): Promise<RunResult> {
  const sim = makeSim(kind === "transfer" ? "live-other" : "idle-start");
  const port: UiaPort = guarded ? guardPort(sim.port, () => {}) : sim.port;
  const runner = createTransferRunner(port);
  const target =
    kind === "transfer"
      ? { botId: "marge", name: "Marge", chatUrl: "grokbot://marge" }
      : { botId: "popp-bot", name: "Popp Bot", chatUrl: "grokbot://popp" };
  const out = await runner.startCall(target, kind === "transfer" ? "homer" : null, { kind });
  return {
    kind,
    guarded,
    ok: out.ok,
    counts: sim.counts,
    seq: sim.calls.join(" "),
    calls: sim.calls,
    snapshotsPerStep: snapshotsBetweenLogs(sim.events),
    logLines: sim.events.filter((e) => e.type === "log").map((e) => e.text),
  };
}

// ---------------------------------------------------------------------------
// Source helpers
// ---------------------------------------------------------------------------

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

function readRepoFile(...parts: string[]): string {
  return readFileSync(resolve(repoRoot, ...parts), "utf8").replace(/\r\n/g, "\n");
}

/** Text of a PowerShell function: from "function Name" up to the next top-level "function " line. */
function psFunction(src: string, name: string): string {
  const start = src.search(new RegExp(`^function ${name.replace(/-/g, "\\-")}\\b`, "m"));
  expect(start, `function ${name} not found in uia-host.ps1`).toBeGreaterThanOrEqual(0);
  const rest = src.slice(start + 1);
  const next = rest.search(/\nfunction /);
  return next === -1 ? src.slice(start) : src.slice(start, start + 1 + next);
}

// ---------------------------------------------------------------------------
// Runtime UIA read counts
// ---------------------------------------------------------------------------

describe("fix22 speed: UIA read counts", () => {
  // Exact counts for the happy path. If the runner's verify loop changes on purpose, update these
  // numbers deliberately; they are the regression guard for "no extra UIA reads".
  const TRANSFER_COUNTS = { snapshot: 3, clickHangup: 1, openDeepLink: 1, clickStartVoiceChat: 1 };
  const WAKE_COUNTS = { snapshot: 3, openDeepLink: 1, clickStartVoiceChat: 1 };

  it("transfer (unguarded): exact counts", async () => {
    const r = await run("transfer", false);
    expect(r.ok).toBe(true);
    expect(r.counts).toEqual(TRANSFER_COUNTS);
    expect(r.counts.snapshot).toBeLessThanOrEqual(4);
  });

  it("transfer (guarded): exact counts", async () => {
    const r = await run("transfer", true);
    expect(r.ok).toBe(true);
    expect(r.counts).toEqual(TRANSFER_COUNTS);
  });

  it("wake (unguarded): exact counts, no hangup", async () => {
    const r = await run("wake", false);
    expect(r.ok).toBe(true);
    expect(r.counts).toEqual(WAKE_COUNTS);
    expect(r.counts.clickHangup ?? 0).toBe(0);
    expect(r.counts.snapshot).toBeLessThanOrEqual(4);
  });

  it("wake (guarded): exact counts, no hangup", async () => {
    const r = await run("wake", true);
    expect(r.ok).toBe(true);
    expect(r.counts).toEqual(WAKE_COUNTS);
    expect(r.counts.clickHangup ?? 0).toBe(0);
  });

  it.each<Kind>(["transfer", "wake"])("%s: guard adds no reads and does not change the call sequence", async (kind) => {
    const plain = await run(kind, false);
    const guarded = await run(kind, true);
    expect(plain.ok).toBe(true);
    expect(guarded.ok).toBe(true);
    expect(guarded.counts).toEqual(plain.counts);
    expect(guarded.seq).toBe(plain.seq);
    expect(guarded.calls).toEqual(plain.calls);
  });

  it.each<Kind>(["transfer", "wake"])("%s: per-step snapshot counts (between runner log lines)", async (kind) => {
    const plain = await run(kind, false);
    const guarded = await run(kind, true);
    // The runner may or may not log steps through port.log. When it logs nothing there is a single
    // segment holding every snapshot, so this still holds and no exact per-step number is asserted.
    const total = plain.snapshotsPerStep.reduce((a, b) => a + b, 0);
    expect(total).toBe(plain.counts.snapshot);
    expect(guarded.snapshotsPerStep).toEqual(plain.snapshotsPerStep);
    expect(guarded.logLines).toEqual(plain.logLines);
    for (const n of plain.snapshotsPerStep) expect(n).toBeLessThanOrEqual(4);
  });
});

// ---------------------------------------------------------------------------
// windows/uia-host.ps1 source checks
// ---------------------------------------------------------------------------

describe("fix22 speed: windows/uia-host.ps1", () => {
  const ps = readRepoFile("windows", "uia-host.ps1");

  it("Get-SnapshotElements is a single CacheRequest round trip", () => {
    const body = psFunction(ps, "Get-SnapshotElements");
    expect(body).toContain("System.Windows.Automation.CacheRequest");
    expect(body).toContain(".Activate()");
  });

  it("Get-Snapshot uses Get-SnapshotElements", () => {
    expect(psFunction(ps, "Get-Snapshot")).toContain("Get-SnapshotElements");
  });

  it("Find-ReturnLive uses Get-SnapshotElements", () => {
    expect(psFunction(ps, "Find-ReturnLive")).toContain("Get-SnapshotElements");
  });

  it("Get-GrokWindows uses Get-CachedGrokWindows", () => {
    expect(psFunction(ps, "Get-GrokWindows")).toContain("Get-CachedGrokWindows");
  });

  it("the window cache validates with HwndsFor", () => {
    expect(psFunction(ps, "Get-CachedGrokWindows")).toContain("HwndsFor");
  });

  it("has no FindAllBuildCache", () => {
    expect(ps).not.toContain("FindAllBuildCache");
  });
});

// ---------------------------------------------------------------------------
// src/renderer/useSecretary.ts source check
// ---------------------------------------------------------------------------

describe("fix22 speed: useSecretary background poll", () => {
  const src = readRepoFile("src", "renderer", "useSecretary.ts");

  it("pollTimer callback skips only while a wake/transfer job runs, not on pendingRef", () => {
    const start = src.indexOf("const pollTimer = setInterval(");
    expect(start).toBeGreaterThanOrEqual(0);
    const end = src.indexOf("}, POLL_MS)", start);
    expect(end).toBeGreaterThan(start);
    const body = src.slice(start, end);
    expect(body).toMatch(/const\s+pollJob\s*=\s*jobRef\.current\s*;/);
    const skip = body.search(
      /if\s*\(\s*pollJob\s*&&\s*\(\s*pollJob\.kind\s*===\s*"wake"\s*\|\|\s*pollJob\.kind\s*===\s*"transfer"\s*\)\s*\)\s*return\s*;/,
    );
    expect(skip).toBeGreaterThanOrEqual(0);
    // The wake/transfer skip must come before the background poll marks itself as running.
    const pollingAt = body.indexOf("polling = true");
    expect(pollingAt).toBeGreaterThan(skip);
    // A pending runner call count alone must no longer skip the poll.
    expect(body).not.toMatch(/if\s*\(\s*pendingRef\.current\s*>\s*0\s*\)\s*return\b/);
  });
});

// ---------------------------------------------------------------------------
// src/secretary/transfer-guard.ts source check
// ---------------------------------------------------------------------------

describe("fix22 speed: transfer-guard", () => {
  const src = readRepoFile("src", "secretary", "transfer-guard.ts");

  it("still exports guardPort", () => {
    expect(src).toContain("guardPort");
    expect(src).toMatch(/export function guardPort\b/);
  });

  it("keeps the 5 s read guard", () => {
    expect(src).toMatch(/readTimeoutMs\s*\?\?\s*(5000|5_000)\b/);
  });

  it("keeps the 12 s click guard", () => {
    expect(src).toMatch(/actionTimeoutMs\s*\?\?\s*(12000|12_000)\b/);
  });
});
