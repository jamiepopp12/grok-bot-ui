// @vitest-environment node
//
// Install as tests/fix24-silence-reset.test.ts.
//
// fix24: the silence auto hang-up clock (quietSince) was only reset by the 700 ms background poll.
// That poll is skipped while a wake/transfer job runs, so idle gaps inside a transfer were seen only
// by runner snapshots through ingest(). The clock kept running across calls and hung up a live call
// about 63 s after the first call went live. The fix adds in ingest():
//   if (next === "idle") silenceRef.current = initialSilenceState();
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { liveBotFromLabels } from "../src/secretary/avatar";
import { deriveCallStatus, type GrokUiState } from "../src/secretary/call-signals";
import {
  initialSilenceState,
  stepSilenceBookkeeping,
  type SilenceBookkeepingState,
} from "../src/secretary/machine";
import { SILENCE_GRACE_MS } from "../src/secretary/silence";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readSource(rel: string): string {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

describe("fix24: ingest() resets the silence clock on idle", () => {
  it("source: ingest() contains the idle reset statement", () => {
    const src = readSource("src/renderer/useSecretary.ts");
    // fix31: ingest() takes a third argument (token: SnapshotToken); match the declaration up to it.
    const startMarker = "const ingest = (snap: GrokUiState, poll: PollResult,";
    const start = src.indexOf(startMarker);
    expect(start, "ingest() declaration not found").toBeGreaterThanOrEqual(0);

    const refreshAt = src.indexOf("const refresh", start);
    // Fall back to a reasonable window if the end marker ever moves.
    const end = refreshAt > start ? refreshAt : Math.min(src.length, start + 6000);
    const body = src.slice(start, end);

    expect(body).toMatch(
      /if\s*\(\s*next\s*===\s*"idle"\s*\)\s*\{?\s*silenceRef\.current\s*=\s*initialSilenceState\(\)/,
    );
  });

  describe("behavioural simulation of the silence clock across a transfer", () => {
    const HANGUP_AFTER_MS = 60_000;
    const sec = (n: number) => n * 1000;

    /**
     * Timeline (all quiet, nobody talking, runner idle at each check):
     *   t=0    first call live, background poll steps the clock (quietSince = 0)
     *   t=10   transfer job starts, background polls are skipped from here on
     *   t=20   idle gap inside the transfer, seen ONLY by a runner snapshot via ingest()
     *   t=40   new call live, transfer finished, background polls resume
     *   t=64   check: should the silence clock hang up?
     *
     * resetOnIdleIngest = true  -> fixed behaviour (ingest resets state on idle)
     * resetOnIdleIngest = false -> old behaviour (idle gap leaves the clock alone,
     *                              because only background polls reset it and they are skipped)
     */
    function run(resetOnIdleIngest: boolean) {
      let state: SilenceBookkeepingState = initialSilenceState();

      const poll = (t: number) => {
        const step = stepSilenceBookkeeping(state, {
          status: "live",
          runnerIdle: true,
          micTalking: false,
          grokTalking: false,
          now: sec(t),
          hangupAfterMs: HANGUP_AFTER_MS,
        });
        state = step.state;
        return step.requestHangup;
      };

      // t=0: first call goes live, background poll starts the quiet clock.
      const at0 = poll(0);

      // t=10..40: a wake/transfer job runs. Background polls are skipped (modelled by not calling poll()).
      // t=20: idle snapshot arrives through ingest() only.
      if (resetOnIdleIngest) state = initialSilenceState();

      // t=40: new call is live and background polls resume.
      const at40 = poll(40);
      const quietSinceAt40 = state.quietSince;

      // t=64: the check that mattered.
      const at64 = poll(64);

      return { at0, at40, at64, quietSinceAt40 };
    }

    it("sanity: deadline is hangupAfterMs plus grace, i.e. 63 s", () => {
      expect(SILENCE_GRACE_MS).toBe(3000);
      expect(HANGUP_AFTER_MS + SILENCE_GRACE_MS).toBe(sec(63));
    });

    it("fixed behaviour: idle seen by ingest() resets the clock, so no hang-up at t=64", () => {
      const result = run(true);
      expect(result.at0).toBe(false);
      expect(result.at40).toBe(false);
      // The clock restarted when the new call went live.
      expect(result.quietSinceAt40).toBe(sec(40));
      expect(result.at64).toBe(false);
    });

    it("old behaviour: idle gap is not seen by a poll, clock runs across calls and hangs up at t=64", () => {
      const result = run(false);
      expect(result.at0).toBe(false);
      expect(result.at40).toBe(false);
      // The clock is still anchored at the first call's start.
      expect(result.quietSinceAt40).toBe(0);
      expect(result.at64).toBe(true);
    });
  });

  describe("avatar / live-status derivation", () => {
    const base: GrokUiState = {
      hangup: false,
      mute: "unknown",
      start: false,
      returnToCall: false,
      endChatModal: false,
      treeReady: true,
      seq: 1,
      hangupName: null,
      startName: null,
      muteName: null,
      modalNames: [],
    };

    it("hangup:false with treeReady:true is idle (never live without Hang up)", () => {
      expect(deriveCallStatus({ ...base, hangup: false, treeReady: true })).toBe("idle");
    });

    it("hangup:true with mute off is live", () => {
      expect(
        deriveCallStatus({ ...base, hangup: true, mute: "off", hangupName: "Hang up", seq: 2 }),
      ).toBe("live");
    });

    it('liveBotFromLabels(["Homer"], []) returns "homer"', () => {
      expect(liveBotFromLabels(["Homer"], [])).toBe("homer");
    });
  });

  // Badge note (src/secretary/presence.ts, deriveDeskView): for another bot (confirmedBotId set and
  // not "popp-bot") the badge shows "Live · <bot>" whenever status !== "muted", and "Muted · <bot>"
  // otherwise. This is only a note; no behaviour change is asserted here.
});
