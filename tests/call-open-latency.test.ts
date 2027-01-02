import { describe, expect, it } from "vitest";
import table from "../windows/call-signals.json";
import {
  MUTE_BUTTONS,
  acceptedCallControl,
  deriveCallStatus,
  snapshotFromControls,
  type GrokUiState,
} from "../src/secretary/call-signals";
import {
  createTransferRunner,
  type PortResult,
  type TransferRunnerOptions,
  type TransferTarget,
  type UiaPort,
} from "../src/secretary/transfer";

// ---------------------------------------------------------------------------
// Fake Grok Bot UI with a virtual clock. sleep() and click "costs" advance time,
// snapshots are free, so every elapsed-ms number below is deterministic.
// ---------------------------------------------------------------------------

function ui(p: Partial<GrokUiState> = {}): GrokUiState {
  return {
    hangup: false,
    mute: "unknown",
    start: false,
    returnToCall: false,
    endChatModal: false,
    treeReady: true,
    seq: 0,
    ...p,
  };
}

interface FakeOptions {
  /** Bot id of the call that is live at the start (null = no call). */
  liveBot?: string | null;
  /** Deep-link URLs that fail to open. */
  failDeepLinks?: string[];
  /** Opening the target pops the End and chat modal. */
  modalOnOpen?: boolean;
  /** How many End and chat clicks are silently ignored before one works. */
  ignoredEndAndChatClicks?: number;
  /** What an ignored End and chat click returns. Default { ok: true }. */
  ignoredResult?: PortResult;
  /** clickEndAndChat returns { ok: false, reason: "click-refused" } every time. */
  endAndChatRefused?: boolean;
  /** Force clickHangup to return this (when !ok, UI state is untouched). */
  hangupResult?: PortResult;
  /** After a hang-up click, Hang up stays visible for this many more snapshots. */
  hangupLingerSnapshots?: number;
  /** Hang up never goes away. */
  hangupStuck?: boolean;
  /** Virtual ms each port action takes. */
  costs?: Partial<{ hangup: number; open: number; endAndChat: number; start: number }>;
}

function botKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, "-");
}

function makeFake(o: FakeOptions = {}) {
  const costs = { hangup: 0, open: 0, endAndChat: 10, start: 0, ...o.costs };
  const f = {
    clock: 1_000_000,
    events: [] as string[],
    logs: [] as string[],
    liveBot: (o.liveBot ?? null) as string | null,
    pending: null as string | null,
    modal: false,
    seq: 0,
    endingSnaps: null as number | null,
    endAndChatClickTimes: [] as number[],
    port: undefined as unknown as UiaPort,
  };

  const openTarget = (key: string): PortResult => {
    f.pending = key;
    if (o.modalOnOpen) f.modal = true;
    return { ok: true };
  };

  f.port = {
    async snapshot() {
      f.events.push("snapshot");
      f.seq += 1;
      if (f.endingSnaps !== null) {
        if (f.endingSnaps === 0) {
          f.liveBot = null;
          f.endingSnaps = null;
        } else {
          f.endingSnaps -= 1;
        }
      }
      return ui({
        hangup: f.liveBot !== null,
        start: f.liveBot === null && f.pending !== null && !f.modal,
        endChatModal: f.modal,
        seq: f.seq,
      });
    },
    async clickHangup() {
      f.events.push("clickHangup");
      f.clock += costs.hangup;
      if (o.hangupResult && !o.hangupResult.ok) return o.hangupResult;
      if (f.liveBot === null) return { ok: false, reason: "hang-up-absent" };
      if (!o.hangupStuck) f.endingSnaps = o.hangupLingerSnapshots ?? 0;
      return { ok: true };
    },
    async openDeepLink(url: string) {
      f.events.push(`openDeepLink:${url}`);
      f.clock += costs.open;
      if (o.failDeepLinks?.includes(url)) return { ok: false, reason: "protocol-not-registered" };
      return openTarget(url.split("/").pop() ?? url);
    },
    async clickSidebarBot(name: string) {
      f.events.push(`clickSidebarBot:${name}`);
      f.clock += costs.open;
      return openTarget(botKey(name));
    },
    async clickEndAndChat() {
      f.events.push("clickEndAndChat");
      f.endAndChatClickTimes.push(f.clock);
      f.clock += costs.endAndChat;
      if (o.endAndChatRefused) return { ok: false, reason: "click-refused" };
      if (f.endAndChatClickTimes.length <= (o.ignoredEndAndChatClicks ?? 0)) {
        return o.ignoredResult ?? { ok: true };
      }
      f.modal = false;
      return { ok: true };
    },
    async clickStartVoiceChat() {
      f.events.push("clickStartVoiceChat");
      f.clock += costs.start;
      if (f.liveBot !== null || f.pending === null || f.modal) return { ok: false, reason: "start-not-available" };
      f.liveBot = f.pending;
      f.pending = null;
      return { ok: true };
    },
    async clickMuteToggle() {
      f.events.push("clickMuteToggle");
      return { ok: true };
    },
    async boostVolume() {
      return { ok: true, before: 0.5, after: 1 };
    },
    async sleep(ms: number) {
      f.clock += ms;
    },
    now() {
      return f.clock;
    },
    log(line: string) {
      f.logs.push(line);
    },
  };
  return f;
}

type Fake = ReturnType<typeof makeFake>;

function runner(f: Fake, opts?: TransferRunnerOptions) {
  return createTransferRunner(f.port, opts);
}

const POPP: TransferTarget = { botId: "popp-bot", name: "Popp Bot", chatUrl: "grokbot://chat/popp-bot" };
const MARGE: TransferTarget = { botId: "marge", name: "Marge", chatUrl: "grokbot://chat/marge" };
const CBG: TransferTarget = { botId: "comic-book-guy", name: "Comic Book Guy", chatUrl: null };

function indexOfEvent(events: string[], prefix: string): number {
  return events.findIndex((e) => e === prefix || e.startsWith(prefix));
}

function expectEndBeforeStart(events: string[]): void {
  const hang = indexOfEvent(events, "clickHangup");
  const open = Math.max(indexOfEvent(events, "openDeepLink"), indexOfEvent(events, "clickSidebarBot"));
  const start = indexOfEvent(events, "clickStartVoiceChat");
  expect(hang).toBeGreaterThanOrEqual(0);
  expect(open).toBeGreaterThan(hang);
  expect(start).toBeGreaterThan(open);
}

// ---------------------------------------------------------------------------
// Latency logging
// ---------------------------------------------------------------------------

describe("latency logging", () => {
  it("logs latency wake->hangup with exact elapsed ms from startedAt", async () => {
    const f = makeFake({ liveBot: "marge", costs: { hangup: 40, open: 30, start: 20 } });
    const startedAt = f.clock - 250; // wake phrase heard 250 ms before startCall
    const out = await runner(f).startCall(POPP, "marge", { kind: "wake", startedAt });
    expect(out.ok).toBe(true);
    // 250 (pre-call) + 40 hang up + 30 open + 20 start = 340
    expect(f.logs).toContain("latency wake->hangup ms=340");
    expect(f.logs.some((l) => l.startsWith("latency transfer->"))).toBe(false);
    if (out.ok) expect(out.latencyMs).toBe(340);
  });

  it("logs latency transfer->hangup (default kind) measured from startCall entry", async () => {
    const f = makeFake({ liveBot: "marge", costs: { hangup: 40, open: 30, start: 20 } });
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(true);
    expect(f.logs).toContain("latency transfer->hangup ms=90");
    expect(f.logs.some((l) => l.startsWith("latency wake->"))).toBe(false);
    if (out.ok) expect(out.latencyMs).toBe(90);
  });

  it("honours an explicit startedAt for transfer kind", async () => {
    const f = makeFake({ liveBot: "marge", costs: { hangup: 40, open: 30, start: 20 } });
    const startedAt = f.clock - 1000;
    const out = await runner(f).startCall(POPP, "marge", { kind: "transfer", startedAt });
    expect(out.ok).toBe(true);
    expect(f.logs).toContain("latency transfer->hangup ms=1090");
  });

  it("logs no latency line when the transfer fails", async () => {
    const f = makeFake({ liveBot: "marge", hangupStuck: true });
    const out = await runner(f, { endTimeoutMs: 500 }).startCall(POPP, "marge");
    expect(out.ok).toBe(false);
    expect(f.logs.some((l) => l.startsWith("latency "))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// (a) Modal first click ignored
// ---------------------------------------------------------------------------

describe("End and chat modal retry", () => {
  it("retries click 2 about 500 ms after an ignored first click and starts the new call", async () => {
    const f = makeFake({ liveBot: "marge", modalOnOpen: true, ignoredEndAndChatClicks: 1 });
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.botId).toBe("popp-bot");
    expect(f.liveBot).toBe("popp-bot");
    expect(f.endAndChatClickTimes).toHaveLength(2);
    const gap = f.endAndChatClickTimes[1] - f.endAndChatClickTimes[0];
    expect(gap).toBeGreaterThanOrEqual(500);
    expect(gap).toBeLessThan(700);
    expect(f.logs).toContain("end-and-chat retry 2/3");
    expectEndBeforeStart(f.events);
  });

  it("treats a legacy ok:false start-not-available click as ignored and retries", async () => {
    const f = makeFake({
      liveBot: "marge",
      modalOnOpen: true,
      ignoredEndAndChatClicks: 1,
      ignoredResult: { ok: false, reason: "start-not-available" },
    });
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(true);
    expect(f.endAndChatClickTimes).toHaveLength(2);
  });

  it("succeeds on the third (last) click when the first two are ignored", async () => {
    const f = makeFake({ liveBot: "marge", modalOnOpen: true, ignoredEndAndChatClicks: 2 });
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(true);
    expect(f.endAndChatClickTimes).toHaveLength(3);
    expect(f.liveBot).toBe("popp-bot");
  });

  it("fails modal-stuck after exactly 3 clicks and the 9 s default deadline", async () => {
    const f = makeFake({ liveBot: "marge", modalOnOpen: true, ignoredEndAndChatClicks: 99 });
    const t0 = f.clock;
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe("modal-stuck");
      expect(out.stage).toBe("resolving-modal");
    }
    expect(f.endAndChatClickTimes).toHaveLength(3);
    expect(f.clock - t0).toBeGreaterThanOrEqual(9000);
    expect(f.events).not.toContain("clickStartVoiceChat");
  });

  it("fails modal-stuck immediately on click-refused (no retry)", async () => {
    const f = makeFake({ liveBot: "marge", modalOnOpen: true, endAndChatRefused: true });
    const t0 = f.clock;
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe("modal-stuck");
      expect(out.detail).toBe("click-refused");
    }
    expect(f.endAndChatClickTimes).toHaveLength(1);
    expect(f.clock - t0).toBeLessThan(500);
    expect(f.events).not.toContain("clickStartVoiceChat");
  });
});

// ---------------------------------------------------------------------------
// (b) Chained transfers with deep-link fallback
// ---------------------------------------------------------------------------

describe("chained transfers", () => {
  it("Popp Bot -> Marge -> Comic Book Guy -> Popp Bot, falling back to the sidebar when the deep link fails", async () => {
    const f = makeFake({ liveBot: "popp-bot", failDeepLinks: [MARGE.chatUrl as string] });
    const r = runner(f);

    // Hop 1: Marge. Deep link fails, sidebar fallback.
    let mark = f.events.length;
    const hop1 = await r.startCall(MARGE, "popp-bot");
    let ev = f.events.slice(mark);
    expect(hop1.ok).toBe(true);
    expect(hop1.botId).toBe("marge");
    expect(f.liveBot).toBe("marge");
    expect(ev).toContain("openDeepLink:grokbot://chat/marge");
    expect(ev).toContain("clickSidebarBot:Marge");
    expect(ev.indexOf("clickSidebarBot:Marge")).toBeGreaterThan(ev.indexOf("openDeepLink:grokbot://chat/marge"));
    expect(f.logs).toContain("transfer deep link failed protocol-not-registered; sidebar fallback");
    expectEndBeforeStart(ev);

    // Hop 2: Comic Book Guy (no deep link, straight to sidebar).
    mark = f.events.length;
    const hop2 = await r.startCall(CBG, "marge");
    ev = f.events.slice(mark);
    expect(hop2.ok).toBe(true);
    expect(hop2.botId).toBe("comic-book-guy");
    expect(f.liveBot).toBe("comic-book-guy");
    expect(ev).toContain("clickSidebarBot:Comic Book Guy");
    expect(ev.some((e) => e.startsWith("openDeepLink"))).toBe(false);
    expectEndBeforeStart(ev);

    // Hop 3: back to Popp Bot via deep link.
    mark = f.events.length;
    const hop3 = await r.startCall(POPP, "comic-book-guy");
    ev = f.events.slice(mark);
    expect(hop3.ok).toBe(true);
    expect(hop3.botId).toBe("popp-bot");
    expect(f.liveBot).toBe("popp-bot");
    expect(ev).toContain("openDeepLink:grokbot://chat/popp-bot");
    expect(ev.some((e) => e.startsWith("clickSidebarBot"))).toBe(false);
    expectEndBeforeStart(ev);

    expect(f.logs.filter((l) => l.startsWith("latency transfer->hangup ms="))).toHaveLength(3);
  });

  it("reports open-failed (with the target botId) when both deep link and sidebar fail", async () => {
    const f = makeFake({ liveBot: "popp-bot", failDeepLinks: [MARGE.chatUrl as string] });
    f.port.clickSidebarBot = async (name: string) => {
      f.events.push(`clickSidebarBot:${name}`);
      return { ok: false, reason: "sidebar-bot-not-found" };
    };
    const out = await runner(f).startCall(MARGE, "popp-bot");
    expect(out.ok).toBe(false);
    expect(out.botId).toBe("marge");
    if (!out.ok) expect(out.reason).toBe("open-failed");
    expect(f.events).not.toContain("clickStartVoiceChat");
  });
});

// ---------------------------------------------------------------------------
// (c) Immediate hang-up and end-before-start ordering
// ---------------------------------------------------------------------------

describe("pre-hangup latency and end-before-start", () => {
  it("clicks Hang up before any snapshot when currentBotId differs from the target", async () => {
    const f = makeFake({ liveBot: "marge" });
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(true);
    expect(f.events[0]).toBe("clickHangup");
    expectEndBeforeStart(f.events);
  });

  it("still waits until Hang up is gone before opening the target", async () => {
    const f = makeFake({ liveBot: "marge", hangupLingerSnapshots: 3 });
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(true);
    const hang = f.events.indexOf("clickHangup");
    const open = indexOfEvent(f.events, "openDeepLink");
    const snapsBetween = f.events.slice(hang + 1, open).filter((e) => e === "snapshot").length;
    // 3 snapshots still show Hang up, the 4th shows it gone, only then is the target opened.
    expect(snapsBetween).toBe(4);
    expectEndBeforeStart(f.events);
  });

  it("fails end-failed and never opens or starts when Hang up never goes away", async () => {
    const f = makeFake({ liveBot: "marge", hangupStuck: true });
    const out = await runner(f, { endTimeoutMs: 500 }).startCall(POPP, "marge");
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe("end-failed");
      expect(out.detail).toBe("hang up still present");
      expect(out.stage).toBe("ending-old-call");
    }
    expect(f.events.some((e) => e.startsWith("openDeepLink") || e.startsWith("clickSidebarBot"))).toBe(false);
    expect(f.events).not.toContain("clickStartVoiceChat");
  });

  it("fails end-failed on a non hang-up-absent click failure without snapshot fallback or opening", async () => {
    const f = makeFake({ liveBot: "marge", hangupResult: { ok: false, reason: "click-refused" } });
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe("end-failed");
      expect(out.detail).toBe("click-refused");
    }
    expect(f.events).toEqual(["clickHangup"]);
  });

  it("falls back to a snapshot only when clickHangup reports hang-up-absent", async () => {
    const f = makeFake({ liveBot: null }); // caller's currentBotId is stale; nothing is live
    const out = await runner(f).startCall(POPP, "marge");
    expect(out.ok).toBe(true);
    expect(f.events[0]).toBe("clickHangup");
    expect(f.events[1]).toBe("snapshot");
    expect(f.events.filter((e) => e === "clickHangup")).toHaveLength(1);
    expect(f.liveBot).toBe("popp-bot");
  });

  it("keeps the snapshot-first path when currentBotId is null", async () => {
    const f = makeFake({ liveBot: "marge" });
    const out = await runner(f).startCall(POPP, null);
    expect(out.ok).toBe(true);
    expect(f.events[0]).toBe("snapshot");
    expect(f.events[1]).toBe("clickHangup");
    expectEndBeforeStart(f.events);
  });

  it("keeps the noop path (snapshot, no clicks) when already live on the target", async () => {
    const f = makeFake({ liveBot: "popp-bot" });
    const out = await runner(f).startCall(POPP, "popp-bot");
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.noop).toBe(true);
    expect(f.events).toEqual(["snapshot"]);
  });
});

// ---------------------------------------------------------------------------
// call-signals: Mute / Unmute
// ---------------------------------------------------------------------------

describe("call-signals Mute and Unmute", () => {
  it("lists both Mute and Unmute in the shared JSON table", () => {
    expect(table.mute).toEqual(["Mute", "Unmute"]);
    expect([...MUTE_BUTTONS]).toEqual(["Mute", "Unmute"]);
  });

  it("recognizes the Mute and Unmute buttons", () => {
    expect(acceptedCallControl({ controlType: "Button", name: "Mute" })).toBe("mute");
    expect(acceptedCallControl({ controlType: "Button", name: "Unmute" })).toBe("unmute");
    expect(acceptedCallControl({ controlType: "ControlType.Button", name: " unmute " })).toBe("unmute");
  });

  it("ignores Mute/Unmute that are not real buttons or sit in the transcript", () => {
    expect(acceptedCallControl({ controlType: "Hyperlink", name: "Unmute" })).toBeNull();
    expect(acceptedCallControl({ controlType: "Text", name: "Mute" })).toBeNull();
    expect(acceptedCallControl({ controlType: "Button", name: "Unmute", inTranscript: true })).toBeNull();
  });

  it("reports mute = on and status muted when the button is named Unmute", () => {
    const s = snapshotFromControls([
      { controlType: "Button", name: "Hang up" },
      { controlType: "Button", name: "Unmute" },
    ]);
    expect(s.mute).toBe("on");
    expect(s.muteName).toBe("Unmute");
    expect(deriveCallStatus(s)).toBe("muted");
  });

  it("reports mute = off and status live when the button is named Mute", () => {
    const s = snapshotFromControls([
      { controlType: "Button", name: "Hang up" },
      { controlType: "Button", name: "Mute" },
    ]);
    expect(s.mute).toBe("off");
    expect(s.muteName).toBe("Mute");
    expect(deriveCallStatus(s)).toBe("live");
  });

  it("reports mute unknown and idle when there is no Hang up", () => {
    const s = snapshotFromControls([{ controlType: "Button", name: "Unmute" }]);
    expect(s.mute).toBe("unknown");
    expect(deriveCallStatus(s)).toBe("idle");
  });
});
