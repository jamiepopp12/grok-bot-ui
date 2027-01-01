/**
 * fix39: keep the transferred bot on stage right after a SUCCESSFUL transfer/wake.
 *
 * jobEndedAt is a success-only marker (set only when a job verified Hang up, 0 at job start and on a real end),
 * so a failed job never qualifies and fix38c (no stale bot on idle->live) still holds.
 */

/** How long a live->idle poll right after a verified job is treated as "the old call going down" (ms). */
export const TRANSFER_SETTLE_MS = 2500;

export interface VerifiedStageInput {
  /** Date.now() when the job verified (0: no successful job, or a real end cleared it). */
  jobEndedAt: number;
  /** Bot the sticky hold is on. */
  stickyBotId: string | null;
  /** Bot the last job verified. */
  verifiedBotId: string | null;
  now: number;
  /** Only this long after jobEndedAt (ms). */
  windowMs: number;
}

/** The verified bot when a successful job ended less than windowMs ago, else null. */
export function justVerifiedBot(input: VerifiedStageInput): string | null {
  const { jobEndedAt, stickyBotId, verifiedBotId, now, windowMs } = input;
  if (!(jobEndedAt > 0) || !stickyBotId || stickyBotId !== verifiedBotId) return null;
  return Math.max(0, now - jobEndedAt) < windowMs ? verifiedBotId : null;
}

/** ms left of the settle window (0: do not hold; reset now). */
export function settleRemainingMs(input: Omit<VerifiedStageInput, "windowMs">, settleMs: number = TRANSFER_SETTLE_MS): number {
  if (justVerifiedBot({ ...input, windowMs: settleMs }) === null) return 0;
  return Math.max(0, settleMs - Math.max(0, input.now - input.jobEndedAt));
}
