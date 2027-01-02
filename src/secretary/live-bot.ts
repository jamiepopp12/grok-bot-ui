/**
 * Which bot is actually on the live Grok call.
 *
 * This is NOT the avatar. The avatar is a display value: it jumps to a job's target at job start and stays on
 * a failed job's target for the sticky hold. Transfer decisions (noop detection, immediate Hang up) must use
 * only evidence about the real call:
 *   - a job that verified a real Hang up on its target (verified), or
 *   - the live window title naming a bot (observed).
 * It is cleared whenever Hang up is gone (ended). It is never set from a job start or a failed job.
 */

import { justVerifiedBot, settleRemainingMs, type VerifiedStageInput } from "./transfer-stage";

/**
 * Passed as currentBotId when a call is live but its bot is not known.
 * It never equals a real target, so the runner never reports a noop and takes the immediate Hang up click.
 */
export const UNKNOWN_LIVE_BOT = "unknown-live";

export interface LiveBotTracker {
  /** A job verified Hang up on this bot's call. */
  verified(botId: string): void;
  /** The live window title named this bot. */
  observed(botId: string): void;
  /** Hang up is gone: no live call, so no live bot. */
  ended(): void;
  /** The bot on the live call, or null when not known (or no call). */
  get(): string | null;
  /** Pure (reads no tracker state): the bot a SUCCESSFUL job verified less than windowMs ago, else null. */
  recentVerified(input: Omit<VerifiedStageInput, "windowMs">, windowMs: number): string | null;
  /** Pure: ms to hold the stage against a late live->idle poll after a verified job (0: reset now). */
  settleRemaining(input: Omit<VerifiedStageInput, "windowMs">): number;
}

export function createLiveBotTracker(): LiveBotTracker {
  let bot: string | null = null;
  return {
    verified(botId) {
      if (botId) bot = botId;
    },
    observed(botId) {
      if (botId) bot = botId;
    },
    ended() {
      bot = null;
    },
    get() {
      return bot;
    },
    recentVerified(input, windowMs) {
      return justVerifiedBot({ ...input, windowMs });
    },
    settleRemaining(input) {
      return settleRemainingMs(input);
    },
  };
}

/**
 * The currentBotId to hand to TransferRunner.startCall.
 * null: no call (idle). A bot id: that bot is genuinely live. UNKNOWN_LIVE_BOT: live, bot not known.
 */
export function transferCurrentBot(idle: boolean, liveBotId: string | null): string | null {
  if (idle) return null;
  return liveBotId ?? UNKNOWN_LIVE_BOT;
}
