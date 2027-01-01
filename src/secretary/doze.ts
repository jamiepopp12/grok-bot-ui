/** Idle time before the sleep emote. Speech, a click, the wake word, and a call all clear it. */
export const DOZE_AFTER_SEC_DEFAULT = 150;

export function dozeDue(lastActivityAt: number, now: number, afterSec: number, phase: string): boolean {
  if (phase !== "idle") return false;
  const seconds = Number.isFinite(afterSec) ? afterSec : DOZE_AFTER_SEC_DEFAULT;
  if (seconds <= 0) return false;
  return now - lastActivityAt >= seconds * 1000;
}

/** Sleep is only a picture. The microphone stays armed in every desk phase. */
export function sleepKeepsListening(phase: string): boolean {
  return phase === "idle" || phase === "waking" || phase === "calling" || phase === "transferring" || phase === "hanging-up";
}

/** Tracks whether `level >= gate` has held continuously for at least `holdMs` ms. */
export function sustainedAboveGate(
  since: number | null,
  level: number,
  gate: number,
  now: number,
  holdMs = 1000,
): { since: number | null; active: boolean } {
  if (!(level >= gate)) return { since: null, active: false };
  const start = since ?? now;
  return { since: start, active: now - start >= holdMs };
}

/** Why the doze clock must hold (keep awake, or wake) this tick. First match wins. null means the clock may run. */
export type DozeHoldReason = "phase" | "callLive" | "level" | "micLive";

export function dozeHoldReason(i: {
  phase: string;
  deskStatus: string;
  callMaybeLive: boolean;
  levelActive: boolean;
  micBacked: boolean;
}): DozeHoldReason | null {
  if (i.phase !== "idle") return "phase";
  if (i.callMaybeLive || i.deskStatus !== "idle") return "callLive";
  if (i.levelActive) return "level";
  if (i.micBacked) return "micLive";
  return null;
}
