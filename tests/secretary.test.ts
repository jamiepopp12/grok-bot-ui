import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  deriveCallStatus,
  snapshotFromControls,
  type GrokCallStatus,
  type UiaControl,
} from "../src/secretary/call-signals";
import { initialSilenceState, stepSilenceBookkeeping, type SilenceBookkeepingState } from "../src/secretary/machine";

const HANGUP_AFTER_MS = 60_000;

interface Tick {
  status?: GrokCallStatus;
  runnerIdle?: boolean;
  micTalking?: boolean;
  grokTalking?: boolean;
}

function tick(state: SilenceBookkeepingState, now: number, input: Tick = {}, hangupAfterMs = HANGUP_AFTER_MS) {
  return stepSilenceBookkeeping(state, {
    status: input.status ?? "live",
    runnerIdle: input.runnerIdle ?? true,
    micTalking: input.micTalking ?? false,
    grokTalking: input.grokTalking ?? false,
    now,
    hangupAfterMs,
  });
}

/** Step once a second from `from` to `to` (inclusive) and report every moment a hang-up was requested. */
function walk(state: SilenceBookkeepingState, from: number, to: number, input: Tick = {}, hangupAfterMs = HANGUP_AFTER_MS) {
  const times: number[] = [];
  let current = state;
  for (let now = from; now <= to; now += 1_000) {
    const step = tick(current, now, input, hangupAfterMs);
    current = step.state;
    if (step.requestHangup) times.push(now);
  }
  return { state: current, times };
}

function button(name: string, extra: Partial<UiaControl> = {}): UiaControl {
  return { controlType: "ControlType.Button", name, ...extra };
}

describe("call status from the UI tree", () => {
  it("walks idle, live, muted, and back to idle as controls change", () => {
    const idle = snapshotFromControls([button("Start voice chat")], 1);
    expect(deriveCallStatus(idle)).toBe("idle");

    const live = snapshotFromControls([button("Hang up"), button("Mute")], 2);
    expect(deriveCallStatus(live)).toBe("live");

    const muted = snapshotFromControls([button("Hang up"), button("Unmute")], 3);
    expect(deriveCallStatus(muted)).toBe("muted");

    const backToLive = snapshotFromControls([button("Hang up"), button("Mute")], 4);
    expect(deriveCallStatus(backToLive)).toBe("live");

    const ended = snapshotFromControls([button("Start voice chat")], 5);
    expect(deriveCallStatus(ended)).toBe("idle");
    expect(ended.seq).toBe(5);
  });

  it("does not turn a screen full of quoted text into a call", () => {
    const state = snapshotFromControls([
      { controlType: "ControlType.Text", name: "Hang up", inTranscript: true },
      { controlType: "ControlType.Text", name: "Mute", inTranscript: true },
      { controlType: "ControlType.Group", name: "Voice chat" },
    ]);
    expect(deriveCallStatus(state)).toBe("idle");
    expect(state.treeReady).toBe(true);
  });
});

describe("silence bookkeeping", () => {
  it("does not request before the hang-up setting, then requests exactly once", () => {
    const t0 = 1_000;
    const early = walk(initialSilenceState(), t0, t0 + HANGUP_AFTER_MS - 1_000);
    expect(early.times).toEqual([]);
    expect(early.state.hangupRequested).toBe(false);

    const atDeadline = tick(early.state, t0 + HANGUP_AFTER_MS);
    expect(atDeadline.requestHangup).toBe(false);
    expect(atDeadline.state.hangupIn).not.toBeNull();
    expect(atDeadline.state.hangupIn as number).toBeGreaterThan(0);

    const full = walk(initialSilenceState(), t0, t0 + HANGUP_AFTER_MS + 120_000);
    expect(full.times).toHaveLength(1);
    expect(full.times[0]).toBeGreaterThanOrEqual(t0 + HANGUP_AFTER_MS);
    expect(full.state.hangupRequested).toBe(true);
  });

  it("uses the setting it is given", () => {
    const t0 = 0;
    const short = walk(initialSilenceState(), t0, 200_000, {}, 10_000);
    const long = walk(initialSilenceState(), t0, 200_000, {}, 60_000);
    expect(short.times).toHaveLength(1);
    expect(long.times).toHaveLength(1);
    expect(short.times[0]).toBeGreaterThanOrEqual(10_000);
    expect(short.times[0]).toBeLessThan(long.times[0]);
    expect(long.times[0]).toBeGreaterThanOrEqual(60_000);
  });

  it("counts a muted call as a call", () => {
    const run = walk(initialSilenceState(), 0, HANGUP_AFTER_MS + 120_000, { status: "muted" });
    expect(run.times).toHaveLength(1);
  });

  it("resets everything when the call goes idle", () => {
    const quiet = walk(initialSilenceState(), 0, HANGUP_AFTER_MS + 120_000);
    expect(quiet.state.hangupRequested).toBe(true);
    const idle = tick(quiet.state, 300_000, { status: "idle" });
    expect(idle.state).toEqual(initialSilenceState());
    expect(idle.requestHangup).toBe(false);

    const never = walk(initialSilenceState(), 0, HANGUP_AFTER_MS + 120_000, { status: "idle" });
    expect(never.times).toEqual([]);
    expect(never.state).toEqual(initialSilenceState());
  });

  it("restarts the quiet clock when either side talks, and allows one new request afterwards", () => {
    for (const talker of ["micTalking", "grokTalking"] as const) {
      const first = walk(initialSilenceState(), 0, HANGUP_AFTER_MS + 120_000);
      expect(first.times).toHaveLength(1);

      const talked = tick(first.state, 400_000, { [talker]: true });
      expect(talked.requestHangup).toBe(false);
      expect(talked.state.hangupRequested).toBe(false);

      const resumeAt = 401_000;
      const second = walk(talked.state, resumeAt, resumeAt + HANGUP_AFTER_MS + 120_000);
      expect(second.times).toHaveLength(1);
      expect(second.times[0]).toBeGreaterThanOrEqual(resumeAt + HANGUP_AFTER_MS);
    }
  });

  it("cancels a pending grace period when someone starts talking", () => {
    for (const talker of ["micTalking", "grokTalking"] as const) {
      const pending = walk(initialSilenceState(), 0, HANGUP_AFTER_MS);
      expect(pending.times).toEqual([]);
      expect(pending.state.hangupIn).not.toBeNull();
      const talked = tick(pending.state, HANGUP_AFTER_MS + 500, { [talker]: true });
      expect(talked.requestHangup).toBe(false);
      expect(talked.state.hangupIn).toBeNull();
      expect(talked.state.hangupRequested).toBe(false);
    }
  });

  it("waits for an idle runner at the deadline instead of dropping the request", () => {
    const end = HANGUP_AFTER_MS + 120_000;
    const busy = walk(initialSilenceState(), 0, end, { runnerIdle: false });
    expect(busy.times).toEqual([]);
    expect(busy.state.hangupRequested).toBe(false);

    const freed = tick(busy.state, end + 1_000, { runnerIdle: true });
    expect(freed.requestHangup).toBe(true);
    expect(freed.state.hangupRequested).toBe(true);

    const again = tick(freed.state, end + 2_000, { runnerIdle: true });
    expect(again.requestHangup).toBe(false);
    expect(again.state.hangupRequested).toBe(true);
  });

  it("drives the hang-up from real UI snapshots end to end", () => {
    let state = initialSilenceState();
    const hits: number[] = [];
    for (let now = 0; now <= HANGUP_AFTER_MS + 120_000; now += 1_000) {
      const status = deriveCallStatus(snapshotFromControls([button("Hang up"), button("Mute")], now));
      const step = tick(state, now, { status });
      state = step.state;
      if (step.requestHangup) hits.push(now);
    }
    expect(hits).toHaveLength(1);

    const status = deriveCallStatus(snapshotFromControls([button("Start voice chat")], 999));
    expect(status).toBe("idle");
    expect(tick(state, 400_000, { status }).state).toEqual(initialSilenceState());
  });
});

describe("uia host", () => {
  const text = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");

  it("stays running and reads the shared call-signal table", () => {
    expect(text).toMatch(/SetApartmentState\(ApartmentState\.MTA\)/);
    expect(text).toMatch(/ReadLine/);
    expect(text).toContain("call-signals.json");
  });

  it("knows about the conversation transcript so quoted text is never a control", () => {
    expect(text).toMatch(/transcript/i);
  });

  it("holds no credentials", () => {
    expect(text).not.toMatch(/xai-[A-Za-z0-9_-]{8,}/);
    expect(text).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{8,}/);
  });
});
