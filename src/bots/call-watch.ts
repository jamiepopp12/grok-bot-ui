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
