import type { GrokMuteState } from "./call-signals";
import type { MutePress } from "./mute";

/**
 * Pure mute interlock + stale-poll guard. No I/O, no timers, no npm deps.
 *
 * Modes
 *  - "call": a Grok Bot call is live. Grok Bot's real mute ToggleState (from UIA) is the single source of truth.
 *  - "idle": no call. Local Popp Bot mute (wake words + voice commands). Nothing touches Grok Bot.
 *
 * Wiring (useSecretary.ts)
 *  - Poll:   const token = mi.snapshotStarted();  ...await UIA read...  mi.observe(token, { hangup, mute });
 *            Take the token BEFORE the request is sent, never after it returns.
 *  - Press:  const r = mi.press(kind, source);
 *            "set-local": already applied inside the interlock. Just re-read view().muted.
 *            "set-grok":  const e = mi.actionStarted(); run the UIA toggle (use muteTogglePlan with a fresh read);
 *                         mi.actionFinished(e, { ok, mute: <read back after the toggle> }).
 *            "none":      do nothing (r.dropped says why, good for the log).
 *  - Call start/end: observe() derives it from snap.hangup. setCallLive() is there for other signals.
 *    Transfer with no visible gap: call newCall().
 *  - Voice: route selfMuteCommand() results through press() even while view().muted is true,
 *    or "unmute" can never be heard. Gate only the other wake words/commands on view().muted.
 *  - Render the badge from view(). Never from a raw poll.
 */

export type MuteTarget = "on" | "off";
export type PressSource = "click" | "voice";
export type MuteBadge = "muted" | "live" | "muting" | "unmuting" | "idle";

export interface PressResult {
  action: "none" | "set-grok" | "set-local";
  target?: MuteTarget;
  /** Why nothing was done (for logs). */
  dropped?: string;
}
/** Captured when a poll request STARTS. */
export interface SnapshotToken {
  epoch: number;
  at: number;
}
export interface MuteSnapshot {
  hangup: boolean;
  mute: GrokMuteState;
}
export interface ActionResult {
  ok: boolean;
  /** Mute state read back after the toggle. */
  mute: GrokMuteState;
}
export interface ObserveResult {
  callChanged: boolean;
  /** Grok mute state held by the interlock changed. */
  muteChanged: boolean;
  /** The snapshot was too old (call or mute fence) or contradicted an in-flight action, so its mute was ignored. */
  stale: boolean;
  /** A fresh read, after the settle window, contradicts an action that reported ok but was never read back. */
  contradicted?: boolean;
}
export interface MuteView {
  mode: "call" | "idle";
  /** Effective state. In flight, this is the pending target. Use it to gate wake words. */
  muted: boolean;
  pending: MuteTarget | null;
  badge: MuteBadge;
}

export interface MuteInterlock {
  /** Returns true when the mode changed. Same value again is a no-op. Entering or leaving a call bumps the epoch. */
  setCallLive(live: boolean): boolean;
  /** A different call began without a visible gap (transfer). Forgets the old call's mute and in-flight action. */
  newCall(): void;
  press(kind: MutePress, source: PressSource): PressResult;
  /** Call right before running the Grok Bot toggle. Bumps and returns the epoch. Pass it to actionFinished. */
  actionStarted(): number;
  /** Call as soon as the toggle invoke returns ok. Reads that START after this verify the toggle, even once the action has finished. */
  actionInvoked(epoch: number): void;
  /** Returns false (ignored) when the epoch does not match the action in flight, e.g. the call ended meanwhile. */
  actionFinished(epoch: number, result: ActionResult): boolean;
  snapshotStarted(): SnapshotToken;
  observe(token: SnapshotToken, snap: MuteSnapshot): ObserveResult;
  view(): MuteView;
}

/** After an ok invoke with no read-back, a contradicting read inside this window is a lagging button, not a failure (Grok Bot's mute lag was seen up to 13.8 s). */
export const UNVERIFIED_SETTLE_MS = 16000;

export function createMuteInterlock(now: () => number = Date.now): MuteInterlock {
  let epoch = 0;
  /** Snapshots started before this are stale for call up/down. */
  let callFence = 0;
  /** Snapshots started before this are stale for mute (bumped by call changes and mute actions). */
  let muteFence = 0;
  let callLive = false;
  /** Idle (Popp Bot) mute. Never touched during a call, so it is restored automatically when the call ends. */
  let localMuted = false;
  let grok: GrokMuteState = "unknown";
  let flight: { target: MuteTarget; epoch: number | null } | null = null;
  /** Set when the toggle invoke returned ok. Reads started at or after it are fresh once the action finishes. */
  let invokeFence: number | null = null;
  /** An ok invoke that was never read back. Its target is assumed until a fresh read confirms or (after the settle window) contradicts it. */
  let unverified: { target: MuteTarget; at: number } | null = null;

  const resetCall = (live: boolean): void => {
    callLive = live;
    callFence = muteFence = ++epoch;
    grok = "unknown";
    flight = null;
    invokeFence = null;
    unverified = null;
  };
  const muted = (): boolean => (callLive ? (flight ? flight.target === "on" : grok === "on") : localMuted);

  return {
    setCallLive(live) {
      if (live === callLive) return false;
      resetCall(live);
      return true;
    },

    newCall() {
      if (callLive) resetCall(true);
    },

    press(kind, _source) {
      if (callLive && flight) {
        const t: MuteTarget | null = kind === "toggle" ? null : kind === "mute" ? "on" : "off";
        const dropped = t === null ? "in-flight-toggle" : t === flight.target ? "in-flight-same-target" : "in-flight-opposite-target";
        return { action: "none", dropped };
      }
      const unknown = callLive && grok === "unknown";
      if (unknown && kind === "toggle") return { action: "none", dropped: "mute-state-unknown" };
      const cur = muted();
      const target: MuteTarget = (kind === "toggle" ? !cur : kind === "mute") ? "on" : "off";
      // With an unknown real state an explicit target still goes through; the host re-reads before toggling.
      if (!unknown && cur === (target === "on")) return { action: "none", dropped: "already-" + target };
      if (!callLive) {
        localMuted = target === "on";
        return { action: "set-local", target };
      }
      flight = { target, epoch: null };
      unverified = null;
      return { action: "set-grok", target };
    },

    actionStarted() {
      if (flight && flight.epoch !== null) return flight.epoch;
      const e = ++epoch;
      muteFence = e;
      invokeFence = null;
      if (flight) flight.epoch = e;
      return e;
    },

    actionInvoked(e) {
      if (flight && flight.epoch === e && invokeFence === null) invokeFence = ++epoch;
    },

    actionFinished(e, result) {
      if (!flight || flight.epoch !== e) return false;
      const target = flight.target;
      flight = null;
      // Reads that started after the invoke returned stay fresh. Without an invoke, nothing started earlier counts.
      const invoked = invokeFence !== null;
      muteFence = invokeFence ?? ++epoch;
      invokeFence = null;
      unverified = null;
      // Verified read-back wins. ok with an unreadable state assumes the target; the next fresh poll corrects it.
      // A failed action with an unreadable state keeps the last known state.
      if (result.mute !== "unknown") grok = result.mute;
      else if (result.ok) {
        grok = target;
        if (invoked) unverified = { target, at: now() };
      }
      return true;
    },

    snapshotStarted() {
      return { epoch, at: now() };
    },

    observe(token, snap) {
      const res: ObserveResult = { callChanged: false, muteChanged: false, stale: false };
      if (token.epoch < callFence) {
        res.stale = true;
        return res;
      }
      if (snap.hangup !== callLive) {
        resetCall(snap.hangup);
        res.callChanged = true;
        // First evidence of the new call: adopt its real mute state (the token passed the call fence).
        if (snap.hangup && snap.mute !== "unknown") {
          grok = snap.mute;
          res.muteChanged = true;
        }
        return res;
      }
      if (!callLive || snap.mute === "unknown") return res;
      if (flight) {
        // In flight, only a snapshot that confirms the pending target counts.
        if (snap.mute !== flight.target) {
          res.stale = true;
          return res;
        }
      } else if (token.epoch < muteFence) {
        res.stale = true;
        return res;
      } else if (unverified) {
        if (snap.mute === unverified.target) {
          unverified = null;
        } else if (now() - unverified.at < UNVERIFIED_SETTLE_MS) {
          // Grok Bot's button can lag a good invoke. Keep the assumed state while it settles.
          res.stale = true;
          return res;
        } else {
          unverified = null;
          res.contradicted = true;
        }
      }
      res.muteChanged = grok !== snap.mute;
      grok = snap.mute;
      return res;
    },

    view() {
      const pending: MuteTarget | null = callLive && flight ? flight.target : null;
      const m = muted();
      const badge: MuteBadge = !callLive
        ? "idle"
        : pending
          ? pending === "on"
            ? "muting"
            : "unmuting"
          : m
            ? "muted"
            : "live";
      return { mode: callLive ? "call" : "idle", muted: m, pending, badge };
    },
  };
}

/**
 * True when local speech (wake words, transfers, mic level) must be gated. Follows the effective (optimistic) state
 * at once; a pending unmute releases the gate even while the verified status still says muted.
 */
export function muteGateActive(view: MuteView, status: string): boolean {
  return view.muted || (status === "muted" && !view.pending);
}
