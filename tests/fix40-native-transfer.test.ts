import { afterEach, describe, expect, it, vi } from "vitest";
import type { GrokUiState } from "../src/secretary/call-signals";
import { createTransferRunner, type UiaPort } from "../src/secretary/transfer";
import { NATIVE_TRANSFER_GRACE_MS, shouldWaitForNativeTransfer } from "../src/secretary/native-transfer";

const CLAUDE_T = "Claude - Programmer";
const claude = { botId: "claude", name: "Claude - Programmer", chatUrl: "grokbot://chat/claude" };
const homer = { botId: "homer", name: "Homer", chatUrl: "grokbot://chat/homer" };
const titleOf = (t: { botId: string }) => (t.botId === "claude" ? CLAUDE_T : "Homer");

type Ev = { at: number; fn: () => void };
type Opts = { live?: boolean; title?: string; hangupEndsCall?: boolean; onHangup?: (s: S) => void };
type S = { live: boolean; title: string; clock: number; events: Ev[] };

function fake(o: Opts = {}) {
  const s: S = { live: o.live ?? true, title: o.title ?? "Homer", clock: 0, events: [] };
  const calls: string[] = [];
  const at: number[] = [];
  const logs: string[] = [];
  let seq = 0;
  const rec = (n: string) => (calls.push(n), at.push(s.clock));
  const spies = (["log", "info", "warn", "debug", "error"] as const).map((k) =>
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logs.push(a.join(" "))),
  );
  void spies;
  const port = {
    snapshot: async () =>
      ({
        hangup: s.live, mute: s.live ? "off" : "unknown", start: !s.live, returnToCall: false,
        endChatModal: false, treeReady: true, seq: (seq += 1),
        hangupName: s.live ? "Hang up" : null, startName: s.live ? null : "Start voice chat",
        muteName: null, modalNames: [], title: s.title, titles: [s.title],
      }) as unknown as GrokUiState,
    clickHangup: async () => {
      rec("hangup");
      if (o.hangupEndsCall !== false) s.live = false;
      o.onHangup?.(s);
      return { ok: true };
    },
    openDeepLink: async () => (rec("deeplink"), { ok: true }),
    clickSidebarBot: async (n: string) => (rec(`sidebar:${n}`), { ok: true }),
    clickEndAndChat: async () => ({ ok: true }),
    clickStartVoiceChat: async () => {
      rec("start");
      s.live = true;
      return { ok: true };
    },
    clickMuteToggle: async () => (rec("mute"), { ok: true }),
    boostVolume: async () => ({ ok: true, before: -1, after: -1 }),
    sleep: async (ms: number) => {
      s.clock += ms;
      for (const e of s.events.filter((x) => x.at <= s.clock).sort((a, b) => a.at - b.at)) {
        s.events.splice(s.events.indexOf(e), 1);
        e.fn();
      }
    },
    now: () => s.clock,
    log: (m: string) => void logs.push(m),
  } as unknown as UiaPort;
  const schedule = (atMs: number, fn: () => void) => s.events.push({ at: atMs, fn });
  const goNative = (t: { botId: string }) => () => ((s.live = true), (s.title = titleOf(t)));
  return { port, s, calls, at, logs, schedule, goNative };
}

const meta = (extra: Record<string, unknown> = {}) => ({
  kind: "transfer" as const, explicitUserTransfer: true, waitForNative: true, ...extra,
});

// Realistic UI fallback: opening the deep link switches the window title to the target.
const openSetsTitle = (f: ReturnType<typeof fake>) => {
  const open = f.port.openDeepLink.bind(f.port) as (...a: unknown[]) => Promise<unknown>;
  (f.port as any).openDeepLink = async (...a: unknown[]) => {
    const r = await open(...a);
    f.s.title = CLAUDE_T;
    return r;
  };
};

afterEach(() => vi.restoreAllMocks());

describe("fix40 native transfer", () => {
  it("exports a 4000 ms grace", () => expect(NATIVE_TRANSFER_GRACE_MS).toBe(4000));

  it("1. native arrives during grace: success, no UI actions, followed log", async () => {
    const f = fake();
    f.schedule(1000, f.goNative(claude));
    const out = await createTransferRunner(f.port).startCall(claude, "homer", meta());
    expect(out.ok).toBe(true);
    expect(f.calls).toEqual([]);
    expect(f.logs.some((l) => /transfer native followed claude ms=\d+/.test(l))).toBe(true);
  });

  it("2. observedLiveBot switching to target: success without UI actions", async () => {
    const f = fake({ title: "" });
    let observed: string | null = "homer";
    f.schedule(1000, () => (observed = "claude"));
    const out = await createTransferRunner(f.port).startCall(claude, "homer", meta({ observedLiveBot: () => observed }));
    expect(out.ok).toBe(true);
    expect(f.calls).toEqual([]);
  });

  it("3. timeout: no UI before 4000 ms, then hangup/deeplink/start + timeout log", async () => {
    const f = fake();
    const out = await createTransferRunner(f.port).startCall(claude, "homer", meta());
    expect(out.ok).toBe(true);
    expect(f.calls).toEqual(["hangup", "deeplink", "start"]);
    expect(f.at[0]).toBeGreaterThanOrEqual(NATIVE_TRANSFER_GRACE_MS);
    expect(f.logs.some((l) => l.includes("transfer native timeout, ui fallback"))).toBe(true);
  });

  it("4a. after grace timeout the fallback is a normal UI transfer: verified, no native followed", async () => {
    const f = fake();
    openSetsTitle(f);
    const out = await createTransferRunner(f.port).startCall(claude, "homer", meta());
    expect(out.ok).toBe(true);
    expect(f.calls).toEqual(["hangup", "deeplink", "start"]);
    expect(f.at[0]).toBeGreaterThanOrEqual(NATIVE_TRANSFER_GRACE_MS);
    expect(f.logs.some((l) => l.includes("transfer native timeout, ui fallback"))).toBe(true);
    expect(f.logs.some((l) => l.includes("transfer verified claude"))).toBe(true);
    expect(f.logs.some((l) => l.includes("transfer native followed"))).toBe(false);
  });

  it("4b. nativeFallbackOnly retry runs the UI transfer immediately, never native followed", async () => {
    const f = fake();
    openSetsTitle(f);
    const out = await createTransferRunner(f.port).startCall(claude, "homer", meta({ nativeFallbackOnly: true }));
    expect(out.ok).toBe(true);
    expect(f.calls).toEqual(["hangup", "deeplink", "start"]);
    expect(f.at[0]).toBeLessThan(NATIVE_TRANSFER_GRACE_MS);
    expect(f.logs.some((l) => l.includes("transfer verified claude"))).toBe(true);
    expect(f.logs.some((l) => l.includes("transfer native followed"))).toBe(false);
  });

  it("5. idle path unchanged", async () => {
    const base = { kind: "transfer" as const, source: "explicit", statusIdle: true, heldLive: false, liveSigns: false };
    expect(shouldWaitForNativeTransfer(base)).toBe(false);
    expect(shouldWaitForNativeTransfer({ ...base, kind: "wake" })).toBe(false);
    for (const source of ["debouncer", "explicit", "model"]) {
      expect(shouldWaitForNativeTransfer({ ...base, source, statusIdle: false })).toBe(true);
      expect(shouldWaitForNativeTransfer({ ...base, source, heldLive: true })).toBe(true);
      expect(shouldWaitForNativeTransfer({ ...base, source, liveSigns: true })).toBe(true);
    }
    expect(shouldWaitForNativeTransfer({ ...base, source: "other", statusIdle: false })).toBe(false);
    expect(shouldWaitForNativeTransfer({ ...base, kind: "wake", statusIdle: false })).toBe(false);

    const live = fake();
    const o1 = await createTransferRunner(live.port).startCall(claude, "homer", {
      kind: "transfer", explicitUserTransfer: true,
    });
    expect(o1.ok).toBe(true);
    expect(live.calls).toEqual(["hangup", "deeplink", "start"]);
    expect(live.at[0]).toBeLessThan(NATIVE_TRANSFER_GRACE_MS);

    const idle = fake({ live: false, title: "" });
    const o2 = await createTransferRunner(idle.port).startCall(homer, null, { kind: "transfer", explicitUserTransfer: true });
    expect(o2.ok).toBe(true);
    expect(idle.calls[0]).toBe("deeplink");
    expect(idle.calls).not.toContain("hangup");
    expect(idle.at[0]).toBeLessThan(NATIVE_TRANSFER_GRACE_MS);
  });

  it.each(["hangup", "cancel"] as const)("6. runner.%s() during grace stops without opening target", async (m) => {
    const f = fake();
    const runner = createTransferRunner(f.port);
    f.schedule(500, () => void (runner as any)[m]());
    await runner.startCall(claude, "homer", meta());
    expect(f.calls).not.toContain("deeplink");
    expect(f.calls).not.toContain("start");
  });

  it("6. fast mute during grace clicks the toggle before grace ends", async () => {
    const f = fake();
    const runner = createTransferRunner(f.port);
    f.schedule(500, () => void runner.setMute("on", { fast: true }));
    f.schedule(1500, f.goNative(claude));
    await runner.startCall(claude, "homer", meta());
    const i = f.calls.indexOf("mute");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(f.at[i]).toBeLessThan(NATIVE_TRANSFER_GRACE_MS);
  });
});
