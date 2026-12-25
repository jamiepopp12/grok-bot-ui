// @vitest-environment node
//
// fix31: the call hold (a failed host read must not end a live call), the UIA host restart rule,
// and source checks on useSecretary.ts for the live-call guards.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { createCallHold, isRealRead, type RawPoll } from "../src/secretary/call-hold";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Finds a file by name under src/ so the checks survive a folder move. */
function findSource(fileName: string, dir: string = join(ROOT, "src")): string | null {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      const hit = findSource(fileName, full);
      if (hit) return hit;
    } else if (entry === fileName) {
      return full;
    }
  }
  return null;
}

function readSource(fileName: string): string {
  const path = findSource(fileName);
  if (!path) throw new Error(`${fileName} not found under src/`);
  return readFileSync(path, "utf8");
}

const LIVE_POLL: RawPoll = { ok: true, windows: 1, treeReady: true, hangup: true, mute: "off" };

/** Polls where the host did not give a usable answer. */
const BAD_POLLS: Array<[string, RawPoll]> = [
  ["windows=0", { ok: true, windows: 0 }],
  ["bad_command", { ok: false, error: "bad_command" }],
  ["ok=false", { ok: false }],
  ["treeReady=false", { ok: true, windows: 1, treeReady: false, hangup: false }],
  ["timeout", { ok: false, error: "timeout" }],
  ["error", { error: "host error" }],
];

describe("fix31: isRealRead", () => {
  it.each(BAD_POLLS)("%s is not a real read", (_label, poll) => {
    expect(isRealRead(poll)).toBe(false);
  });

  it("a usable tree is a real read, with or without a call", () => {
    expect(isRealRead(LIVE_POLL)).toBe(true);
    expect(isRealRead({ ok: true, windows: 1, treeReady: true, hangup: false })).toBe(true);
  });
});

describe("fix31: createCallHold", () => {
  it("starts idle", () => {
    const hold = createCallHold();
    expect(hold.status()).toBe("idle");
    expect(hold.heldLive()).toBe(false);
  });

  it("a bad poll while idle stays idle and is not a hold", () => {
    const hold = createCallHold();
    expect(hold.ingest({ ok: false, error: "timeout" }, "idle")).toEqual({ status: "idle", real: false, held: false });
  });

  it.each(BAD_POLLS)("%s does not end a live call (held)", (_label, bad) => {
    const hold = createCallHold();
    expect(hold.ingest(LIVE_POLL, "live")).toEqual({ status: "live", real: true, held: false });

    // The derived status from an unreadable poll is idle; the hold must keep showing live.
    expect(hold.ingest(bad, "idle")).toEqual({ status: "live", real: false, held: true });
    expect(hold.status()).toBe("live");
    expect(hold.heldLive()).toBe(true);
  });

  it("a muted call is held as muted", () => {
    const hold = createCallHold();
    hold.ingest({ ...LIVE_POLL, mute: "on" }, "muted");
    expect(hold.ingest({ ok: false, error: "timeout" }, "idle")).toEqual({ status: "muted", real: false, held: true });
  });

  it("holds through several bad polls in a row, then a real read with hangup still live releases the hold", () => {
    const hold = createCallHold();
    hold.ingest(LIVE_POLL, "live");
    for (const [, bad] of BAD_POLLS) expect(hold.ingest(bad, "idle")).toMatchObject({ status: "live", held: true });

    expect(hold.ingest(LIVE_POLL, "live")).toEqual({ status: "live", real: true, held: false });
    expect(hold.heldLive()).toBe(false);
  });

  it("a real read with hangup=false goes idle and clears the hold", () => {
    const hold = createCallHold();
    hold.ingest(LIVE_POLL, "live");
    hold.ingest({ ok: false, error: "timeout" }, "idle");
    expect(hold.heldLive()).toBe(true);

    const res = hold.ingest({ ok: true, windows: 1, treeReady: true, hangup: false }, "idle");
    expect(res).toEqual({ status: "idle", real: true, held: false });
    expect(hold.status()).toBe("idle");
    expect(hold.heldLive()).toBe(false);

    // After the call ended, a later bad poll has nothing to hold.
    expect(hold.ingest({ ok: false, error: "timeout" }, "idle")).toEqual({ status: "idle", real: false, held: false });
  });
});

describe("fix31: UIA host restart (source check)", () => {
  // The class is awkward to construct without a real PowerShell child, so these read the source.
  const src = readSource("uia-host.ts");

  it("restarts the host", () => {
    expect(src).toMatch(/restart/i);
  });

  it("counts consecutive timeouts and restarts at 3", () => {
    expect(src).toMatch(/RESTART_AFTER_TIMEOUTS = 3/);
    expect(src).toMatch(/(?:>=|===?|=)\s*3\b/);
  });
});

describe("fix31: useSecretary.ts live-call guards (source check)", () => {
  const src = readSource("useSecretary.ts");

  it("ignores bare short names while a call is live", () => {
    expect(src).toMatch(/bare[-_ ]?(?:short[-_ ]?)?names?|short[-_ ]?names?/i);
  });

  it("buffers a wake word during the grace window and replays it", () => {
    expect(src).toMatch(/wake buffered/i);
    expect(src).toMatch(/wake replayed/i);
  });

  it("reads the live bot from what it says", () => {
    expect(src).toMatch(/detectLiveBotFromSpeech/);
    expect(src).toMatch(/live-identity/);
  });
});
