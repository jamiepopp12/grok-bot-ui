export type RawPoll = {
  ok?: boolean;
  windows?: number;
  treeReady?: boolean;
  hangup?: boolean;
  start?: boolean;
  /** fix38: the End and chat modal is open (the call is still there even without a Hang up button). */
  endChatModal?: boolean;
  mute?: string;
  note?: string;
  error?: string;
};
export type HeldStatus = "live" | "muted" | "idle";

/** fix38: ceilings on how long unreadable polls may keep a call "held live". Whichever trips first ends the hold. */
export const DEFAULT_MAX_HOLD_POLLS = 6;
export const DEFAULT_MAX_HOLD_MS = 6000;

export interface CallHoldOptions {
  /** Max consecutive failed/unreadable polls that may hold a live call (default 4). */
  maxHoldPolls?: number;
  /** Max time (ms) since the first failed poll that may hold a live call (default 6000). */
  maxHoldMs?: number;
  /** Clock, injectable for tests. */
  now?: () => number;
}

export interface CallHold {
  /** Feed every poll. Returns the status to display and whether this poll was a real read. */
  ingest(poll: RawPoll, derived: HeldStatus): { status: HeldStatus; real: boolean; held: boolean };
  status(): HeldStatus;
  heldLive(): boolean; // last confirmed live/muted and currently held because reads are failing
}

/** A poll is a real read only when the host answered with a usable UI tree. */
export function isRealRead(poll: RawPoll): boolean {
  return poll.ok !== false && poll.windows !== 0 && poll.treeReady !== false && !poll.error;
}

export function createCallHold(options: CallHoldOptions = {}): CallHold {
  const maxHoldPolls = options.maxHoldPolls ?? DEFAULT_MAX_HOLD_POLLS;
  const maxHoldMs = options.maxHoldMs ?? DEFAULT_MAX_HOLD_MS;
  const clock = options.now ?? (() => Date.now());

  let confirmed: HeldStatus = "idle"; // status from the last real read
  let shown: HeldStatus = "idle";
  let held = false;
  let failedReads = 0; // consecutive failed/unreadable polls
  let failedSince = 0; // clock time of the first failed poll in the current run

  const resetFailures = () => {
    failedReads = 0;
    failedSince = 0;
  };

  return {
    ingest(poll, derived) {
      const real = isRealRead(poll);

      // fix38: Start is back, Hang up is gone and no End and chat modal is open: Grok Bot ended the call.
      // Definitive, even when another field is partial or the read is otherwise unreadable.
      if (poll.start === true && poll.hangup !== true && poll.endChatModal !== true) {
        confirmed = "idle";
        shown = "idle";
        held = false;
        resetFailures();
        return { status: shown, real, held };
      }

      if (real) {
        resetFailures();
        if (poll.hangup === false && poll.endChatModal !== true) {
          // fix38: a real read with no Hang up button (and no modal) is an ended call. Never hold live.
          confirmed = "idle";
          shown = "idle";
          held = false;
        } else {
          // Hang up present, or the End and chat modal is open: respect the derived live/muted status.
          confirmed = derived;
          shown = confirmed;
          held = false;
        }
      } else {
        if (failedReads === 0) failedSince = clock();
        failedReads += 1;
        if (confirmed !== "idle" && (failedReads > maxHoldPolls || clock() - failedSince > maxHoldMs)) {
          // fix38: bounded hold. Unreadable polls can never keep a call live indefinitely.
          confirmed = "idle";
        }
        held = confirmed !== "idle";
        shown = held ? confirmed : "idle";
      }
      return { status: shown, real, held };
    },
    status: () => shown,
    heldLive: () => held,
  };
}
