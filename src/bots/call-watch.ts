export type CallReading = "live" | "idle" | "unknown";

/** End-call controls mean the voice call is up. Start voice chat means it is idle. */
export function interpretCallButtons(names: string[]): CallReading {
  const labels = names.map((name) => name.toLowerCase());
  if (labels.some((name) => /end voice chat|hang up|end call|leave call/.test(name))) return "live";
  if (labels.some((name) => /start voice chat/.test(name))) return "idle";
  return "unknown";
}

export interface CallWatch {
  sawLive: boolean;
  idleStreak: number;
  startedAt: number;
}

export function stepCallWatch(
  state: CallWatch,
  reading: CallReading,
  now: number,
): { state: CallWatch; ended: boolean; reason: string } {
  if (reading === "live") {
    return { state: { ...state, sawLive: true, idleStreak: 0 }, ended: false, reason: "" };
  }
  if (reading === "unknown") return { state, ended: false, reason: "" };
  const idleStreak = state.idleStreak + 1;
  const next = { ...state, idleStreak };
  if (state.sawLive && idleStreak >= 2) return { state: next, ended: true, reason: "controls-gone" };
  if (now - state.startedAt >= 20_000 && idleStreak >= 2) return { state: next, ended: true, reason: "timeout" };
  return { state: next, ended: false, reason: "" };
}

export interface CallProbe {
  onCall: boolean;
  watch: CallWatch;
  event: "detected" | "ended" | "none";
  reason: string;
}

/**
 * A Hang up button means a call is live, whoever started it.
 * Polling this from launch is what notices a call Popp Bot did not place.
 */
export function applyCallProbe(onCall: boolean, watch: CallWatch, reading: CallReading, now: number): CallProbe {
  if (reading === "live") {
    const next = { sawLive: true, idleStreak: 0, startedAt: onCall ? watch.startedAt : now };
    if (!onCall) return { onCall: true, watch: next, event: "detected", reason: "hang-up" };
    return { onCall: true, watch: next, event: "none", reason: "" };
  }
  if (!onCall) return { onCall: false, watch, event: "none", reason: "" };
  const step = stepCallWatch(watch, reading, now);
  if (step.ended) return { onCall: false, watch: step.state, event: "ended", reason: step.reason };
  return { onCall: true, watch: step.state, event: "none", reason: "" };
}

/** Do not press Call while Hang up is already on screen. */
export function transferClickAllowed(reading: CallReading): boolean {
  return reading !== "live";
}
