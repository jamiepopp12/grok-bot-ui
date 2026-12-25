export type RawPoll = { ok?: boolean; windows?: number; treeReady?: boolean; hangup?: boolean; start?: boolean; mute?: string; note?: string; error?: string };
export type HeldStatus = "live" | "muted" | "idle";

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

export function createCallHold(): CallHold {
  let confirmed: HeldStatus = "idle"; // status from the last real read
  let shown: HeldStatus = "idle";
  let held = false;
  return {
    ingest(poll, derived) {
      const real = isRealRead(poll);
      if (real) {
        confirmed = poll.hangup === false ? "idle" : derived;
        shown = confirmed;
        held = false;
      } else {
        held = confirmed !== "idle";
        shown = held ? confirmed : "idle";
      }
      return { status: shown, real, held };
    },
    status: () => shown,
    heldLive: () => held,
  };
}
