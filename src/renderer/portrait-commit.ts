import { POPP_BOT_ID } from "../bots/handoff";

export interface PortraitHoldInput {
  /** A wake/transfer/hangup job is in flight. */
  jobActive: boolean;
  /** Bot the UI is heading to (avatarBotId from the desk view). */
  targetBotId: string;
  /** Bot currently on screen. */
  shownBotId: string;
  /** True when the active job is an explicit transfer whose target is committed (fix32). */
  transferCommitted: boolean;
}

/**
 * Should the portrait swap hold the displayed bot?
 * fix31 held the previous bot while any job ran and the target was Popp Bot (no-flicker for idle gaps
 * and hang-up/idle returns). fix32: an explicit committed transfer may switch the screen immediately,
 * so the hold is released for it. Unrelated job gaps keep the old no-flicker hold.
 */
export function shouldHoldPortrait(input: PortraitHoldInput): boolean {
  if (!input.jobActive) return false;
  if (input.targetBotId !== POPP_BOT_ID) return false;
  if (input.shownBotId === POPP_BOT_ID) return false;
  if (input.transferCommitted) return false;
  return true;
}

/**
 * Which bot id the UI should treat as the target. A transfer job in flight wins (fix33: no effect
 * round-trip, so the receiving bot shows in the same render), then a failed-transfer restore, then a
 * committed transfer, otherwise the view's target is used.
 */
export function resolveCommittedTarget(input: {
  viewTargetBotId: string;
  committedBotId: string | null;
  failedRestoreBotId: string | null;
  /** Target of the explicit transfer job in flight right now, if any. */
  jobTargetBotId?: string | null;
}): string {
  if (input.jobTargetBotId) return input.jobTargetBotId;
  if (input.failedRestoreBotId) return input.failedRestoreBotId;
  if (input.committedBotId) return input.committedBotId;
  return input.viewTargetBotId;
}

/** Warm the cache so the target portrait swaps in without a gap. Safe in non-DOM environments. */
export function preloadPortrait(src: string): void {
  if (!src || typeof Image === "undefined") return;
  const img = new Image();
  img.src = src;
  if (typeof img.decode === "function") img.decode().catch(() => undefined);
}
