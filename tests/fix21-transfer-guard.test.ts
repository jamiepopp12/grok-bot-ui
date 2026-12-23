import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardPort, StepTimeoutError, withStepTimeout } from "../src/secretary/transfer-guard";
import { createTransferRunner, type UiaPort } from "../src/secretary/transfer";

const READ_MS = 1000;
const ACTION_MS = 2000;
const never = () => new Promise<never>(() => {});
const STATE = { startName: "Start voice chat", hangupName: "", buttons: ["Homer"] };

/** Minimal fake UiaPort; sleep is timer-driven and now() follows the (fake) clock. */
function fakePort(over: Record<string, unknown> = {}): UiaPort {
  const base = {
    snapshot: async () => STATE,
    clickHangup: async () => ({ ok: true }),
    openDeepLink: async () => ({ ok: true }),
    clickSidebarBot: async () => ({ ok: true }),
    clickEndAndChat: async () => ({ ok: true }),
    clickStartVoiceChat: async () => ({ ok: true }),
    clickMuteToggle: async () => ({ ok: true }),
    boostVolume: async () => ({ ok: true }),
    sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    log: () => {},
  };
  return { ...base, ...over } as unknown as UiaPort;
}

function guarded(over: Record<string, unknown> = {}, lines: string[] = []) {
  const inner = fakePort(over);
  const port = guardPort(inner, (l) => lines.push(l), { readTimeoutMs: READ_MS, actionTimeoutMs: ACTION_MS });
  return { port, lines };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("guardPort", () => {
  it("adds no latency on the happy path", async () => {
    const snap = vi.fn(async () => STATE);
    const click = vi.fn(async () => ({ ok: true }));
    const { port } = guarded({ snapshot: snap, clickStartVoiceChat: click });
    // No timer advancement anywhere: results must come from the microtask queue alone.
    await expect(port.snapshot()).resolves.toBe(STATE);
    await expect(port.clickStartVoiceChat()).resolves.toEqual({ ok: true });
    expect(snap).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries a hung snapshot once and returns the retry result", async () => {
    const snap = vi.fn().mockImplementationOnce(never).mockImplementationOnce(async () => STATE);
    const { port, lines } = guarded({ snapshot: snap });
    const p = port.snapshot();
    await vi.advanceTimersByTimeAsync(READ_MS + 1);
    await expect(p).resolves.toBe(STATE);
    expect(snap).toHaveBeenCalledTimes(2);
    expect(lines.join("\n")).toContain("retry 1/1");
  });

  it("rejects with StepTimeoutError when the snapshot hangs twice", async () => {
    const snap = vi.fn(never);
    const { port } = guarded({ snapshot: snap });
    const assertion = expect(port.snapshot()).rejects.toBeInstanceOf(StepTimeoutError);
    await vi.advanceTimersByTimeAsync(READ_MS * 2 + 10);
    await assertion;
    expect(snap).toHaveBeenCalledTimes(2);
  });

  it("resolves step-timeout for a hung click, without retrying", async () => {
    const click = vi.fn(never);
    const { port } = guarded({ clickStartVoiceChat: click });
    const p = port.clickStartVoiceChat();
    await vi.advanceTimersByTimeAsync(ACTION_MS + 1);
    await expect(p).resolves.toEqual({ ok: false, reason: "step-timeout" });
    await vi.advanceTimersByTimeAsync(ACTION_MS * 3);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("resolves step-error (does not throw) when a click rejects", async () => {
    const click = vi.fn(async () => {
      throw new Error("uia exploded");
    });
    const { port } = guarded({ clickStartVoiceChat: click });
    await expect(port.clickStartVoiceChat()).resolves.toEqual({ ok: false, reason: "step-error" });
    expect(click).toHaveBeenCalledTimes(1);
  });
});

describe("withStepTimeout", () => {
  it("rejects with StepTimeoutError after the limit and passes through fast values", async () => {
    await expect(withStepTimeout(Promise.resolve(7), 500, "fast")).resolves.toBe(7);
    const assertion = expect(withStepTimeout(never(), 500, "slow")).rejects.toBeInstanceOf(StepTimeoutError);
    await vi.advanceTimersByTimeAsync(501);
    await assertion;
  });
});

describe("transfer runner through a guarded port", () => {
  it("settles with ok:false instead of hanging when deep link and sidebar never resolve", async () => {
    const { port } = guarded({ openDeepLink: never, clickSidebarBot: never });
    const runner: any = createTransferRunner(port);

    let settled = false;
    const p = runner.startCall({ botId: "marge", name: "Marge", chatUrl: "grokbot://marge" }, "popp-bot").then(
      (r) => ({ r }),
      (e) => ({ e }),
    );
    void p.then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(ACTION_MS + 1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(settled).toBe(true);
    const out: any = await p;
    expect(out.e).toBeUndefined();
    expect(out.r.ok).toBe(false);
  });
});

describe("useSecretary wiring", () => {
  it("wraps the port with guardPort", () => {
    const source = readFileSync(new URL("../src/renderer/useSecretary.ts", import.meta.url), "utf8");
    expect(source).toContain("guardPort(makePort()");
  });
});
