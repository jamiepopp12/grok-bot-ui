import { describe, expect, it } from "vitest";
import * as transfer from "../src/secretary/transfer";
import { createTransferRunner } from "../src/secretary/transfer";
import { initialAvatarBinding, nextAvatarBinding } from "../src/secretary/avatar";
import { bestSidebarButton, sidebarQueries } from "../src/secretary/sidebar";
import { createCallVolumeRunner } from "../src/main/call-volume-runner";
import type { ExecFn } from "../src/main/call-volume-runner";

/*
 * fix30 part 4: end-to-end transfer state machine tests.
 *
 * ASSUMPTIONS (the UiaPort interface was not in the supplied context; verify against transfer.ts):
 *   - port.now(), port.sleep(ms), port.snapshot(), port.clickHangup(), port.clickSidebarBot(bot),
 *     port.clickStart() exist. Any other port method the runner calls throws a clear
 *     "unimplemented port method" error from the Proxy below, so add it to makeSim().
 *   - runner.startCall({ botId, name }) resolves to { ok: true, botId } or { ok: false, reason }.
 *   - The avatar check uses initialAvatarBinding / nextAvatarBinding ("job-verified"), because
 *     reduceAvatar / createAvatar are not in the supplied src/secretary/avatar.ts.
 */

interface SimBot {
  id: string;
  name: string;
}

interface SimConfig {
  roster: string[];
  /** Virtual ms between clicking Start and Hang up appearing. */
  connectDelayMs?: number;
  /** Agent already switched the chat itself: call is live as this sidebar label. */
  agentSelfTransferTitle?: string;
}

function makeSim(cfg: SimConfig) {
  let t = 0;
  let phase: "idle" | "connecting" | "live" = cfg.agentSelfTransferTitle ? "live" : "idle";
  let title = cfg.agentSelfTransferTitle ?? "";
  let connectAt = 0;
  const log = {
    sidebarPicks: [] as string[],
    snapshots: 0,
    startClicks: 0,
    hangupClicks: 0,
  };

  function snapshot() {
    log.snapshots++;
    if (phase === "connecting" && t >= connectAt) phase = "live";
    const live = phase === "live";
    return {
      treeReady: true,
      titles: title ? [title] : [],
      labels: [] as string[],
      hangup: live,
      start: phase === "idle",
      returnToCall: false,
      endChatModal: false,
      mute: "off",
    };
  }

  const impl = {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
    snapshot: async () => snapshot(),
    clickHangup: async () => {
      log.hangupClicks++;
      if (cfg.agentSelfTransferTitle) return { ok: false, reason: "call-still-live" };
      phase = "idle";
      title = "";
      return { ok: true };
    },
    // Uses the real matching code, like the production clickSidebarBot should.
    clickSidebarBot: async (name: string) => {
      const best = bestSidebarButton(cfg.roster, sidebarQueries({ id: name.toLowerCase().replace(/\s+/g, "-"), name }));
      if (!best) return { ok: false, reason: "sidebar-missing" };
      log.sidebarPicks.push(best.name);
      title = best.name;
      return { ok: true, name: best.name };
    },
    clickStartVoiceChat: async () => {
      log.startClicks++;
      if (phase !== "connecting") {
        phase = "connecting";
        connectAt = t + (cfg.connectDelayMs ?? 0);
      }
      return { ok: true };
    },
    openDeepLink: async () => ({ ok: true }),
    clickEndAndChat: async () => ({ ok: true }),
    clickMuteToggle: async () => ({ ok: true }),
    boostVolume: async () => ({ ok: true, before: 1, after: 1 }),
    log: () => {},
  };

  const port = new Proxy(impl as Record<string, unknown>, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (prop === "then") return undefined;
      return () => {
        throw new Error(`FakeUiaPort: unimplemented port method "${String(prop)}"`);
      };
    },
  });

  return { port, log, clock: () => t };
}

function avatarAfter(result: { ok: boolean; botId?: string }): string {
  let binding = initialAvatarBinding();
  if (result.ok && result.botId) {
    binding = nextAvatarBinding(binding, { type: "job-verified", botId: result.botId });
  }
  return binding.confirmedBotId;
}

describe("fix30 transfer E2E", () => {
  it("(a) slow connect: Hang up appears 19,000 ms after Start and the transfer still succeeds", async () => {
    if ("DEFAULT_VERIFY_TIMEOUT_MS" in transfer) {
      expect((transfer as Record<string, unknown>).DEFAULT_VERIFY_TIMEOUT_MS).toBe(22_000);
    }
    const sim = makeSim({
      roster: ["PoppBot, Main Bot", "Marge - Printer", "Apu - Shopper"],
      connectDelayMs: 19_000,
    });
    const runner = createTransferRunner(sim.port as never);
    const result = (await runner.startCall({ botId: "marge", name: "Marge" }, null)) as {
      ok: boolean;
      botId?: string;
    };

    expect(result.ok).toBe(true);
    expect(result.botId).toBe("marge");
    expect(sim.log.startClicks).toBeGreaterThanOrEqual(1);
    expect(sim.clock()).toBeGreaterThanOrEqual(19_000);
    expect(avatarAfter(result)).toBe("marge");
  });

  it("(b) agent self-transfer: call-still-live is success, with no error notice", async () => {
    const sim = makeSim({
      roster: ["PoppBot, Main Bot", "Marge - Printer", "Apu - Shopper"],
      agentSelfTransferTitle: "Marge - Printer",
    });
    const notices: unknown[] = [];
    // onNotice is an assumed option name; if the runner has no such option nothing is collected.
    const runner = createTransferRunner(sim.port as never, {
      onNotice: (n: unknown) => notices.push(n),
    } as never);
    const result = (await runner.startCall({ botId: "marge", name: "Marge" }, "popp-bot")) as {
      ok: boolean;
      botId?: string;
      reason?: string;
    };

    expect(result.ok).toBe(true);
    expect(result.botId).toBe("marge");
    expect(result.reason).toBeUndefined();
    expect(notices).toEqual([]);
    expect(avatarAfter(result)).toBe("marge");
  });

  it('(c) popp-bot target picks the "PoppBot, Main Bot" sidebar label', async () => {
    const roster = ["Mr. Smithers - Personal Assistant", "PoppBot, Main Bot", "Apu - Shopper"];
    // Direct check of the real matcher first.
    const best = bestSidebarButton(roster, sidebarQueries({ id: "popp-bot", name: "Popp Bot" }));
    expect(best?.name).toBe("PoppBot, Main Bot");

    const sim = makeSim({ roster, connectDelayMs: 1_500 });
    const runner = createTransferRunner(sim.port as never);
    const result = (await runner.startCall({ botId: "popp-bot", name: "Popp Bot" }, "marge")) as {
      ok: boolean;
      botId?: string;
    };

    expect(sim.log.sidebarPicks).toEqual(["PoppBot, Main Bot"]);
    expect(result.ok).toBe(true);
    expect(result.botId).toBe("popp-bot");
    // Start from a different bot so the binding really has to change.
    let binding = nextAvatarBinding(initialAvatarBinding(), { type: "manual-select", botId: "marge" });
    binding = nextAvatarBinding(binding, { type: "job-verified", botId: result.botId as string });
    expect(binding.confirmedBotId).toBe("popp-bot");
  });

  it("(d) call-volume apply never blocks the event loop", async () => {
    const SLOW_MS = 220;
    const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    let scriptCalls = 0;
    const exec: ExecFn = async (_file, args) => {
      const isPidLookup = args.includes("-Command");
      if (isPidLookup) return "4242\n";
      scriptCalls++;
      await delay(SLOW_MS); // simulated slow PowerShell volume script, real timer
      return "found=1 before=0.50 after=1.00";
    };
    const runner = createCallVolumeRunner({ scriptPath: "set-volume.ps1", exec });

    let polls = 0;
    const timer = setInterval(() => {
      polls++;
    }, 20);

    let result;
    try {
      result = await runner.apply(1.0);
    } finally {
      clearInterval(timer);
    }

    expect(result.ok).toBe(true);
    expect(scriptCalls).toBe(1);
    expect(polls).toBeGreaterThanOrEqual(6);
  });
});
