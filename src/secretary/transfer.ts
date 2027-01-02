import type { GrokMuteState, GrokUiState } from "./call-signals";
import { muteTogglePlan, type ToggleRead } from "./mute";
import { liveBotFromLabels } from "./avatar";
import { endFailedIsAlreadyOnTarget, liveChatMatchesTarget } from "./live-target";
import { nativeTargetLive, waitForNativeTransfer } from "./native-transfer";

// Jamie's rule (Dec 25, 2026): on transfer, pass ONLY task-specific context to the receiving bot,
// never the previous bot's unrelated conversation topics. Popp Bot's transfer sends no text to the receiving bot.

export interface PortResult {
  ok: boolean;
  reason?: string;
}

export type HangupMethod = "invoke" | "legacy";

export interface UiaPort {
  snapshot(): Promise<GrokUiState>;
  /** "legacy" asks the host for the LegacyIAccessible DoDefaultAction fallback (hang-up retry). Default is InvokePattern. */
  clickHangup(method?: HangupMethod): Promise<PortResult>;
  openDeepLink(url: string): Promise<PortResult>;
  clickSidebarBot(name: string): Promise<PortResult>;
  clickEndAndChat(): Promise<PortResult>;
  clickStartVoiceChat(): Promise<PortResult>;
  clickMuteToggle(): Promise<PortResult>;
  boostVolume(): Promise<{ ok: boolean; before: number; after: number; found?: boolean }>;
  sleep(ms: number): Promise<void>;
  now(): number;
  log?(line: string): void;
}

export interface TransferTarget {
  botId: string;
  name: string;
  /** Deep link from bots/wake-map.json. */
  chatUrl?: string | null;
}

export type TransferStage =
  | "queued"
  | "ending-old-call"
  | "opening-target"
  | "resolving-modal"
  | "starting"
  | "verifying";

export type TransferFailReason =
  | "end-failed"
  | "open-failed"
  | "modal-stuck"
  | "start-not-available"
  | "no-hangup"
  | "cancelled"
  | "superseded"
  | "error";

export type TransferOutcome =
  | { ok: true; botId: string; noop?: boolean; state?: GrokUiState; latencyMs?: number }
  | { ok: false; botId: string; reason: TransferFailReason; stage: TransferStage; detail?: string };

export interface TransferJobView {
  id: number;
  botId: string;
  name: string;
  stage: TransferStage;
  startedAt: number;
}

/**
 * Whether the user explicitly asked for this transfer, and when.
 * Only an explicit, recent request may confirm the "End and chat" modal.
 */
export interface ExplicitTransferOptions {
  /** Default true when omitted (backward compatible). Pass false for wake / non-explicit calls. */
  explicitUserTransfer?: boolean;
  /** Epoch ms (port.now() clock) when the user requested this transfer. Default: transfer start when explicitUserTransfer !== false. */
  explicitTransferAt?: number;
}

/**
 * Optional timing metadata for startCall.
 * kind: which latency line to log ("wake" or "transfer"). Default "transfer".
 * startedAt: epoch ms (same clock as port.now()) when the wake phrase / transfer commit began.
 * Default: port.now() at startCall entry.
 */
export interface StartCallMeta extends ExplicitTransferOptions {
  kind?: "wake" | "transfer";
  startedAt?: number;
  /** Wake only: the caller's last poll (<=1 s old) showed no Hang up, so the first UI read is skipped. */
  idleHint?: boolean;
  /** Explicit transfer only: wait a grace period for the native transfer to land before driving the UI. */
  waitForNative?: boolean;
  /** Optional observer of the live bot id, used by the native-transfer grace wait. */
  observedLiveBot?: () => string | null;
  /** Retry after a failed fallback: skip a second grace wait but keep native-found protection. */
  nativeFallbackOnly?: boolean;
}

export interface TransferRunnerOptions {
  pollMs?: number;
  endTimeoutMs?: number;
  modalTimeoutMs?: number;
  startTimeoutMs?: number;
  verifyTimeoutMs?: number;
  /** fix37: max snapshot-timeout retries inside the verify stage. Default 4. */
  verifySnapshotRetries?: number;
  /** fix37: sleep (ms) before verify snapshot retry N (1-based) is [N - 1]; past the end the last entry is reused. Default [500, 1000, 1500]. */
  verifySnapshotBackoffMs?: readonly number[];
}

export interface MuteOutcome {
  ok: boolean;
  toggled: boolean;
  mute: GrokMuteState;
  reason?: string;
  /** True when a read-back confirmed the wanted state. Fast path: ok with verified false means the invoke worked but no read confirmed it yet. */
  verified?: boolean;
}

export interface SetMuteOptions {
  /** Skip the pre-read snapshot and send the toggle first (the host re-reads before an explicit-target toggle). */
  fast?: boolean;
  /** Called right after the toggle invoke returns ok, before verification reads begin. */
  onInvoked?: () => void;
}

export interface TransferRunner {
  startCall(target: TransferTarget, currentBotId: string | null, meta?: StartCallMeta): Promise<TransferOutcome>;
  hangup(): Promise<{ ok: boolean; reason?: string }>;
  setMute(wanted: "on" | "off", opts?: SetMuteOptions): Promise<MuteOutcome>;
  getJob(): TransferJobView | null;
  cancel(): void;
}

/** An explicit user transfer may confirm "End and chat" only this long after the request. */
export const END_CHAT_CONFIRM_WINDOW_MS = 15_000;

/**
 * May the runner click "End and chat" right now?
 * False for non-explicit (wake) calls, and false unless the explicit request is no older than
 * END_CHAT_CONFIRM_WINDOW_MS (and not in the future).
 */
export function canConfirmEndChat(
  nowMs: number,
  explicitTransferAt: number | null | undefined,
  explicitUserTransfer?: boolean,
): boolean {
  if (explicitUserTransfer === false) return false;
  if (explicitTransferAt == null) return false;
  const age = nowMs - explicitTransferAt;
  return Number.isFinite(age) && age >= 0 && age <= END_CHAT_CONFIRM_WINDOW_MS;
}

/** Faster detection of !hangup, modal, start and hangup transitions. */
const DEFAULT_POLL_MS = 75;
const DEFAULT_END_TIMEOUT_MS = 6000;
/** Long enough for a swallowed first "End and chat" click to be retried (click 2 fires ~500 ms later). */
const DEFAULT_MODAL_TIMEOUT_MS = 9000;
const DEFAULT_START_TIMEOUT_MS = 6000;
const DEFAULT_VERIFY_TIMEOUT_MS = 22_000;
const MUTE_VERIFY_MS = 3000;
/** Max End and chat clicks while the modal stays open (resolving-modal step, also used by the pre-check modal). */
const MODAL_MAX_CLICKS = 3;
/** Minimum gap between End and chat clicks (never below one poll). */
const MODAL_RETRY_GAP_MS = 500;
/** Max End and chat clicks from the start and verify stages combined (per transfer). */
const END_CHAT_EXTRA_MAX_CLICKS = 2;

/** fix37: verify-stage snapshot timeouts are retried this many times (per transfer) before the transfer fails. */
const DEFAULT_VERIFY_SNAPSHOT_RETRIES = 4;
/** fix37: back-off before verify snapshot retry N is [N - 1]; past the end the last entry is reused. */
const DEFAULT_VERIFY_SNAPSHOT_BACKOFF_MS: readonly number[] = [500, 1000, 1500];

/** Verified hang-up: at most this many Hang up clicks in total (attempt 2 uses the LegacyIAccessible fallback). */
const HANGUP_MAX_ATTEMPTS = 3;
/** No new hang-up retry once this long has passed since the first attempt left the call live. */
const HANGUP_RETRY_BUDGET_MS = 10_000;
/** Retry attempts wait at most this long for Hang up and Return to call to disappear (attempt 1 uses endTimeoutMs). */
const HANGUP_RETRY_VERIFY_MS = 3000;

type StopReason = "cancelled" | "superseded";

class Stop extends Error {
  constructor(readonly reason: StopReason) {
    super(reason);
  }
}

/** Thrown by fallback protection when the native transfer landed on the target before a UI action. */
class NativeFound extends Error {
  constructor(readonly state: GrokUiState) {
    super("native-found");
  }
}

class Fail extends Error {
  constructor(
    readonly reason: TransferFailReason,
    readonly detail?: string,
  ) {
    super(reason);
  }
}

/**
 * A snapshot read that timed out (StepTimeoutError from transfer-guard, or any error that says "timed out").
 * Matched by name/message so this file does not import transfer-guard (which imports types from here).
 */
function isSnapshotTimeout(e: unknown): boolean {
  if (e instanceof Error) return e.name === "StepTimeoutError" || /timed out/i.test(e.message);
  return /timed out/i.test(String(e));
}

/** On means muted: Grok Bot's Mute button is TogglePattern only. */
function readMute(state: GrokUiState): ToggleRead {
  const raw = String(state.mute).toLowerCase();
  if (raw === "on" || raw === "muted") return "on";
  if (raw === "off" || raw === "unmuted") return "off";
  return "unknown";
}

/**
 * A snapshot taken before the UIA tree is ready is unknown, not a call.
 * Whatever signals it carries (hangup, start, modal, return, mute) are never trusted,
 * so an unknown poll can never be treated as live or as a verified Start.
 */
function trusted(snap: GrokUiState): GrokUiState {
  if (snap.treeReady) return snap;
  return {
    ...snap,
    hangup: false,
    start: false,
    returnToCall: false,
    endChatModal: false,
    mute: "unknown",
  };
}

/**
 * One queue, one writer. Every UI-touching call runs on the same promise chain.
 * A newer startCall (or hangup, or cancel) bumps the generation. The older job
 * sees the bump at its next checkpoint and stops without clicking again.
 */
export function createTransferRunner(port: UiaPort, opts: TransferRunnerOptions = {}): TransferRunner {
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  const endTimeoutMs = opts.endTimeoutMs ?? DEFAULT_END_TIMEOUT_MS;
  const modalTimeoutMs = opts.modalTimeoutMs ?? DEFAULT_MODAL_TIMEOUT_MS;
  const startTimeoutMs = opts.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
  const verifyTimeoutMs = opts.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS;
  const verifySnapshotRetriesRaw = opts.verifySnapshotRetries ?? DEFAULT_VERIFY_SNAPSHOT_RETRIES;
  const verifySnapshotMaxRetries = Number.isFinite(verifySnapshotRetriesRaw)
    ? Math.max(0, Math.floor(verifySnapshotRetriesRaw))
    : DEFAULT_VERIFY_SNAPSHOT_RETRIES;
  const verifySnapshotBackoffMs: readonly number[] =
    opts.verifySnapshotBackoffMs && opts.verifySnapshotBackoffMs.length > 0
      ? opts.verifySnapshotBackoffMs
      : DEFAULT_VERIFY_SNAPSHOT_BACKOFF_MS;

  let generation = 0;
  let stopReason: StopReason = "cancelled";
  let nextJobId = 0;
  let current: TransferJobView | null = null;
  let tail: Promise<unknown> = Promise.resolve();
  /**
   * True once a Hang up click succeeded and no live call has been observed since.
   * A superseding job must then read the UI before clicking Hang up again.
   */
  let hangupAlreadyClicked = false;

  const log = (line: string): void => {
    try {
      port.log?.(line);
    } catch {
      // Logging must never change the outcome.
    }
  };

  /** Every snapshot read goes through here so treeReady: false is never trusted. */
  async function readSnapshot(): Promise<GrokUiState> {
    const snap = trusted(await port.snapshot());
    const g = nativeGuard;
    if (g !== null && g.token === generation && nativeTargetLive(snap, g.botId)) throw new NativeFound(snap);
    return snap;
  }

  /** Set only for opted-in explicit transfers: the job that must yield to a native transfer. */
  let nativeGuard: { token: number; botId: string } | null = null;

  /** Before a transfer UI action: throws NativeFound if the target is already live. No-op when not opted in. */
  async function nativeCheck(token: number): Promise<void> {
    const g = nativeGuard;
    if (g === null || g.token !== token) return;
    const snap = await readSnapshot();
    guard(token);
    if (nativeTargetLive(snap, g.botId)) throw new NativeFound(snap);
  }

  function bump(reason: StopReason): number {
    stopReason = reason;
    generation += 1;
    return generation;
  }

  /** Checkpoint. A null token is never cancelled (used by mute). */
  function guard(token: number | null): void {
    if (token !== null && token !== generation) throw new Stop(stopReason);
  }

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = tail.then(work, work);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Snapshot until ready() is true. Returns null on timeout.
   * Always checks once BEFORE the first sleep, so a condition that is already true costs no wait.
   */
  async function poll(
    token: number | null,
    timeoutMs: number,
    ready: (snap: GrokUiState) => boolean,
  ): Promise<GrokUiState | null> {
    const deadline = port.now() + timeoutMs;
    for (;;) {
      guard(token);
      const readAt = port.now();
      const snap = await readSnapshot();
      guard(token);
      if (ready(snap)) return snap;
      if (port.now() >= deadline) return null;
      // A slow read already used the interval: sleep only what is left of it.
      const rest = pollMs - (port.now() - readAt);
      if (rest > 0) await port.sleep(rest);
    }
  }

  /**
   * End-before-start gate: Hang up and Return to call must be observed gone before anything else is opened.
   * `first` is the result of the caller's first Hang up click. When it leaves the call live (call-still-live, or
   * Hang up is still there after the verify wait) retry: attempt 2 asks the host for the LegacyIAccessible
   * fallback, attempt 3 invokes again. At most HANGUP_MAX_ATTEMPTS clicks in total inside HANGUP_RETRY_BUDGET_MS.
   * Throws Fail("end-failed") when every attempt left the call live.
   */
  async function verifyHangupGone(token: number, first: PortResult): Promise<void> {
    const gone = (snap: GrokUiState): boolean => !snap.hangup && !snap.returnToCall;
    let budgetEnd = 0;
    let hit = first;
    for (let attempt = 1; ; attempt += 1) {
      let reason = hit.reason ?? "unknown";
      if (hit.ok) {
        const verifyMs = attempt === 1 ? endTimeoutMs : Math.min(endTimeoutMs, HANGUP_RETRY_VERIFY_MS);
        if (await poll(token, verifyMs, gone)) return;
        reason = "hang up still present";
      } else if (hit.reason === "hang-up-absent") {
        // The button vanished between attempts: the call may have ended on its own.
        const snap = await readSnapshot();
        guard(token);
        if (gone(snap)) return;
      }
      if (attempt >= HANGUP_MAX_ATTEMPTS) throw new Fail("end-failed", reason);
      if (attempt === 1) budgetEnd = port.now() + HANGUP_RETRY_BUDGET_MS;
      else if (port.now() >= budgetEnd) throw new Fail("end-failed", reason);
      await nativeCheck(token);
      log(`hangup retry ${attempt + 1}/${HANGUP_MAX_ATTEMPTS} ${reason}`);
      hit = attempt === 1 ? await port.clickHangup("legacy") : await port.clickHangup();
      guard(token);
      if (hit.ok) hangupAlreadyClicked = true;
    }
  }

  /**
   * ERROR BRANCH ONLY. Called when clickHangup failed with "call-still-live".
   * Takes one fresh snapshot to see whether the live chat is already the target bot.
   */
  async function liveAlreadyOnTarget(
    token: number,
    target: TransferTarget,
    reason: string | undefined,
  ): Promise<boolean> {
    if (reason !== "call-still-live") return false;
    let snap: GrokUiState;
    try {
      snap = await readSnapshot();
    } catch (e) {
      if (e instanceof NativeFound) throw e;
      return false;
    }
    guard(token);
    const matches = liveChatMatchesTarget(
      snap.titles ?? [],
      target.botId,
      (labels) => liveBotFromLabels(labels, snap.labels ?? []),
    );
    return endFailedIsAlreadyOnTarget(reason, matches);
  }

  async function runTransfer(
    token: number,
    job: TransferJobView,
    target: TransferTarget,
    currentBotId: string | null,
    kind: "wake" | "transfer",
    startedAt: number,
    idleHint: boolean,
    explicitOpts: ExplicitTransferOptions = {},
  ): Promise<TransferOutcome> {
    guard(token);
    job.stage = "ending-old-call";
    const t0 = port.now();
    const marks: string[] = [];
    const mark = (name: string): void => {
      marks.push(`${name}=${Math.round(port.now() - t0)}`);
    };

    // Explicit-transfer gate for "End and chat". Default (omitted) is an explicit transfer that started now.
    const explicitUserTransfer = explicitOpts.explicitUserTransfer !== false;
    const explicitTransferAt: number | null = explicitUserTransfer
      ? typeof explicitOpts.explicitTransferAt === "number" && Number.isFinite(explicitOpts.explicitTransferAt)
        ? explicitOpts.explicitTransferAt
        : t0
      : null;
    const confirmAllowed = (): boolean =>
      canConfirmEndChat(port.now(), explicitTransferAt, explicitUserTransfer);

    // Bounded End and chat confirmation used by the start and verify stages.
    let extraEndChatClicks = 0;
    let lastExtraEndChatAt = Number.NEGATIVE_INFINITY;
    let noConfirmLogged = false;
    const extraGapMs = Math.max(pollMs, MODAL_RETRY_GAP_MS);
    /** Clicks End and chat only when allowed and within the bounds. Never clicks Cancel. Returns true if it clicked. */
    const tryConfirmEndChat = async (where: string): Promise<boolean> => {
      if (!confirmAllowed()) {
        if (!noConfirmLogged) {
          noConfirmLogged = true;
          log(`end-and-chat modal at ${where}; no explicit confirmation, not clicking`);
        }
        return false;
      }
      if (extraEndChatClicks >= END_CHAT_EXTRA_MAX_CLICKS) return false;
      if (port.now() - lastExtraEndChatAt < extraGapMs) return false;
      extraEndChatClicks += 1;
      lastExtraEndChatAt = port.now();
      log(`end-and-chat confirm at ${where} ${extraEndChatClicks}/${END_CHAT_EXTRA_MAX_CLICKS}`);
      await nativeCheck(token);
      const hit = await port.clickEndAndChat();
      guard(token);
      if (!hit.ok) log(`end-and-chat click not confirmed ${hit.reason ?? "unknown"} at ${where}; modal recheck`);
      return true;
    };

    // fix37: verify-stage snapshot timeout tolerance (per transfer).
    // verifyDeadlineAt is set when the verify stage begins; until then it is -Infinity (no effect).
    let verifySnapshotRetries = 0;
    let verifyDeadlineAt = Number.NEGATIVE_INFINITY;
    /**
     * Verify-stage snapshot read. A timeout is not a transfer failure: the target call may already be live
     * (the host was just slow). On a timeout this logs, backs off (port.sleep) and returns null so the caller
     * re-reads. Throws Fail("no-hangup") once the retries are spent or the verify deadline has passed.
     * Any other error is rethrown unchanged.
     */
    const readVerifySnapshot = async (): Promise<GrokUiState | null> => {
      try {
        return await readSnapshot();
      } catch (e) {
        if (!isSnapshotTimeout(e)) throw e;
        guard(token);
        const detail = e instanceof Error ? e.message : String(e);
        if (verifySnapshotRetries >= verifySnapshotMaxRetries) {
          throw new Fail(
            "no-hangup",
            `verify snapshot timed out ${verifySnapshotRetries + 1}x; Hang up never confirmed (${detail})`,
          );
        }
        if (port.now() >= verifyDeadlineAt) {
          throw new Fail("no-hangup", `verify deadline passed after snapshot timeout; Hang up never confirmed (${detail})`);
        }
        verifySnapshotRetries += 1;
        const rawBackoff =
          verifySnapshotBackoffMs[verifySnapshotRetries - 1] ??
          verifySnapshotBackoffMs[verifySnapshotBackoffMs.length - 1];
        const backoff = Number.isFinite(rawBackoff) && rawBackoff > 0 ? rawBackoff : 0;
        log(`verify snapshot timeout retry ${verifySnapshotRetries}/${verifySnapshotMaxRetries} backoff=${backoff}ms`);
        if (backoff > 0) await port.sleep(backoff);
        guard(token);
        return null;
      }
    };

    /**
     * Like poll(), but a snapshot that shows the End and chat modal is never "ready": it is handled
     * (confirmed when allowed, otherwise left alone) and polling continues.
     * With tolerateTimeouts (verify stage only) a snapshot timeout backs off and keeps polling instead of failing;
     * the poll window is then stretched to the overall verify deadline, because a timed-out read says nothing
     * about whether Start or Hang up is showing.
     */
    const pollHandlingModal = async (
      timeoutMs: number,
      where: string,
      ready: (snap: GrokUiState) => boolean,
      tolerateTimeouts = false,
    ): Promise<GrokUiState | null> => {
      let deadline = port.now() + timeoutMs;
      for (;;) {
        guard(token);
        const readAt = port.now();
        const snap = tolerateTimeouts ? await readVerifySnapshot() : await readSnapshot();
        guard(token);
        if (snap === null) {
          // Timed out and already backed off: read again right away.
          deadline = Math.max(deadline, verifyDeadlineAt);
          continue;
        }
        if (snap.endChatModal) {
          await tryConfirmEndChat(where);
        } else if (ready(snap)) {
          return snap;
        }
        if (port.now() >= deadline) return null;
        const rest = pollMs - (port.now() - readAt);
        if (rest > 0) await port.sleep(rest);
      }
    };

    /**
     * Pre-check modal resolution (an End and chat modal is already open before anything was opened).
     * Same bounded loop as the post-open resolving-modal step: up to MODAL_MAX_CLICKS clicks, at least
     * max(pollMs, MODAL_RETRY_GAP_MS) apart, all inside modalTimeoutMs. Every click is gated by confirmAllowed().
     * Never clicks Cancel, never presses Start. Returns the first snapshot without the modal.
     * Throws Fail("modal-stuck") when the modal does not clear (the caller has set stage "resolving-modal").
     */
    const resolvePreCheckModal = async (initial: GrokUiState): Promise<GrokUiState> => {
      const deadline = port.now() + modalTimeoutMs;
      const gapMs = Math.max(pollMs, MODAL_RETRY_GAP_MS);
      let snap = initial;
      let clicks = 0;
      let lastClickAt = 0;
      for (;;) {
        if (!snap.endChatModal) return snap;
        let clickedThisPass = false;
        if (!confirmAllowed()) {
          throw new Fail("modal-stuck", "end-and-chat confirmation window expired");
        }
        // No new click once the modal window is spent (a legacy click can take up to 4 s).
        const inWindow = port.now() < deadline;
        const due = inWindow && (clicks === 0 || (clicks < MODAL_MAX_CLICKS && port.now() - lastClickAt >= gapMs));
        if (due) {
          clicks += 1;
          lastClickAt = port.now();
          clickedThisPass = true;
          if (clicks > 1) log(`end-and-chat retry ${clicks}/${MODAL_MAX_CLICKS}`);
          await nativeCheck(token);
          const hit = await port.clickEndAndChat();
          guard(token);
          // A swallowed click (ok:false, for example start-not-available) is not a failure by itself:
          // the next snapshot decides, and only the modal deadline fails modal-stuck.
          if (!hit.ok) {
            if (hit.reason === "click-refused") throw new Fail("modal-stuck", hit.reason);
            log(`end-and-chat click not confirmed ${hit.reason ?? "unknown"}; modal recheck`);
          }
        }
        if (port.now() >= deadline) throw new Fail("modal-stuck", "modal did not resolve (pre-check)");
        if (!clickedThisPass) await port.sleep(pollMs);
        guard(token);
        snap = await readSnapshot();
        guard(token);
      }
    };

    // Step 1: end the old call. On failure click nothing else.
    // The old call must be verified gone (!snap.hangup) before anything else is opened or started.
    let endedOld = false;
    let hangupAbsentSeen = false;
    // A live call is already known (currentBotId set) or a call was just ended: click Hang up with no snapshot first.
    if (currentBotId !== null && currentBotId !== target.botId && !hangupAlreadyClicked) {
      // We know a different bot is live: click Hang up immediately, no pre-hangup snapshot.
      // Only when the port reports hang-up-absent do we fall back to reading the UI.
      await nativeCheck(token);
      const hit = await port.clickHangup();
      if (hit.ok) hangupAlreadyClicked = true;
      guard(token);
      if (hit.ok) {
        await verifyHangupGone(token, hit);
        endedOld = true;
      } else if (hit.reason === "hang-up-absent") {
        log("transfer hang-up-absent on immediate click; snapshot fallback");
      } else {
        if (await liveAlreadyOnTarget(token, target, hit.reason)) {
          log(`transfer end-failed but already live on ${target.botId}; treating as success`);
          return { ok: true, botId: target.botId };
        }
        if (hit.reason !== "call-still-live") throw new Fail("end-failed", hit.reason);
        await verifyHangupGone(token, hit);
        endedOld = true;
      }
    }

    // Wake from idle with a fresh idle hint (last poll <=1 s old showed no Hang up): skip the first UI read.
    // The hint is never trusted for a non-explicit (wake) call: a call or modal may be live, so read the UI first.
    // For an explicit transfer with a stale hint, opening the target raises the End and chat modal, which step 3 resolves.
    const skipPre = !endedOld && currentBotId === null && idleHint && explicitUserTransfer;
    if (skipPre) log("transfer skip pre-snapshot (idle hint)");
    else if (!endedOld && currentBotId === null && idleHint) log("transfer idle hint ignored (not an explicit transfer)");
    if (!endedOld && !skipPre) {
      let first = await readSnapshot();
      guard(token);

      // Pre-check: an End and chat modal is already open. Only an explicit, recent request may confirm it.
      // Otherwise stop here: no Start, no End and chat, no Cancel.
      if (first.endChatModal) {
        if (!confirmAllowed()) {
          throw new Fail("modal-stuck", "end-and-chat modal open without explicit confirmation");
        }
        // Same stage and same bounded resolution loop as the post-open modal step.
        job.stage = "resolving-modal";
        first = await resolvePreCheckModal(first);
        // The modal is gone: back to ending the old call (a live Hang up may still need to be clicked).
        job.stage = "ending-old-call";
      }

      if (first.hangup) hangupAlreadyClicked = false;

      if (first.hangup && currentBotId === target.botId) {
        log(`transfer noop already live on ${target.botId}`);
        return { ok: true, noop: true, botId: target.botId };
      }

      if (first.hangup) {
        await nativeCheck(token);
        const hit = await port.clickHangup();
        if (hit.ok) hangupAlreadyClicked = true;
        guard(token);
        if (!hit.ok) {
          if (await liveAlreadyOnTarget(token, target, hit.reason)) {
            log(`transfer end-failed but already live on ${target.botId}; treating as success`);
            return { ok: true, botId: target.botId };
          }
          if (hit.reason !== "call-still-live") throw new Fail("end-failed", hit.reason);
        }
        await verifyHangupGone(token, hit);
      } else {
        // A previous job already clicked Hang up (or no call): do not click again.
        hangupAbsentSeen = true;
      }
    }
    // Hang up is not mounted now (either it never was, or we just watched it go).
    hangupAbsentSeen = true;
    mark("ended");

    // Step 2: open the target. Deep link whenever there is one. Any summon "started" claim is ignored.
    // When the deep link cannot open (for example grokbot:// is not registered), fall back to the
    // sidebar click, as 2.4.3 did through planTransferDrive.
    job.stage = "opening-target";
    const url = target.chatUrl?.trim();
    await nativeCheck(token);
    let opened = url ? await port.openDeepLink(url) : await port.clickSidebarBot(target.name);
    guard(token);
    if (!opened.ok && url) {
      log(`transfer deep link failed ${opened.reason ?? "unknown"}; sidebar fallback`);
      await nativeCheck(token);
      opened = await port.clickSidebarBot(target.name);
      guard(token);
    }
    if (!opened.ok) throw new Fail("open-failed", opened.reason);
    mark("opened");

    // Step 3: End and chat modal, if one shows up.
    // If the first click is silently ignored and the modal is still open, click again ~500 ms later
    // (up to MODAL_MAX_CLICKS), all inside modalTimeoutMs (default 9 s).
    // Clicks only happen while canConfirmEndChat is true; otherwise the modal is left alone (never Cancel).
    job.stage = "resolving-modal";
    const modalDeadline = port.now() + modalTimeoutMs;
    const retryGapMs = Math.max(pollMs, MODAL_RETRY_GAP_MS);
    let modalSeen = false;
    let clicks = 0;
    let lastClickAt = 0;
    let resolvedSnap: GrokUiState | null = null;
    for (;;) {
      guard(token);
      const passAt = port.now();
      const snap = await readSnapshot();
      guard(token);
      // A click already spent real time (and the UI needs a fresh read to show its effect),
      // so the pass that clicked goes straight to the next snapshot instead of sleeping first.
      let clickedThisPass = false;
      if (snap.endChatModal) {
        modalSeen = true;
        // No new click once the modal window is spent (a legacy click can take up to 4 s).
        const inWindow = port.now() < modalDeadline;
        const allowed = confirmAllowed();
        if (!allowed && !noConfirmLogged) {
          noConfirmLogged = true;
          log("end-and-chat modal after open; no explicit confirmation, not clicking");
        }
        const due =
          allowed &&
          inWindow &&
          (clicks === 0 || (clicks < MODAL_MAX_CLICKS && port.now() - lastClickAt >= retryGapMs));
        if (due) {
          clicks += 1;
          lastClickAt = port.now();
          clickedThisPass = true;
          if (clicks > 1) log(`end-and-chat retry ${clicks}/${MODAL_MAX_CLICKS}`);
          await nativeCheck(token);
          const hit = await port.clickEndAndChat();
          guard(token);
          // The legacy start-voice-chat path clicks End and chat, waits up to 4 s for Start, and reports
          // ok:false (start-not-available) when the modal stays open. That is a swallowed click, not a
          // failure: the next snapshot decides, and only the modal deadline fails modal-stuck.
          if (!hit.ok) {
            if (hit.reason === "click-refused") throw new Fail("modal-stuck", hit.reason);
            log(`end-and-chat click not confirmed ${hit.reason ?? "unknown"}; modal recheck`);
          }
        }
      } else {
        clicks = 0;
        const resolved = modalSeen ? !snap.hangup || snap.start : snap.start || snap.hangup;
        if (resolved) {
          if (!snap.hangup) hangupAbsentSeen = true;
          resolvedSnap = snap;
          break;
        }
      }
      if (port.now() >= modalDeadline) {
        if (modalSeen) throw new Fail("modal-stuck", "modal did not resolve");
        break; // No modal ever appeared. Step 4 has its own timeout.
      }
      if (!clickedThisPass) {
        const rest = pollMs - (port.now() - passAt);
        if (rest > 0) await port.sleep(rest);
      }
    }
    mark("modal");

    // Step 4: Start voice chat (or already live after End and chat).
    // A snapshot that still shows the End and chat modal is never ready (its Hang up may be the old call,
    // and Start must not be pressed behind the modal).
    job.stage = "starting";
    let startWaitLogged = false;
    const startReady = (snap: GrokUiState): boolean => {
      if (snap.endChatModal) return false;
      if (!snap.start && !snap.hangup && !startWaitLogged) {
        startWaitLogged = true;
        log("start absent, waiting for Hang up");
      }
      return snap.start || (snap.hangup && hangupAbsentSeen);
    };
    // The modal loop just read a snapshot that already shows Start or a live call: do not read the UI again.
    const ready: GrokUiState | null =
      resolvedSnap && startReady(resolvedSnap)
        ? resolvedSnap
        : await pollHandlingModal(startTimeoutMs, "start", startReady);
    if (!ready) throw new Fail("start-not-available", "no start button and no live call");
    if (!ready.hangup) {
      await nativeCheck(token);
      const hit = await port.clickStartVoiceChat();
      guard(token);
      if (!hit.ok) throw new Fail("start-not-available", hit.reason);
    } else {
      hangupAlreadyClicked = false;
    }
    mark("started");
    const startSeq = ready.seq;

    // Step 5: verify a real Hang up. Never assume live.
    // The poll reads a snapshot immediately (no sleep before the first check), so the verify
    // starts the moment the Start click returns. A modal that shows up while waiting for Hang up is
    // confirmed only when canConfirmEndChat allows it.
    // fix37: a snapshot timeout here (the host was slow after hangup + summon) never fails the transfer by itself.
    // It backs off, re-reads, and succeeds as soon as a read shows Hang up. Only spent retries or an expired
    // verify deadline without a live read fail it (no-hangup).
    job.stage = "verifying";
    const verifyStartedAt = port.now();
    verifyDeadlineAt = verifyStartedAt + verifyTimeoutMs;
    const startRetryAfterMs = 3000; // Start still visible this long after the click: retry once.
    let lastVerifyLogAt = Number.NEGATIVE_INFINITY;
    const verifyReady = (snap: GrokUiState): boolean => {
      const ok = snap.hangup && (hangupAbsentSeen || snap.seq > startSeq);
      const t = port.now();
      if (!ok && t - lastVerifyLogAt >= 2000) {
        lastVerifyLogAt = t;
        log(`verify waiting start=${snap.start} hangup=${snap.hangup}`);
      }
      return ok;
    };
    // fix32: the Start step already holds a snapshot that shows the new call live (Hang up present, and the old
    // call was seen gone). That read is the verification; do not read the UI again (~1.7-2.0 s).
    let live: GrokUiState | null = ready.hangup && verifyReady(ready) ? ready : null;
    if (live) log("verify reused the live snapshot");
    else
      live = await pollHandlingModal(
        Math.min(startRetryAfterMs, verifyTimeoutMs),
        "verify",
        verifyReady,
        true,
      );
    if (!live && !ready.hangup) {
      // We clicked Start but it did not take. Click it one more time, then keep verifying.
      const stuck = await readVerifySnapshot();
      guard(token);
      if (stuck === null) {
        // The read timed out (already backed off). Nothing to act on; the verify poll below decides.
      } else if (stuck.endChatModal) {
        // Never press Start behind the modal. Confirm it when allowed; the verify poll below decides.
        await tryConfirmEndChat("verify");
      } else if (!stuck.hangup && stuck.start) {
        log("start retry");
        await nativeCheck(token);
        const again = await port.clickStartVoiceChat();
        guard(token);
        if (!again.ok) log(`start retry failed: ${again.reason ?? "unknown"}`);
      }
      live = await pollHandlingModal(
        Math.max(0, verifyTimeoutMs - (port.now() - verifyStartedAt)),
        "verify",
        verifyReady,
        true,
      );
    }
    if (!live) throw new Fail("no-hangup", "Hang up never appeared");
    hangupAlreadyClicked = false;
    mark("live");

    // Latency: from wake/transfer start until Hang up was observed visible on the target call.
    const latencyMs = Math.max(0, Math.round(port.now() - startedAt));
    log(`latency ${kind}->hangup ms=${latencyMs}`);
    log(`transfer timing ${marks.join(" ")}`);

    // Best effort. Never fails the transfer.
    void Promise.resolve()
      .then(() => port.boostVolume())
      .then((res) => log(`boost-volume ok=${res.ok} before=${res.before} after=${res.after}`))
      .catch(() => log("boost-volume failed"));

    log(`transfer verified ${target.botId}`);
    return { ok: true, botId: target.botId, state: live, latencyMs };
  }

  function startCall(target: TransferTarget, currentBotId: string | null, meta?: StartCallMeta): Promise<TransferOutcome> {
    const token = bump("superseded");
    const enteredAt = port.now();
    const kind: "wake" | "transfer" = meta?.kind === "wake" ? "wake" : "transfer";
    const startedAt =
      typeof meta?.startedAt === "number" && Number.isFinite(meta.startedAt) ? meta.startedAt : enteredAt;
    const explicitOpts: ExplicitTransferOptions = {
      explicitUserTransfer: meta?.explicitUserTransfer,
      explicitTransferAt: meta?.explicitTransferAt,
    };
    const job: TransferJobView = {
      id: (nextJobId += 1),
      botId: target.botId,
      name: target.name,
      stage: "queued",
      startedAt: enteredAt,
    };
    current = job;
    const prevTail = tail;
    const nativeOk = kind === "transfer" && meta?.explicitUserTransfer === true;
    const fallbackOnly = nativeOk && meta?.nativeFallbackOnly === true;
    const optedIn = nativeOk && meta?.waitForNative === true;
    const protect = optedIn || fallbackOnly;
    const wait = optedIn && !fallbackOnly;
    const queued = (): Promise<TransferOutcome> => enqueue(async (): Promise<TransferOutcome> => {
      try {
        nativeGuard = protect ? { token, botId: target.botId } : null;
        return await runTransfer(
          token,
          job,
          target,
          currentBotId,
          kind,
          startedAt,
          meta?.idleHint === true,
          explicitOpts,
        );
      } catch (err) {
        const base = { ok: false as const, botId: target.botId, stage: job.stage };
        if (err instanceof NativeFound) {
          hangupAlreadyClicked = false;
          log(`transfer native followed ${target.botId} ms=${port.now() - enteredAt}`);
          return { ok: true, botId: target.botId, state: err.state };
        }
        if (err instanceof Stop) {
          log(`transfer ${err.reason} at ${job.stage}`);
          return { ...base, reason: err.reason };
        }
        if (err instanceof Fail) {
          log(`transfer failed ${err.reason} at ${job.stage}${err.detail ? `: ${err.detail}` : ""}`);
          return { ...base, reason: err.reason, detail: err.detail };
        }
        const detail = err instanceof Error ? err.message : String(err);
        log(`transfer error at ${job.stage}: ${detail}`);
        return { ...base, reason: "error", detail };
      } finally {
        if (nativeGuard !== null && nativeGuard.token === token) nativeGuard = null;
        if (current === job) current = null;
      }
    });
    if (!wait) return queued();
    // Opted in: the grace wait runs outside the serial queue so mute and hangup are not blocked.
    return (async (): Promise<TransferOutcome> => {
      let snap: GrokUiState | null;
      try {
        await prevTail.then(
          () => undefined,
          () => undefined,
        );
        guard(token);
        snap = await waitForNativeTransfer({
          targetBotId: target.botId,
          snapshot: readSnapshot,
          sleep: (ms: number) => port.sleep(ms),
          now: () => port.now(),
          log,
          check: () => guard(token),
          ...(meta?.observedLiveBot ? { observedLiveBot: meta.observedLiveBot } : {}),
        });
      } catch (err) {
        if (current === job) current = null;
        const base = { ok: false as const, botId: target.botId, stage: job.stage };
        if (err instanceof Stop) {
          log(`transfer ${err.reason} at ${job.stage}`);
          return { ...base, reason: err.reason };
        }
        const detail = err instanceof Error ? err.message : String(err);
        log(`transfer error at ${job.stage}: ${detail}`);
        return { ...base, reason: "error", detail };
      }
      if (snap) {
        if (current === job) current = null;
        return { ok: true, botId: target.botId, state: snap };
      }
      return queued();
    })();
  }

  function hangup(): Promise<{ ok: boolean; reason?: string }> {
    const token = bump("cancelled"); // A hang-up request stops any transfer in flight.
    current = null;
    return enqueue(async () => {
      try {
        guard(token);
        const snap = await readSnapshot();
        guard(token);
        if (!snap.hangup) {
          return snap.returnToCall ? { ok: false, reason: "call-not-visible" } : { ok: true, reason: "no-active-call" };
        }
        hangupAlreadyClicked = false;
        const hit = await port.clickHangup();
        if (hit.ok) hangupAlreadyClicked = true;
        guard(token);
        if (!hit.ok) return { ok: false, reason: hit.reason ?? "end-failed" };
        const gone = await poll(token, endTimeoutMs, (s) => !s.hangup);
        return gone ? { ok: true } : { ok: false, reason: "end-failed" };
      } catch (err) {
        if (err instanceof Stop) return { ok: false, reason: err.reason };
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
    });
  }

  /**
   * Fast mute for the press path: no pre-read, so the toggle is the first thing sent to the host
   * (it re-reads Mute itself before an explicit-target toggle). Still one writer: it runs on the same queue.
   * An ok invoke returns at once with verified false. Confirmation is the normal poll's job: the mute interlock
   * adopts the fresh read, so a lagging Grok Bot button can never turn an ok invoke into an error.
   */
  async function fastMute(opts: SetMuteOptions): Promise<MuteOutcome> {
    const hit = await port.clickMuteToggle();
    if (!hit.ok) {
      const probe = await readSnapshot().catch(() => null);
      const noCall = probe !== null && probe.treeReady && !probe.hangup;
      return { ok: false, toggled: false, mute: "unknown", reason: noCall ? "no-call" : (hit.reason ?? "mute-click-failed") };
    }
    try {
      opts.onInvoked?.();
    } catch {
      // Never changes the outcome.
    }
    return { ok: true, toggled: true, mute: "unknown", verified: false, reason: "mute-unverified" };
  }

  function setMute(wanted: "on" | "off", opts: SetMuteOptions = {}): Promise<MuteOutcome> {
    return enqueue(async () => {
      if (opts.fast) return fastMute(opts);
      const snap = await readSnapshot();
      if (!snap.hangup) return { ok: false, toggled: false, mute: "unknown" as const, reason: "no-call" };
      const plan = muteTogglePlan(readMute(snap), wanted);
      if (!plan.needsToggle) return { ok: true, toggled: false, mute: snap.mute };

      const hit = await port.clickMuteToggle();
      if (!hit.ok) return { ok: false, toggled: false, mute: snap.mute, reason: hit.reason ?? "mute-click-failed" };

      let last = snap;
      const verified = await poll(null, MUTE_VERIFY_MS, (next) => {
        last = next;
        return readMute(next) === wanted;
      });
      if (verified) return { ok: true, toggled: true, mute: verified.mute };
      return { ok: false, toggled: true, mute: last.mute, reason: "mute-not-verified" };
    });
  }

  function getJob(): TransferJobView | null {
    return current ? { ...current } : null;
  }

  function cancel(): void {
    bump("cancelled");
    current = null;
  }

  return { startCall, hangup, setMute, getJob, cancel };
}
