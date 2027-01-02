import type { GrokCallStatus } from "./call-signals";
import { stepSilence } from "./silence";

export interface SilenceBookkeepingState {
  quietSince: number | null;
  hangupIn: number | null;
  hangupRequested: boolean;
}

export function initialSilenceState(): SilenceBookkeepingState {
  return { quietSince: null, hangupIn: null, hangupRequested: false };
}

/**
 * Quiet means neither Jamie nor Grok Bot is talking. Idle resets everything.
 * hangupAfterMs is the setting; stepSilence still adds its usual grace.
 * requestHangup fires at most once per quiet stretch, and only when the runner is idle.
 * If the runner is busy at the deadline, the request waits until it is idle.
 */
export function stepSilenceBookkeeping(
  state: SilenceBookkeepingState,
  input: {
    status: GrokCallStatus;
    runnerIdle: boolean;
    micTalking: boolean;
    grokTalking: boolean;
    now: number;
    hangupAfterMs: number;
  },
): { state: SilenceBookkeepingState; requestHangup: boolean } {
  if (input.status === "idle") return { state: initialSilenceState(), requestHangup: false };

  const active = input.micTalking || input.grokTalking;
  const clock = stepSilence(active ? null : state.quietSince, input.now, active, input.hangupAfterMs / 1000);
  const already = active ? false : state.hangupRequested;
  const requestHangup = clock.hangup && input.runnerIdle && !already;

  return {
    state: {
      quietSince: clock.quietSince,
      hangupIn: clock.hangupIn,
      hangupRequested: already || requestHangup,
    },
    requestHangup,
  };
}
