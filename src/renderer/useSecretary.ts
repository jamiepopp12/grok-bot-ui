import { useEffect, useRef, useState } from "react";
import { int16Bytes } from "../core/pcm";
import { callAudioActive, callAudioFromHost } from "../secretary/audio";
import { poppAddress } from "../bots/handoff";
import { BOTS } from "../bots/map";
import { classifyIntent, intentLog, localIntent } from "../secretary/intent";
import { createBotSpeechMemory, mayHangUp, mentionsHangup } from "../secretary/hangup-guard";
import { muteSessionLevel } from "../core/window-chrome";
import { createMuteLogGate, createVoiceMuteOnce, selfMuteCommand, type MutePress } from "../secretary/mute";
import { createMuteInterlock, muteGateActive, type MuteBadge, type MuteView, type SnapshotToken } from "../secretary/mute-interlock";
import { shortNameCommand } from "../secretary/short-name";
import { createCallHold, type HeldStatus } from "../secretary/call-hold";
import { detectLiveBotFromSpeech } from "../secretary/live-identity";
import { findTransferLead, liveLineRoute, parseExplicitTransferCommand } from "../secretary/target-match";
import { idlePoppWake, segmentIsQuiet, segmentRms, SEGMENT_RMS_MIN } from "../bots/popp-wake";
/** Maps settings onto WakeTune. Only fields WakeTune defines are passed (threshold); wakeSensitivity has no WakeTune field. */
function wakeTuneFrom(settings: { wakeThreshold?: number | null }): { threshold?: number } {
  return typeof settings.wakeThreshold === "number" ? { threshold: settings.wakeThreshold } : {};
}

import {
  deriveCallStatus,
  modalKeepsLive,
  snapshotFromControls,
  type GrokCallStatus,
  type GrokMuteState,
  type GrokUiState,
  type UiaControl,
} from "../secretary/call-signals";
import { deepLinkUrl } from "../secretary/drive";
import { createTransferRunner, type TransferOutcome, type TransferRunner, type UiaPort } from "../secretary/transfer";
import { guardPort } from "../secretary/transfer-guard";
import { shouldWaitForNativeTransfer } from "../secretary/native-transfer";
import { createUtteranceDebouncer, type UtteranceCommit, type UtteranceDebouncer } from "../secretary/utterance";
import { sidebarQueries } from "../secretary/sidebar";
import { initialAvatarBinding, liveBotFromLabels, nextAvatarBinding, type AvatarBinding, type AvatarEvent } from "../secretary/avatar";
import { createLiveBotTracker, transferCurrentBot } from "../secretary/live-bot";
import { clearErrorsOnStatusChange, createNotice, pruneNotices, type DeskNotice } from "../secretary/notices";
import { deriveCallUiSync, deriveDeskView, type DeskView, type TransferJobView as DeskJob } from "../secretary/presence";
import { initialSilenceState, stepSilenceBookkeeping, type SilenceBookkeepingState } from "../secretary/machine";
import type { Settings } from "../core/types";
import { MicLoop } from "./audio/mic";
import { createRecognizerLog, recognizerShouldRun } from "./audio/recognizer-state";
import { getBridge } from "./bridge";
import { WhisperClient } from "./stt/whisperClient";

const INTENT_GUARD_MS = 3000;
const MIC_TAIL_MS = 800;
const POLL_MS = 700;
const TICK_MS = 250;
const MAX_NOTICES = 4;
/** An idle partial wakes only on a near-certain name match. The final threshold (0.82) is unchanged. */
const WAKE_PARTIAL_SCORE = 0.95;
/** A probe partial is one whole phrase. Its utterance is closed after the 1.2 s debounce plus two ticks. */
const PROBE_END_MS = 1700;
/** Wait before the single silent retry of a transient call-start failure. */
const START_RETRY_MS = 400;
/** A UIA read this young (and started after the last UIA action finished) serves one extra caller instead of a new ~1.8 s read. */
const SNAPSHOT_REUSE_MS = 400;
/** Grace before a failed call-start notice is shown (the call may still come up). */
const FAILURE_GRACE_MS = 20_000;
/** How long the avatar stays on a job's target after the job ends or fails. */
const STICKY_HOLD_MS = 45_000;
/** A wake heard while the call looks live is replayed if the call ends within this window. */
const WAKE_GRACE_MS = 15_000;
/** Recent call audio/speech within this window counts as a sign that a call may be live. */
const LIVE_AUDIO_WINDOW_MS = 15_000;
/** The Popp Bot id: while it is the "live bot" (or none is known), a self-intro may still identify the real live bot. */
const POPP_BOT_ID = "popp-bot";
/** A model-recognized transfer only counts when the utterance has a transfer-like word. */
const TRANSFER_WORD = /\b(?:transfer|transferred|switch|through|connect|go to|talk to|transformed)\b/i;
/** "<name> filled me in" is a phrase the bot says, never a wake word. */
const FILL_ME_IN = /\bfilled\s+me\s+in\b/i;
/** A bot's own offer/question ("do you want me to transfer you?"). */
const BOT_QUESTION_OFFER = /\b(?:do you want me to|want me to|would you like me to|should i|shall i)\b/i;

type Bridge = ReturnType<typeof getBridge>;
type PollResult = Awaited<ReturnType<Bridge["secretaryPoll"]>>;

/** Where a mute press came from. */
type MuteSource = "voice" | "click";

/** Derived view of the old machine state. Everything here comes from real UIA status plus the runner job. */
export interface SecretaryViewState {
  phase: "idle" | "waking" | "calling" | "transferring";
  botId: string;
  pose: "idle" | "connecting" | "calling";
  actions: never[];
}

/** True for "<name> filled me in": this phrase must never act as a wake word. */
export function isFillMeInWakeTrap(text: string): boolean {
  return typeof text === "string" && FILL_ME_IN.test(text);
}

/** True when the utterance is a bot's own question/offer, which must never commit a model-path transfer. */
export function isBotQuestionTransferTrap(text: string): boolean {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/\?[\s"'’”)\]]*$/.test(trimmed)) return true;
  return BOT_QUESTION_OFFER.test(trimmed);
}

/**
 * Signs that a call may be live even when the status reads idle: the End and chat modal is open, the UIA tree is ready
 * with neither a Start nor a Hang up button, or call audio/speech was heard within the last 15 s.
 */
export function hasLiveCallSigns(
  snap: Pick<GrokUiState, "endChatModal" | "treeReady" | "start" | "hangup"> | null | undefined,
  lastCallAudioAt: number,
  now: number,
): boolean {
  if (snap) {
    if (snap.endChatModal) return true;
    if (snap.treeReady && !snap.start && !snap.hangup) return true;
  }
  return now - lastCallAudioAt <= LIVE_AUDIO_WINDOW_MS;
}

/**
 * Screen lock. Mid-call (status not idle, or the End and chat modal open) only a verified transfer, a confirmed call end,
 * or a bot observed in Grok Bot's own UI (window title / active row / chat header) may switch the avatar.
 * The one other exception is a self-intro while the live bot is still unknown (null) or Popp Bot.
 * A bot name mentioned in speech never switches the avatar. A wake switches only when no call is live.
 */
export function canSwitchAvatarMidCall(opts: {
  status: string;
  endChatModal: boolean;
  currentBotId: string | null;
  reason: "transfer-verified" | "call-ended" | "self-intro" | "ui-observed" | "speech-mention" | "wake";
}): boolean {
  const midCall = opts.status !== "idle" || opts.endChatModal;
  switch (opts.reason) {
    case "transfer-verified":
    case "call-ended":
    case "ui-observed":
      return true;
    case "self-intro":
      return opts.currentBotId === null || opts.currentBotId === POPP_BOT_ID;
    case "wake":
      return !midCall;
    default:
      return false;
  }
}

/** Sidebar/chat-header labels from the poll (empty when the host does not send any). */
function pollLabelsOf(poll: PollResult): string[] {
  const raw = (poll as { labels?: unknown }).labels;
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
}

const MESSAGE_LINE =
  /^(?:(?:hey|ok|okay|please|now|then|and|can you|could you|would you|will you)\s+)*(?:message|tell|ask|text|email|dm|notify|ping|remind|send a message|say)\b/;

function isMessageLine(text: string): boolean {
  return MESSAGE_LINE.test(text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim());
}

function cleanName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Build the UI state from real host data only. No label guessing, no assumed live.
 * Uses the explicit 2.5.0 fields when the host sends them and falls back to
 * hangupName / startName / candidates / endChat for older hosts.
 * `!hangup` always yields status "idle" (via deriveCallStatus).
 */
export function pollToGrokUiState(poll: PollResult, seq: number): GrokUiState {
  const stateSeq = typeof poll.seq === "number" && Number.isFinite(poll.seq) ? poll.seq : seq;

  // The host has no UIA tree yet: nothing is trustworthy, so report idle.
  if (poll.treeReady === false) {
    return {
      hangup: false,
      mute: "unknown",
      start: false,
      returnToCall: false,
      endChatModal: false,
      treeReady: false,
      seq: stateSeq,
      hangupName: null,
      startName: null,
      muteName: null,
      modalNames: [],
    };
  }

  // Legacy path: rebuild controls from the older name fields.
  const controls: UiaControl[] = [];
  if (poll.hangupName) controls.push({ controlType: "Button", name: poll.hangupName });
  if (poll.startName) controls.push({ controlType: "Button", name: poll.startName });
  const names = poll.candidates ?? [];
  for (const name of names) controls.push({ controlType: "Button", name });
  const derived = snapshotFromControls(controls, stateSeq);

  const seen = names.map((name) => name.trim().toLowerCase());
  const legacyModal = poll.endChat === true || (seen.includes("end and chat") && seen.includes("cancel"));

  const modalNames = Array.isArray(poll.modalNames) ? poll.modalNames : [];

  const hangup = typeof poll.hangup === "boolean" ? poll.hangup : derived.hangup;

  let mute: GrokMuteState = derived.mute;
  if (poll.mute === "on" || poll.mute === "off" || poll.mute === "unknown") {
    mute = poll.mute;
  } else if (typeof poll.muted === "boolean") {
    mute = poll.muted ? "on" : "off";
  }
  if (!hangup) mute = "unknown";

  const hangupName = hangup ? (cleanName(poll.hangupName) ?? derived.hangupName ?? null) : null;
  const startName = cleanName(poll.startName) ?? derived.startName ?? null;
  const muteName = hangup ? (cleanName(poll.muteName) ?? derived.muteName ?? null) : null;

  const returnToCall =
    typeof poll.returnToCall === "boolean"
      ? poll.returnToCall
      : cleanName(poll.returnName) !== null || derived.returnToCall;

  const endChatModal =
    typeof poll.endChatModal === "boolean" ? poll.endChatModal : modalNames.length > 0 || legacyModal;

  return {
    hangup,
    mute,
    start: startName !== null,
    returnToCall,
    endChatModal,
    treeReady: typeof poll.treeReady === "boolean" ? poll.treeReady : derived.treeReady,
    seq: stateSeq,
    hangupName,
    startName,
    muteName,
    modalNames,
    titles: poll.titles ?? [],
    labels: poll.candidates ?? [],
  };
}

export function useSecretary(settings: Settings): {
  state: SecretaryViewState;
  levelRef: { current: number };
  micReady: boolean;
  note: string | null;
  heard: number;
  callTalking: boolean;
  micLive: boolean;
  heardLine: string;
  callState: "live" | "connecting" | "idle" | "unknown";
  resting: boolean;
  command: { id: number; text: string } | null;
  muted: boolean;
  pressMute: (press: MutePress, source?: MuteSource) => void;
  callLevelRef: { current: number };
  status: GrokCallStatus;
  desk: DeskView;
  /** fix38: the hang-up button and the Live label, both derived from the same shown status. */
  callUi: { showEndCall: boolean; showLiveLabel: boolean };
  notices: DeskNotice[];
  confirmedBotId: string;
  muteBadge: MuteBadge;
  muteLabel: string | null;
  endCall: () => void;
  endingCall: boolean;
  callMaybeLive: boolean;
  callMaybeLiveNow: () => boolean;
  lastMicFinalAtRef: { current: number };
} {
  const bridge = getBridge();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [status, setStatus] = useState<GrokCallStatus>("idle");
  const [polled, setPolled] = useState(false);
  const [job, setJobState] = useState<DeskJob | null>(null);
  const [binding, setBinding] = useState<AvatarBinding>(() => initialAvatarBinding());
  /** fix37: true once the live bot tracker knows who is on the call (observed, verified, or self-intro). */
  const [liveKnown, setLiveKnown] = useState(false);
  const [notices, setNotices] = useState<DeskNotice[]>([]);
  const [micReady, setMicReady] = useState(true);
  const [heard, setHeard] = useState(0);
  const [callTalking, setCallTalking] = useState(false);
  const [micLive, setMicLive] = useState(false);
  const [heardLine, setHeardLine] = useState("");
  const [resting, setResting] = useState(false);
  const [command, setCommand] = useState<{ id: number; text: string } | null>(null);
  const interlockRef = useRef(createMuteInterlock());
  const [muteView, setMuteView] = useState<MuteView>(() => interlockRef.current.view());
  /** Popp Bot's own (no-call) mute. During a call, the call's mute is the one state. */
  const localMuted = muteView.mode === "idle" && muteView.muted;

  const levelRef = useRef(0);
  const callLevelRef = useRef(0);
  const statusRef = useRef<GrokCallStatus>("idle");
  const localMutedRef = useRef(false);
  const optMutedRef = useRef(false);
  const polledRef = useRef(false);
  const jobRef = useRef<DeskJob | null>(null);
  const jobSeqRef = useRef(0);
  const pendingRef = useRef(0);
  const avatarRef = useRef<AvatarBinding>(binding);
  const noticesRef = useRef<DeskNotice[]>([]);
  const seqRef = useRef(0);
  const callAudioRef = useRef(false);
  /** Last time call audio (or bot speech heard through the echo gate) was seen. Never set by Jamie's own speech. */
  const lastCallAudioAtRef = useRef<number>(Number.NEGATIVE_INFINITY);
  /** fix39: last time a mic segment final was transcribed. Activity signal for the doze clock (heardLine is probe-only). */
  const lastMicFinalAtRef = useRef(0);
  const speakingRef = useRef(false);
  const micUntilRef = useRef(0);
  const connectedAtRef = useRef(0);
  const utteranceSeqRef = useRef(0);
  const utteranceRef = useRef("u0");
  const probeSeqRef = useRef(0);
  const voiceMuteOnceRef = useRef(createVoiceMuteOnce());
  const silenceRef = useRef<SilenceBookkeepingState>(initialSilenceState());
  const pollLogAt = useRef(0);
  const pollLogKey = useRef("");
  const muteReady = useRef(false);
  const muteGateRef = useRef(createMuteLogGate());
  const runnerRef = useRef<TransferRunner | null>(null);
  const prevPhaseRef = useRef<SecretaryViewState["phase"]>("idle");
  const lastJobTargetRef = useRef<string | null>(null);
  const verifiedJobBotRef = useRef<string | null>(null);
  const liveBotRef = useRef(createLiveBotTracker());
  const lastFailedStartRef = useRef<{ botId: string; kind: "wake" | "transfer"; at: number } | null>(null);
  const latestSnapRef = useRef<GrokUiState | null>(null);
  const latestSnapAtRef = useRef(0);
  /** uiBot from the latest ingest (trusted reads only, else null); handed to the transfer runner as observedLiveBot. */
  const observedUiBotRef = useRef<string | null>(null);
  /** Last UIA read (and whether it already served an extra caller), plus when the last UIA action finished. */
  const lastReadRef = useRef<{ snap: GrokUiState; startedAt: number; doneAt: number; reused: boolean } | null>(null);
  const actionDoneAtRef = useRef(0);
  const muteTargetRef = useRef<"on" | "off" | null>(null);
  const stickyBotRef = useRef<{ botId: string; until: number } | null>(null);
  const jobEndedAtRef = useRef(0);
  const heldNoticeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const diagLogAt = useRef(0);
  const titleBotRef = useRef<string | null>(null);
  const callHoldRef = useRef(createCallHold());
  const heldLoggedRef = useRef(false);
  const displayedLiveBotRef = useRef<string | null>(null);
  const avatarBeforeJobRef = useRef<string | null>(null);
  const lastHeardRef = useRef<{ text: string; at: number } | null>(null);
  const wakeBufferRef = useRef<{ at: number } | null>(null);
  const botSpeechRef = useRef(createBotSpeechMemory());
  /** Latest utterance texts, for logging on transfer commit lines. */
  const utteranceTextRef = useRef<Map<string, string>>(new Map());
  /** Utterance ids the debouncer committed to a transfer (an unresolved final is not one). */
  const committedRef = useRef<Set<string>>(new Set());

  /** Live-call signs from the latest UIA read and recent call audio (see hasLiveCallSigns). */
  const liveSigns = (now: number): boolean => hasLiveCallSigns(latestSnapRef.current, lastCallAudioAtRef.current, now);

  const setJob = (next: DeskJob | null) => {
    jobRef.current = next;
    setJobState(next);
    if (next && (next.kind === "transfer" || next.kind === "wake")) {
      // fix33: a new call/transfer attempt supersedes an earlier failure: no failure toast may linger or appear late.
      cancelHeldNotice();
      const kept = noticesRef.current.filter((notice) => notice.tone !== "error");
      if (kept.length !== noticesRef.current.length) commitNotices(kept);
    }
  };

  /** Cancels a pending deferred failure notice. */
  const cancelHeldNotice = () => {
    if (heldNoticeRef.current) {
      clearTimeout(heldNoticeRef.current);
      heldNoticeRef.current = null;
    }
  };

  /** True while the avatar should stay on the last job's target during idle. */
  const stickyHoldActive = (): boolean => {
    const sticky = stickyBotRef.current;
    if (!sticky) return false;
    if (jobRef.current || heldNoticeRef.current) return true;
    if (sticky.until === Number.POSITIVE_INFINITY) {
      // Job finished ok: hold only until STICKY_HOLD_MS after it ended.
      sticky.until = (jobEndedAtRef.current || Date.now()) + STICKY_HOLD_MS;
    }
    return Date.now() < sticky.until;
  };

  /** Pushes the interlock view to render state and the local-mute ref (no-call mute only). */
  const publishMute = (): MuteView => {
    const v = interlockRef.current.view();
    setMuteView((was) => (was.badge === v.badge && was.muted === v.muted && was.mode === v.mode ? was : v));
    // The local speech gate and mic level follow the effective (optimistic) state at once, not the verified status.
    if (v.muted !== optMutedRef.current) {
      optMutedRef.current = v.muted;
      if (v.muted) {
        speakingRef.current = false;
        setMicLive(false);
        levelRef.current = 0;
      }
    }
    const local = v.mode === "idle" && v.muted;
    if (local !== localMutedRef.current) {
      localMutedRef.current = local;
      if (local) {
        speakingRef.current = false;
        setMicLive(false);
        levelRef.current = 0;
      }
    }
    return v;
  };

  /** publishMute, then moves live/muted status to the call's real mute (never while an action is pending). */
  const syncMute = () => {
    const v = publishMute();
    const cur = statusRef.current;
    if (v.mode !== "call" || v.pending || (cur !== "live" && cur !== "muted")) return;
    const want: GrokCallStatus = v.muted ? "muted" : "live";
    if (want === cur) return;
    statusRef.current = want;
    setStatus(want);
    bridge.deskLog(`call ${cur}->${want} (mute state)`);
    if (want === "muted") {
      speakingRef.current = false;
      setMicLive(false);
      levelRef.current = 0;
      callLevelRef.current = 0;
    } else if (!localMutedRef.current) muteGateRef.current.reset();
  };

  /** True when speech must not wake or transfer (Grok call muted, or local mute on). */
  const speechGated = () => muteGateActive(interlockRef.current.view(), statusRef.current);

  const commitNotices = (next: DeskNotice[]) => {
    noticesRef.current = next;
    setNotices(next);
  };

  const addNotice = (text: string, tone: "error" | "info" = "error") => {
    const notice = createNotice(text, tone, Date.now());
    const current = noticesRef.current.filter((item) => item.expiresAt > notice.createdAt);
    const last = current[current.length - 1];
    if (last && last.text === text) {
      // Same text as the latest notice: refresh it (new id/timestamp) instead of stacking a duplicate.
      commitNotices([...current.slice(0, -1), notice]);
      return;
    }
    commitNotices([...current, notice].slice(-MAX_NOTICES));
  };

  const setAvatar = (event: AvatarEvent) => {
    const next = nextAvatarBinding(avatarRef.current, event);
    if (next === avatarRef.current) return;
    if (next.confirmedBotId !== avatarRef.current.confirmedBotId) bridge.deskLog(`avatar ${next.confirmedBotId} ${event.type}`);
    avatarRef.current = next;
    setBinding(next);
  };

  /** fix37: mirrors "does the live bot tracker know who is on the call" into render state (so the badge can go neutral / named). */
  const syncLiveKnown = () => {
    const known = liveBotRef.current.get() !== null;
    setLiveKnown((was) => (was === known ? was : known));
  };

  /**
   * Back to Popp Bot only when idle and nothing is in flight. A transfer's brief idle must not flicker the avatar.
   * Never while the End and chat modal is open (the call is still there).
   */
  const syncIdleAvatar = () => {
    const idle = statusRef.current === "idle";
    // Sticky hold: keep the job's target avatar (and its refs) through a failed or just-finished job.
    if (idle && stickyHoldActive()) return;
    if (idle && stickyBotRef.current) stickyBotRef.current = null;
    if (idle) verifiedJobBotRef.current = null;
    const modalOpen = latestSnapRef.current?.endChatModal === true;
    if (idle && !modalOpen && !jobRef.current && pendingRef.current === 0) {
      lastJobTargetRef.current = null;
      setAvatar({ type: "status-idle" });
    }
  };

  /**
   * Identity from speech: a self-introduction or native transfer announcement names the bot actually on the call.
   * Screen lock: only while the live bot is still unknown (or Popp Bot). Once a real live bot is identified, speech never overwrites it.
   */
  const identifyLiveBot = (text: string): boolean => {
    const modalOpen = latestSnapRef.current?.endChatModal === true;
    if (statusRef.current === "idle" && !modalOpen) return false;
    const kind = jobRef.current?.kind;
    if (kind === "wake" || kind === "transfer") return false;
    // fix32 I1: pass the bot on screen so a bare "<Name>, <Role>" label can identify a different live bot.
    const match = detectLiveBotFromSpeech(text, BOTS, { stageBotId: avatarRef.current.confirmedBotId });
    if (!match) return false;
    // A bare label only names the live bot when the bot said it. Jamie saying a label is a transfer request;
    // recording it as the live bot here would make that transfer look "already live".
    if (match.kind === "label" && !isBotSpeech(text, Date.now())) return false;
    const currentLive = liveBotRef.current.get() ?? displayedLiveBotRef.current;
    if (
      !canSwitchAvatarMidCall({
        status: statusRef.current,
        endChatModal: modalOpen,
        currentBotId: currentLive,
        reason: "self-intro",
      })
    ) {
      if (match.botId !== currentLive) bridge.deskLog(`live bot ${match.botId} from speech ignored (screen lock, live=${currentLive ?? "none"})`);
      return false;
    }
    displayedLiveBotRef.current = match.botId;
    liveBotRef.current.observed(match.botId);
    if (match.botId !== avatarRef.current.confirmedBotId) setAvatar({ type: "live-observed", botId: match.botId });
    syncLiveKnown();
    bridge.deskLog(`live bot ${match.botId} from speech ${match.kind}`);
    return true;
  };

  /** A call just became live (or the modal is open) and the live bot is not identified: replay the last heard line as an intro. */
  const replayHeardForLiveBot = (now: number): boolean => {
    const recent = lastHeardRef.current;
    if (!recent || now - recent.at > 10_000) return false;
    const currentLive = liveBotRef.current.get() ?? displayedLiveBotRef.current;
    if (currentLive && currentLive !== POPP_BOT_ID) return false;
    return identifyLiveBot(recent.text);
  };

  /** Every heard final: remember it (for a call that shows up just after) and try to identify the live bot. */
  const onHeardSpeech = (text: string) => {
    const now = Date.now();
    lastHeardRef.current = { text, at: now };
    // While the call audio is playing the bot's voice, what the mic hears is likely an echo of the bot.
    if (callAudioRef.current) {
      botSpeechRef.current.add(text, now);
      lastCallAudioAtRef.current = now;
    }
    identifyLiveBot(text);
  };

  /** True when this line must be treated as bot speech (echo gate or matches recent bot speech). */
  const isBotSpeech = (text: string, now: number): boolean =>
    callAudioRef.current || botSpeechRef.current.matches(text, now);

  /**
   * Spoken self mute/unmute, with the bot-speech guard: a line that is bot speech never presses mute.
   * Jamie's own "Mute." / "Mute yourself." / "Unmute." (and the mute button) still go through pressMute.
   */
  const spokenSelfMute = (text: string, now: number, via: string): "mute" | "unmute" | null => {
    const press = selfMuteCommand(text);
    if (!press) return null;
    if (isBotSpeech(text, now)) {
      bridge.deskLog(`mute voice ignored bot speech via=${via} press=${press} text=${text.replace(/\s+/g, " ").trim().slice(0, 80)}`);
      return null;
    }
    return press;
  };

  /**
   * Options for the debouncer's onFinal. Bot speech never arms or completes a split lead (fromBot). A line that names a
   * bot behind its own transfer lead keeps the existing commit path, so onCommit still logs "ignored bot speech (debouncer)".
   */
  const finalOpts = (text: string, now: number): { fromBot: true } | undefined => {
    if (!isBotSpeech(text, now)) return undefined;
    const named = parseExplicitTransferCommand(text).kind === "transfer" && Boolean(findTransferLead(text, true));
    return named ? undefined : { fromBot: true };
  };

  /** The single spoken hang-up gate. Only an explicit end command from Jamie ends the call. */
  const spokenHangup = (text: string, now: number, via: string): boolean => {
    const bot = isBotSpeech(text, now);
    if (mayHangUp(text, bot)) return true;
    if (mentionsHangup(text)) bridge.deskLog(`hangup ignored via=${via} botSpeech=${bot} text=${text.slice(0, 80)}`);
    return false;
  };

  /** A wake / transfer job is in flight (a hangup job does not block a wake). */
  const wakeBlocked = (): boolean => {
    const kind = jobRef.current?.kind;
    return kind === "wake" || kind === "transfer";
  };

  /** The call just ended (confirmed idle): start the Popp Bot wake call if a wake was buffered within the grace window. */
  const replayBufferedWake = (now: number) => {
    const buffered = wakeBufferRef.current;
    if (!buffered) return;
    wakeBufferRef.current = null;
    const age = now - buffered.at;
    if (age > WAKE_GRACE_MS) {
      bridge.deskLog(`wake buffer expired age=${age}ms`);
      return;
    }
    if (wakeBlocked()) {
      bridge.deskLog(`wake replay skipped job running age=${age}ms`);
      return;
    }
    bridge.deskLog(`wake replayed age=${age}ms (call ended)`);
    void startJob("wake", "popp-bot", "replay");
  };

  const ingest = (snap: GrokUiState, poll: PollResult, token: SnapshotToken) => {
    const now = Date.now();
    const derivedBase = deriveCallStatus(snap);
    // fix38b: the End chat modal keeps a call live only if the call was already live/muted before the modal appeared.
    // A modal that appears while Popp is idle (e.g. during a transfer, after the old call was hung up) is not a live call.
    const modalHeld = modalKeepsLive(statusRef.current, snap);
    const modalWhileIdle = snap.treeReady && snap.endChatModal && !snap.hangup && statusRef.current === "idle";
    let derived: GrokCallStatus = derivedBase;
    if (modalWhileIdle) {
      derived = "idle";
    } else if (modalHeld && derivedBase === "idle") {
      derived = snap.mute === "on" ? "muted" : "live";
    }
    // A poll that is not a real read (host error, no windows, no UIA tree) must not turn a live call idle.
    // fix38: this hold is bounded (see call-hold.ts), and a Grok-side hang-up (Start back, Hang up gone) ends the call at once.
    const raw = poll as { ok?: unknown; error?: unknown };
    const held = callHoldRef.current.ingest(
      {
        ok: typeof raw.ok === "boolean" ? raw.ok : undefined,
        windows: poll.windows,
        treeReady: poll.treeReady,
        hangup: snap.hangup,
        start: snap.start,
        // fix38b: a modal that appeared while idle must not look like a live call to call-hold either.
        endChatModal: modalWhileIdle ? false : snap.endChatModal,
        error: typeof raw.error === "string" && raw.error ? raw.error : undefined,
      },
      derived as HeldStatus,
    );
    const mi = interlockRef.current;
    // A held (unreadable) poll never ends a call. A real read follows hangup; a stale mute read is dropped.
    if (held.held) {
      if (held.status !== "idle") mi.setCallLive(true);
    } else {
      const obs = mi.observe(token, { hangup: snap.hangup, mute: snap.mute });
      if (obs.stale) bridge.deskLog(`mute poll ignored (stale) seq=${snap.seq} read=${snap.mute}`);
      if (obs.contradicted) {
        // fix32 I2: an ok invoke is never turned into an error toast; Grok Bot's fresh read is adopted as the truth.
        bridge.deskLog(`mute contradicted by a fresh read seq=${snap.seq} read=${snap.mute} (adopted, no error)`);
      }
    }
    const muteNow = publishMute();
    // Live/muted comes from the interlock (single source of truth). A pending action keeps the last real value.
    let next: GrokCallStatus = held.status;
    if (next !== "idle" && muteNow.mode === "call") {
      next = muteNow.pending ? (statusRef.current === "muted" ? "muted" : "live") : muteNow.muted ? "muted" : "live";
    }
    if (held.held) {
      if (!heldLoggedRef.current) {
        heldLoggedRef.current = true;
        bridge.deskLog("call state held (uia unavailable)");
      }
    } else {
      heldLoggedRef.current = false;
    }
    // Idle seen via runner snapshots (poll is skipped during jobs) must clear the quiet clock.
    if (next === "idle") {
      silenceRef.current = initialSilenceState();
      // No Hang up, no call: the bot that was on it is gone. A new call must be observed or verified again.
      liveBotRef.current.ended();
      displayedLiveBotRef.current = null;
      titleBotRef.current = null;
    }
    const prev = statusRef.current;
    latestSnapRef.current = snap;
    latestSnapAtRef.current = Date.now();
    if (typeof poll.note === "string" && poll.note.startsWith("fresh-confirm")) bridge.deskLog(`${poll.note} seq=${snap.seq}`);

    if (!polledRef.current) {
      polledRef.current = true;
      setPolled(true);
    }

    const audio = callAudioFromHost(poll);
    const peak = next === "muted" ? 0 : Math.max(0, Math.min(1, audio.peak));
    callLevelRef.current = peak;
    callAudioRef.current = next !== "muted" && callAudioActive(peak);
    if (callAudioRef.current) lastCallAudioAtRef.current = now;
    setCallTalking((was) => (was === callAudioRef.current ? was : callAudioRef.current));

    if (next !== prev) {
      statusRef.current = next;
      setStatus(next);
      bridge.deskLog(`call ${prev}->${next} seq=${snap.seq} hangup=${snap.hangup} mute=${snap.mute}`);
      const kept = clearErrorsOnStatusChange(noticesRef.current, prev, next);
      if (kept !== noticesRef.current) commitNotices(kept);
      if (next !== "muted" && !localMutedRef.current) muteGateRef.current.reset();
      if (prev !== "idle" && next === "idle" && !wakeBlocked()) {
        // fix39: a live->idle poll right after a VERIFIED job is the old call going down (or a lagging read).
        // Hold the stage briefly, then finish the fix38 reset only if the status is still idle.
        const settleReset = (): void => {
          // fix38: the live call ended (Grok-side hang-up, or an unreadable hold that ran out). Zero sticky delay:
          // the red button and "Live" go away now and the avatar returns to Popp Bot on this very poll.
          // A wake/transfer job in flight is exempt (the old call going down is part of the transfer).
          liveBotRef.current.ended();
          displayedLiveBotRef.current = null;
          verifiedJobBotRef.current = null;
          titleBotRef.current = null;
          stickyBotRef.current = null;
          jobEndedAtRef.current = 0;
          lastJobTargetRef.current = null;
          cancelHeldNotice();
          setAvatar({ type: "status-idle" });
          syncLiveKnown();
          bridge.deskLog("call ended (grok-side)");
        };
        const endedAt = jobEndedAtRef.current;
        const settleMs = liveBotRef.current.settleRemaining({
          jobEndedAt: endedAt,
          stickyBotId: stickyBotRef.current?.botId ?? null,
          verifiedBotId: verifiedJobBotRef.current,
          now,
        });
        if (settleMs > 0) {
          bridge.deskLog(`call idle ${Math.round(settleMs)}ms after verified ${verifiedJobBotRef.current}; holding stage`);
          setTimeout(() => {
            if (statusRef.current !== "idle" || jobRef.current || jobEndedAtRef.current !== endedAt) return;
            settleReset();
          }, settleMs + 50);
        } else {
          // fix38: the live call ended (Grok-side hang-up, or an unreadable hold that ran out). Zero sticky delay:
          // the red button and "Live" go away now and the avatar returns to Popp Bot on this very poll.
          // A wake/transfer job in flight is exempt (the old call going down is part of the transfer).
          liveBotRef.current.ended();
          displayedLiveBotRef.current = null;
          verifiedJobBotRef.current = null;
          titleBotRef.current = null;
          stickyBotRef.current = null;
          jobEndedAtRef.current = 0;
          lastJobTargetRef.current = null;
          cancelHeldNotice();
          setAvatar({ type: "status-idle" });
          syncLiveKnown();
          bridge.deskLog("call ended (grok-side)");
        }
      }
      if (next === "idle" && !stickyHoldActive()) verifiedJobBotRef.current = null;
      if (next === "idle" && !held.held) replayBufferedWake(now);
      if (next === "live" || next === "muted") {
        // The call came up: drop a held failure notice and any shown start/transfer failure.
        cancelHeldNotice();
        const cleared = noticesRef.current.filter((n) => n.text !== "Couldn't start call" && !/^Transfer to .* failed$/.test(n.text));
        if (cleared.length !== noticesRef.current.length) commitNotices(cleared);
      }
      if (next === "muted") {
        speakingRef.current = false;
        setMicLive(false);
        levelRef.current = 0;
      }
      if (next !== "idle") {
        setResting(false);
        if (prev === "idle") connectedAtRef.current = now;
      }
    }

    // fix37: the bot named by Grok Bot's own UI (window title, then live-marked rows / chat header, then a lone bot in the labels).
    const uiBot: string | null = next !== "idle" ? liveBotFromLabels(poll.titles ?? [], pollLabelsOf(poll)) : null;
    observedUiBotRef.current = (poll as { treeReady?: unknown }).treeReady !== false ? uiBot : null;

    if (prev === "idle" && next !== "idle") {
      const failed = lastFailedStartRef.current;
      if (failed && now - failed.at <= 30_000 && !jobRef.current) {
        lastFailedStartRef.current = null;
        // The UI is the truth when it names a bot; otherwise the bot whose start just failed late is the one that came up.
        const target = uiBot ?? failed.botId;
        if (uiBot) titleBotRef.current = uiBot;
        setAvatar({ type: "job-verified", botId: target });
        displayedLiveBotRef.current = target;
        liveBotRef.current.observed(target);
        bridge.deskLog(`${failed.kind} verified ${target} late${uiBot && uiBot !== failed.botId ? ` (ui observed, start was ${failed.botId})` : ""}`);
        commitNotices(noticesRef.current.filter((n) => n.text !== "Couldn't start call"));
      } else if (!jobRef.current) {
        // fix37 / fix38c: never reuse a stale previous live bot on idle->live. Only the UI names the bot here.
        // A leftover verifiedJobBotRef (kept by the sticky hold during a failed transfer) is NOT restored.
        // fix39: exception: a job that just SUCCEEDED (jobEndedAtRef > 0, sticky bot is the verified bot, within
        // STICKY_HOLD_MS) started this call, so adopt its bot instead of going neutral.
        const stageBot: string | null = uiBot
          ? null
          : liveBotRef.current.recentVerified(
              { jobEndedAt: jobEndedAtRef.current, stickyBotId: stickyBotRef.current?.botId ?? null, verifiedBotId: verifiedJobBotRef.current, now },
              STICKY_HOLD_MS,
            );
        if (uiBot) {
          titleBotRef.current = uiBot;
          displayedLiveBotRef.current = uiBot;
          liveBotRef.current.observed(uiBot);
          if (uiBot !== avatarRef.current.confirmedBotId) setAvatar({ type: "live-observed", botId: uiBot });
          bridge.deskLog(`live bot ${uiBot} from ui (call came up)`);
        } else if (stageBot) {
          // Success-only marker: a failed job never sets jobEndedAtRef, so fix38c still holds.
          liveBotRef.current.verified(stageBot);
          displayedLiveBotRef.current = stageBot;
          if (stageBot !== avatarRef.current.confirmedBotId) setAvatar({ type: "job-verified", botId: stageBot });
          syncLiveKnown();
          bridge.deskLog(`live bot ${stageBot} kept from verified transfer (call came up)`);
        } else {
          // Unknown: clear anything stale and go neutral (plain "Live", Popp Bot avatar) until the UI or a self-intro names the bot.
          liveBotRef.current.ended();
          displayedLiveBotRef.current = null;
          titleBotRef.current = null;
          if (avatarRef.current.confirmedBotId !== POPP_BOT_ID) setAvatar({ type: "live-observed", botId: POPP_BOT_ID });
          // An intro heard just before the call was detected may name the bot (the live bot is unknown now, so speech may identify it).
          const spoken = replayHeardForLiveBot(now);
          if (!spoken) bridge.deskLog("live bot unknown; label stays plain Live");
        }
      }
    } else if (next !== "idle" && !jobRef.current) {
      // fix37: on every poll while live the screen follows the bot found in Grok Bot's UI.
      if (
        uiBot &&
        canSwitchAvatarMidCall({
          status: next,
          endChatModal: snap.endChatModal,
          currentBotId: liveBotRef.current.get(),
          reason: "ui-observed",
        })
      ) {
        const changed = uiBot !== liveBotRef.current.get() || uiBot !== titleBotRef.current;
        titleBotRef.current = uiBot;
        displayedLiveBotRef.current = uiBot;
        liveBotRef.current.observed(uiBot);
        if (uiBot !== avatarRef.current.confirmedBotId) setAvatar({ type: "live-observed", botId: uiBot });
        if (changed) bridge.deskLog(`live bot ${uiBot} from ui`);
      }
    }

    // Call-start diagnostics: neither start nor hang-up visible while a job runs or the sticky hold is active.
    if ((jobRef.current || stickyHoldActive()) && !snap.start && !snap.hangup && now - diagLogAt.current >= 2000) {
      diagLogAt.current = now;
      const extra = poll as { connecting?: unknown; renderPeak?: unknown };
      bridge.deskLog(
        `call diag status=${next} treeReady=${poll.treeReady} start=${snap.startName ?? ""} hangup=${snap.hangupName ?? ""} muteName=${poll.muteName ?? ""} return=${poll.returnToCall} connecting=${extra.connecting} titles=${(poll.titles ?? []).join("|")} candidates=${(poll.candidates ?? []).slice(0, 16).join("|")} peak=${extra.renderPeak}`,
      );
    }

    const busy = jobRef.current !== null || (poll.windows ?? 0) === 0;
    if (busy) {
      const key = `${poll.windows ?? 0}|${next}|${snap.hangup}|${snap.mute}|${snap.start}|${snap.endChatModal}|${poll.note ?? ""}`;
      if (key !== pollLogKey.current || now - pollLogAt.current > 2000) {
        pollLogKey.current = key;
        pollLogAt.current = now;
        const reason = (poll.windows ?? 0) === 0 ? ` reason=${poll.note || "unspecified"}` : "";
        bridge.deskLog(
          `poll windows=${poll.windows ?? 0} status=${next} treeReady=${poll.treeReady} hangup=${snap.hangupName ?? ""} mute=${snap.mute} start=${snap.startName ?? ""} modal=${snap.endChatModal}${reason}`,
        );
      }
    }

    syncLiveKnown();
    syncIdleAvatar();
  };

  /** One read of the real Grok Bot UI. Used by both the poll loop and the transfer runner. */
  const refresh = async (): Promise<GrokUiState> => {
    // Token BEFORE the request is sent: a poll that started before a mute action finished is stale.
    const token = interlockRef.current.snapshotStarted();
    const t0 = Date.now();
    const poll = await bridge.secretaryPoll();
    if (Date.now() - t0 > 1000) bridge.deskLog(`poll ms=${Date.now() - t0}`);
    seqRef.current += 1;
    const snap = pollToGrokUiState(poll, seqRef.current);
    ingest(snap, poll, token);
    lastReadRef.current = { snap, startedAt: t0, doneAt: Date.now(), reused: false };
    return snap;
  };

  const makePort = (): UiaPort => {
    // Every UIA action stamps when it finished, so a read that started before it is never reused after it.
    const touch = (): void => {
      actionDoneAtRef.current = Date.now();
    };
    const drive = async (actions: Array<{ type: string; [key: string]: unknown }>) => {
      const report = await Promise.resolve(bridge.secretaryDrive(actions)).finally(touch);
      bridge.deskLog(`drive ${actions.map((a) => a.type).join(",")} ok=${report.ok}${report.error ? ` error=${report.error}` : ""}`);
      return { ok: report.ok, reason: report.error };
    };
    return {
      snapshot: async () => {
        // A read that is moments old and started after the last UIA action serves ONE more caller (e.g. the guard right after the runner). Never twice.
        const last = lastReadRef.current;
        const age = last ? Date.now() - last.doneAt : Number.POSITIVE_INFINITY;
        if (last && !last.reused && last.startedAt > actionDoneAtRef.current && age <= SNAPSHOT_REUSE_MS) {
          last.reused = true;
          bridge.deskLog(`snapshot reused age=${age}ms seq=${last.snap.seq}`);
          return last.snap;
        }
        return refresh();
      },
      clickHangup: () => drive([{ type: "hang-up" }]),
      openDeepLink: async (url) => {
        // Straight to the bridge: no snapshot or sleep before the deep link.
        const bot = BOTS.find((item) => deepLinkUrl(item) === url);
        const result = await Promise.resolve(bridge.summonBot(url, bot?.name ?? "", true)).finally(touch);
        return { ok: result.ok, reason: result.message };
      },
      clickSidebarBot: async (name) => {
        const bot = BOTS.find((b) => b.name === name || b.id === name);
        const result = await drive([{ type: "select-sidebar", queries: bot ? sidebarQueries(bot) : [name] }]);
        if (result.ok) bridge.deskLog(`sidebar:${name}`);
        return result;
      },
      clickEndAndChat: () => drive([{ type: "click-end-and-chat" }]),
      clickStartVoiceChat: () => drive([{ type: "start-voice-chat" }]),
      clickMuteToggle: async () => {
        try {
          // Explicit target (set muted / set unmuted), never a flip based on a possibly stale status.
          const target = muteTargetRef.current;
          const res = await Promise.resolve(bridge.muteGrok(target ? target === "on" : statusRef.current !== "muted")).finally(touch);
          return { ok: res.ok, reason: (res as { reason?: string }).reason };
        } catch (error) {
          return { ok: false, reason: error instanceof Error ? error.message : "mute-click-failed" };
        }
      },
      boostVolume: async () => {
        const level = muteSessionLevel(false, settingsRef.current.callVolume ?? 1);
        void Promise.resolve(bridge.applyCallVolume(level)).catch(() => {});
        return { ok: true, before: -1, after: level };
      },
      sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
      log: (line) => bridge.deskLog(line),
    };
  };

  if (!runnerRef.current) runnerRef.current = createTransferRunner(guardPort(makePort(), (line) => bridge.deskLog(line)));

  /**
   * Starts a wake call or a transfer. `explicitUser` is true only for a transfer Jamie asked for (spoken or button);
   * wake / self-call starts always pass explicitUserTransfer: false so End and chat is never clicked for them.
   */
  const startJob = async (kind: "wake" | "transfer", botId: string, source = "wake", explicitUser = false) => {
    const runner = runnerRef.current;
    const bot = BOTS.find((item) => item.id === botId);
    if (!runner || !bot) {
      addNotice(`Couldn't find ${botId}`);
      return;
    }
    // A wake-word self-call never starts while a call is (or may be) live. A buffered replay after a confirmed end is exempt.
    if (kind === "wake" && source !== "replay" && (statusRef.current !== "idle" || liveSigns(Date.now()))) {
      bridge.deskLog(`call start blocked ${bot.id} source=${source} status=${statusRef.current} (call may be live)`);
      return;
    }
    const explicit = kind === "transfer" && explicitUser;
    const explicitAt = Date.now();
    // Decided once at job start: an explicit spoken transfer during a live call waits for a native transfer first.
    const waitForNative = shouldWaitForNativeTransfer({
      kind,
      source,
      statusIdle: statusRef.current === "idle",
      heldLive: callHoldRef.current.heldLive(),
      liveSigns: liveSigns(Date.now()),
    });
    const id = (jobSeqRef.current += 1);
    if (kind === "wake") bridge.deskLog(`call start attempt ${bot.id} source=${source}`);
    lastJobTargetRef.current = bot.id;
    lastFailedStartRef.current = null;
    const priorJob = jobRef.current;
    if (!priorJob || (priorJob.kind !== "wake" && priorJob.kind !== "transfer")) avatarBeforeJobRef.current = avatarRef.current.confirmedBotId;
    setJob({ kind, targetBotId: bot.id, targetName: bot.name, step: "queued" });
    if (kind === "wake") setResting(false);
    // Noop / immediate Hang up decisions use the bot actually on the live call (verified or window-observed),
    // never the optimistic job-start avatar or a failed job's target. A live call of unknown bot is never a noop.
    const currentBotId = transferCurrentBot(statusRef.current === "idle", liveBotRef.current.get());
    bridge.deskLog(`transfer decision ${kind} target=${bot.id} current=${currentBotId ?? "none"} avatar=${avatarRef.current.confirmedBotId}`);
    cancelHeldNotice();
    // A mute action still running on the old call must not leak onto the new one.
    if (kind === "transfer" && interlockRef.current.view().pending) {
      interlockRef.current.newCall();
      publishMute();
    }
    setAvatar({ type: "job-verified", botId: bot.id });
    bridge.deskLog(`avatar target ${bot.id} (job start)`);
    stickyBotRef.current = { botId: bot.id, until: Number.POSITIVE_INFINITY };
    jobEndedAtRef.current = 0;
    pendingRef.current += 1;
    const startedAt = Date.now();
    // Per attempt: only a real (tree ready) idle read <=1 s old, taken while the call is idle, lets a wake skip its first read.
    // Never while the End and chat modal is open, a call may be live, or the status is not idle.
    const idleHint = (): boolean => {
      const snap = latestSnapRef.current;
      const now = Date.now();
      if (kind !== "wake" || snap === null || !snap.treeReady || snap.hangup) return false;
      if (snap.endChatModal || statusRef.current !== "idle" || hasLiveCallSigns(snap, lastCallAudioAtRef.current, now)) return false;
      return now - latestSnapAtRef.current <= 1000;
    };
    const attempt = (isRetry = false): Promise<TransferOutcome> =>
      runner
        .startCall({ botId: bot.id, name: bot.name, chatUrl: deepLinkUrl(bot) }, currentBotId, {
          kind,
          startedAt,
          idleHint: idleHint(),
          explicitUserTransfer: explicit,
          ...(explicit ? { explicitTransferAt: explicitAt } : {}),
          ...(waitForNative
            ? {
                waitForNative: true,
                observedLiveBot: () => observedUiBotRef.current,
                ...(isRetry ? { nativeFallbackOnly: true } : {}),
              }
            : {}),
        })
        .catch(
          (error): TransferOutcome => ({
            ok: false,
            botId: bot.id,
            reason: "error",
            stage: "queued",
            detail: error instanceof Error ? error.message : String(error),
          }),
        );
    let outcome: TransferOutcome = await attempt();

    // One silent retry for transient start failures. No toast unless the retry also fails.
    if (
      !outcome.ok &&
      (outcome.reason === "open-failed" || outcome.reason === "start-not-available" || outcome.reason === "no-hangup") &&
      jobSeqRef.current === id
    ) {
      bridge.deskLog(`${kind} retry 1/1 ${bot.id} after ${outcome.reason}`);
      await new Promise<void>((resolve) => setTimeout(resolve, START_RETRY_MS));
      if (jobSeqRef.current === id) outcome = await attempt(true);
    }

    pendingRef.current -= 1;
    // fix37: record the verified live bot before the job clears, so the badge never flashes a neutral "Live" in between.
    if (outcome.ok) {
      liveBotRef.current.verified(outcome.botId);
      syncLiveKnown();
    }
    // fix38: the job (and with it the transferring/waking phase) clears immediately, success or failure.
    if (jobSeqRef.current === id) setJob(null);
    if (kind === "wake") {
      if (outcome.ok) bridge.deskLog(`call start result ${bot.id} ok`);
      else {
        const word = outcome.reason === "no-hangup" || (outcome.reason as string) === "timeout" ? "timeout" : "failed";
        bridge.deskLog(`call start result ${bot.id} ${word} ${outcome.reason}${outcome.detail ? ` ${outcome.detail}` : ""}`);
      }
    }

    if (outcome.ok) {
      verifiedJobBotRef.current = outcome.botId;
      displayedLiveBotRef.current = outcome.botId;
      if (jobSeqRef.current === id) {
        stickyBotRef.current = { botId: outcome.botId, until: Number.POSITIVE_INFINITY };
        jobEndedAtRef.current = Date.now();
      }
      setAvatar({ type: "job-verified", botId: outcome.botId });
      bridge.deskLog(`${kind} verified ${outcome.botId}${outcome.noop ? " noop" : ""}`);
    } else if (outcome.reason === "superseded" || outcome.reason === "cancelled") {
      bridge.deskLog(`${kind} ${outcome.reason} at ${outcome.stage}`);
    } else {
      bridge.deskLog(`transfer error ${outcome.reason} at ${outcome.stage}${outcome.detail ? ` ${outcome.detail}` : ""}`);
      const startFailed = outcome.reason === "start-not-available" || outcome.reason === "no-hangup";
      if (startFailed) lastFailedStartRef.current = { botId: bot.id, kind, at: Date.now() };
      const text = kind === "wake" || startFailed ? "Couldn't start call" : `Transfer to ${bot.name} failed`;
      if (jobSeqRef.current === id && stickyBotRef.current?.botId === bot.id) {
        stickyBotRef.current = { botId: bot.id, until: Date.now() + STICKY_HOLD_MS };
      }
      const oldBot = avatarBeforeJobRef.current;
      const endFailed = (outcome.reason as string) === "end-failed";
      if (jobSeqRef.current === id && (endFailed || (kind === "transfer" && liveBotRef.current.get() === oldBot)) && statusRef.current !== "idle" && oldBot && oldBot !== avatarRef.current.confirmedBotId) {
        // The old call is still live: the avatar goes back to the bot actually on it, not the failed target.
        stickyBotRef.current = null;
        displayedLiveBotRef.current = oldBot;
        setAvatar({ type: "live-observed", botId: oldBot });
        bridge.deskLog(`avatar restored ${oldBot} (${kind} to ${bot.id} failed, old call still live)`);
      }
      if (kind !== "wake" && (outcome.reason === "no-hangup" || outcome.reason === "start-not-available" || outcome.reason === "error")) {
        bridge.deskLog(`${kind} failed ${outcome.reason}; holding failure notice`);
        cancelHeldNotice();
        heldNoticeRef.current = setTimeout(() => {
          heldNoticeRef.current = null;
          if (statusRef.current === "idle" && jobSeqRef.current === id && !jobRef.current) {
            addNotice(text);
            bridge.deskLog("failure notice shown after grace");
          }
          syncIdleAvatar();
        }, FAILURE_GRACE_MS);
      } else {
        addNotice(text);
      }
    }
    syncLiveKnown();
    syncIdleAvatar();
    // fix38: after a failed/timed-out job, resync status strictly from a real Grok Bot read so neither "Live" nor the
    // red Hang-up button can linger from a runner snapshot while Grok Bot is actually idle.
    if (!outcome.ok && jobSeqRef.current === id && !jobRef.current) {
      void refresh().catch((error) => {
        bridge.deskLog(`resync after ${kind} failure error ${error instanceof Error ? error.message : "failed"}`);
      });
    }
  };

  const runHangup = async (why: string) => {
    const runner = runnerRef.current;
    if (!runner || jobRef.current?.kind === "hangup") return;
    const id = (jobSeqRef.current += 1);
    stickyBotRef.current = null;
    bridge.deskLog(`hangup request ${why}`);
    setCommand({ id: Date.now(), text: "hang up" });
    setJob({ kind: "hangup", step: "hanging-up" });
    pendingRef.current += 1;
    const result = await runner.hangup().catch((error) => ({
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    }));
    pendingRef.current -= 1;
    if (jobSeqRef.current === id) setJob(null);
    if (result.ok) {
      liveBotRef.current.ended();
      displayedLiveBotRef.current = null;
      // A confirmed end of the call: its audio no longer counts as a live-call sign.
      lastCallAudioAtRef.current = Number.NEGATIVE_INFINITY;
      setResting(true);
    } else if (result.reason !== "cancelled" && result.reason !== "superseded") {
      bridge.deskLog(`hangup error ${result.reason ?? "failed"}`);
      addNotice("Couldn't hang up");
    }
    syncLiveKnown();
    syncIdleAvatar();
  };

  const endCall = () => {
    bridge.deskLog("end call button");
    void runHangup("button");
  };
  const endCallRef = useRef(endCall);
  endCallRef.current = endCall;

  const runMute = async (wanted: "on" | "off", source: MuteSource = "click") => {
    const runner = runnerRef.current;
    const mi = interlockRef.current;
    if (!runner) return;
    const epoch = mi.actionStarted();
    muteTargetRef.current = wanted;
    pendingRef.current += 1;
    // Fast path: the toggle goes out first (no pre-read); verification reads follow.
    const result = await runner.setMute(wanted, { fast: true, onInvoked: () => mi.actionInvoked(epoch) }).catch((error) => ({
      ok: false,
      toggled: false,
      mute: "unknown" as const,
      verified: false,
      reason: error instanceof Error ? error.message : String(error),
    }));
    pendingRef.current -= 1;
    muteTargetRef.current = null;
    bridge.deskLog(`mute result source=${source} target=${wanted} ok=${result.ok} verified=${result.verified === true} reason=${result.reason ?? "none"}`);
    // Verified read-back becomes the real state; a failed action keeps the last known one.
    const applied = mi.actionFinished(epoch, { ok: result.ok, mute: result.mute });
    if (!applied) {
      bridge.deskLog(`mute result dropped (call changed) source=${source} target=${wanted}`);
    } else if (!result.ok) {
      if (result.reason === "no-call") {
        // The call is gone: fall back to the local (Popp Bot) mute.
        bridge.deskLog(`mute fallback local ${wanted} after no-call source=${source}`);
        mi.setCallLive(false);
        mi.press(wanted === "on" ? "mute" : "unmute", source);
      } else {
        bridge.deskLog(`mute error ${result.reason ?? "failed"}`);
        addNotice("Couldn't change mute", "error");
      }
    }
    syncMute();
  };

  const pressMute = (press: MutePress, source: MuteSource = "click") => {
    const mi = interlockRef.current;
    // Held-live (UIA unavailable) still counts as a live call for mute mode.
    if (callHoldRef.current.heldLive()) mi.setCallLive(true);
    // Explicit target only. The interlock drops repeat taps while a mute is in flight.
    const r = mi.press(press, source);
    if (r.action === "none") {
      bridge.deskLog(`mute action dropped source=${source} press=${press} reason=${r.dropped ?? "none"}`);
      return;
    }
    bridge.deskLog(`mute action source=${source} press=${press} target=${r.target} path=${r.action === "set-grok" ? "grok" : "local"} status=${statusRef.current}`);
    syncMute(); // "Muting…" / "Unmuting…" (or the local mute) shows immediately
    if (r.action === "set-grok" && r.target) void runMute(r.target, source);
  };
  const pressMuteRef = useRef(pressMute);
  pressMuteRef.current = pressMute;

  const requestSelfMute = (utteranceId: string, press: "mute" | "unmute", text: string) => {
    // Once per utterance, however many paths (mic partial/final, probe partial/end) heard it.
    if (!voiceMuteOnceRef.current(utteranceId, press)) return;
    bridge.deskLog(`mute voice heard text=${text.replace(/\s+/g, " ").trim().slice(0, 80)} press=${press}`);
    pressMuteRef.current(press, "voice");
  };

  const gateLog = (now: number) => {
    if (muteGateRef.current.shouldLog(now, true)) bridge.deskLog("mute gate");
  };

  const debouncerRef = useRef<UtteranceDebouncer | null>(null);

  const onCommit = (commit: UtteranceCommit) => {
    const now = Date.now();
    const current = statusRef.current;
    // A commit carries no raw text; verbal mute/unmute is handled before this in the partial/final paths.
    if (speechGated()) {
      gateLog(now);
      return;
    }
    const heardCommit = commit.text || utteranceTextRef.current.get(commit.utteranceId) || "";
    if (heardCommit && isBotSpeech(heardCommit, now)) {
      bridge.deskLog(`transfer ${commit.botId} ignored bot speech (debouncer) text=${heardCommit.slice(0, 80)}`);
      return;
    }
    // Only a commit that is acted on counts as committed: an ignored one must still reach liveCallCommand on the probe path.
    if (committedRef.current.size > 60) committedRef.current.clear();
    committedRef.current.add(commit.utteranceId);
    const inTransfer = jobRef.current?.kind === "transfer";
    // Idle status with live-call signs (modal, no start/hangup, recent call audio) still allows Jamie's explicit transfer.
    if (current === "idle" && !inTransfer && !liveSigns(now)) {
      bridge.deskLog(`transfer ignored no call ${commit.botId}`);
      return;
    }
    // The explicit-command path (or an earlier commit) may already be moving to this bot: never start a second job that supersedes it.
    if (jobRef.current && jobRef.current.kind !== "hangup" && lastJobTargetRef.current === commit.botId) {
      bridge.deskLog(`transfer ${commit.botId} already in progress (debouncer)`);
      return;
    }
    if (!jobRef.current && commit.botId === transferCurrentBot(statusRef.current === "idle", liveBotRef.current.get())) {
      bridge.deskLog(`transfer ${commit.botId} ignored already live (debouncer)`);
      return;
    }
    const heardLog = heardCommit.replace(/\s+/g, " ").trim();
    bridge.deskLog(
      `transfer commit ${commit.botId} utt=${commit.utteranceId} heard=${JSON.stringify(heardLog.slice(0, 140))} observed=${liveBotRef.current.get() ?? "none"}${commit.via ? ` via=${commit.via}` : ""}`,
    );
    setCommand({ id: now, text: `transfer to ${commit.botName}`.slice(0, 42) });
    void startJob("transfer", commit.botId, "debouncer", true);
  };

  const onUnresolved = (message: string, utteranceId?: string) => {
    const heardText = (utteranceId ? utteranceTextRef.current.get(utteranceId) : "") ?? "";
    bridge.deskLog(
      `transfer error not-on-roster target_tail=${heardText.toLowerCase().split(/\s+/).slice(-3).join(" ")} heard=${heardText.replace(/\s+/g, " ").trim().slice(0, 120)} roster=${BOTS.length}`,
    );
    addNotice(message);
  };

  /** Partial speech (mic partial or probe partial). Only the debouncer may start a transfer. */
  const handlePartialText = (utteranceId: string, text: string, quiet = false) => {
    const now = Date.now();
    utteranceTextRef.current.set(utteranceId, text);
    // Self mute/unmute is checked FIRST so a spoken "unmute" always works while muted (never for bot speech).
    const press = spokenSelfMute(text, now, "partial");
    if (press) {
      requestSelfMute(utteranceId, press, text);
      return;
    }
    if (speechGated()) {
      gateLog(now);
      return;
    }
    muteGateRef.current.shouldLog(now, false);
    if (statusRef.current === "idle" && jobRef.current?.kind !== "transfer") {
      // fix39: a wake / hangup job is in flight. Without live-call signs there is nothing to do; with them the transfer check below still runs.
      if (jobRef.current && !liveSigns(now)) return;
      if (!liveSigns(now)) {
        // Idle partial: wake right away only on a near-certain match. Otherwise wait for the final.
        // A quiet partial is background noise: it never wakes. "<name> filled me in" is never a wake.
        const addr = quiet ? null : idlePoppWake(text, wakeTuneFrom(settingsRef.current));
        if (addr && addr.matched && addr.score >= WAKE_PARTIAL_SCORE && !isFillMeInWakeTrap(text)) {
          bridge.deskLog(`wake phrase heard (partial) score=${addr.score.toFixed(2)} text=${text.slice(0, 70)}`);
          void startJob("wake", "popp-bot");
        }
        return;
      }
      // Idle status but the call may be live: no wake; only the debouncer's explicit user transfer check below.
    }
    debouncerRef.current?.onPartial(utteranceId, text, now);
  };

  /** Short-name voice command ("Homer", "hey Bart"). Returns true when the text was consumed. */
  const runShortName = (text: string, source: "final" | "probe"): boolean => {
    // "<name> filled me in" is a phrase the bot says, never a name call.
    if (isFillMeInWakeTrap(text)) return false;
    const r = shortNameCommand(text);
    if (r.kind === "none") return false;
    if (r.kind === "ambiguous") {
      bridge.deskLog(`short name ambiguous ${r.alias} ${r.botIds.join(",")}`);
      return true;
    }
    if (jobRef.current) {
      bridge.deskLog(`short name ${r.botId} ignored job running`);
      return true;
    }
    if (statusRef.current === "idle") {
      if (liveSigns(Date.now())) {
        bridge.deskLog(`short name ${r.botId} ignored call may be live (${source})`);
        return true;
      }
      bridge.deskLog(`short name call ${r.botId} (${source})`);
      void startJob("wake", r.botId, "short-name");
      return true;
    }
    // Screen interlock: a live (or held-live) call ignores bare bot names. Only an explicit transfer command moves it.
    bridge.deskLog(`short name ${r.botId} ignored call live (${source})`);
    return true;
  };

  /** A wake phrase heard while the call still looks live: read the UI now, then start the wake call or buffer it. */
  const handleWakeWhileLive = async (text: string) => {
    const heardAt = Date.now();
    bridge.deskLog(`wake phrase heard while call live; snapshot now text=${text.slice(0, 60)}`);
    try {
      await refresh();
    } catch (error) {
      bridge.deskLog(`wake snapshot error ${error instanceof Error ? error.message : "failed"}`);
    }
    // refresh() runs ingest(): idle here is a real read (a held, unreadable poll keeps the old status).
    if (statusRef.current === "idle" && !callHoldRef.current.heldLive()) {
      if (wakeBlocked()) {
        bridge.deskLog("wake ignored job running");
        return;
      }
      if (liveSigns(Date.now())) {
        bridge.deskLog("wake ignored (call may be live)");
        return;
      }
      bridge.deskLog("wake phrase heard; call already ended");
      void startJob("wake", "popp-bot");
      return;
    }
    wakeBufferRef.current = { at: heardAt };
    bridge.deskLog(`wake buffered (call still live) grace=${WAKE_GRACE_MS}ms`);
  };

  /**
   * Live (or held live) call: explicit loose transfer commands and the Popp Bot wake phrase. True when consumed.
   * Idle status with live-call signs runs only the explicit user transfer check (never for bot speech, never a wake).
   */
  const liveCallCommand = (text: string, now: number): boolean => {
    const idleNow = statusRef.current === "idle" && !callHoldRef.current.heldLive();
    const signsOnly = idleNow && liveSigns(now);
    if (idleNow && !signsOnly) return false;
    // fix34: a transfer phrase anywhere in the line is decided here, before the wake check at the bottom. A handled
    // transfer returns true, so the line is never buffered (or replayed later) as a wake.
    const route = liveLineRoute(text, () => isBotSpeech(text, now));
    const cmd = route.cmd;
    if (cmd.kind === "transfer" && route.via === "mid-sentence") bridge.deskLog(`transfer ${cmd.botId} mid-sentence phrase heard text=${text.slice(0, 80)}`);
    // Idle status + live signs: bot speech never transfers.
    if (signsOnly && (cmd.kind === "transfer" || cmd.kind === "tie") && isBotSpeech(text, now)) {
      bridge.deskLog(`transfer ignored bot speech (idle, call may be live) text=${text.slice(0, 80)}`);
      return true;
    }
    // fix32 F3 + fix34: a bare full label or a mid-sentence phrase heard as bot speech/echo never moves the call, and is no wake.
    if (cmd.kind === "transfer" && route.ignoredBot) {
      bridge.deskLog(`transfer ${cmd.botId} ignored bot speech (${route.via === "mid-sentence" ? "mid-sentence" : "bare label"}) text=${text.slice(0, 80)}`);
      return true;
    }
    if (cmd.kind === "tie") {
      bridge.deskLog(`transfer tie ${cmd.candidates.map((c) => c.botId).join(",")}`);
      addNotice(cmd.question, "info");
      return true;
    }
    if (cmd.kind === "transfer") {
      const liveBot = transferCurrentBot(false, liveBotRef.current.get());
      if (jobRef.current && lastJobTargetRef.current === cmd.botId) {
        bridge.deskLog(`transfer ${cmd.botId} already in progress (explicit)`);
      } else if (cmd.botId === liveBot) {
        bridge.deskLog(`transfer ${cmd.botId} ignored already live (explicit)`);
      } else if (callHoldRef.current.heldLive()) {
        bridge.deskLog(`transfer ${cmd.botId} deferred (uia unavailable); following native transfer`);
      } else {
        bridge.deskLog(`transfer commit ${cmd.botId} (explicit) heard=${JSON.stringify(text.slice(0, 140))}`);
        setCommand({ id: now, text: `transfer to ${cmd.botName}`.slice(0, 42) });
        void startJob("transfer", cmd.botId, "explicit", true);
      }
      return true;
    }
    if (!signsOnly && !wakeBlocked() && !isFillMeInWakeTrap(text) && poppAddress(text, wakeTuneFrom(settingsRef.current)).matched) {
      void handleWakeWhileLive(text);
      return true;
    }
    return false;
  };

  const handleFinalText = async (utteranceId: string, text: string, rms?: number) => {
    const now = Date.now();
    utteranceTextRef.current.set(utteranceId, text);
    onHeardSpeech(text);
    lastMicFinalAtRef.current = now; // fix39: doze-clock activity
    // Self mute/unmute is checked FIRST so a spoken "unmute" always works while muted (never for bot speech).
    const press = spokenSelfMute(text, now, "final");
    if (press) {
      requestSelfMute(utteranceId, press, text);
      return;
    }
    const current = statusRef.current;
    if (speechGated()) {
      gateLog(now);
      return;
    }
    muteGateRef.current.shouldLog(now, false);
    // Live (or held live) call: explicit transfer commands and the wake grace buffer.
    if (liveCallCommand(text, now)) return;
    const finalOptsNow = finalOpts(text, now);
    // Idle status but the call may be live: the debouncer still sees the line (explicit user transfer), nothing may wake.
    const signsIdle = current === "idle" && jobRef.current?.kind !== "transfer" && liveSigns(now);
    // Live call: the debouncer sees the line BEFORE the short-name gate, so a bare name ("Amazon") can finish a pending
    // split lead ("let's transfer to"). With no lead pending it returns "none" and the short-name gate runs as before.
    if (current !== "idle" || signsIdle) {
      const result = debouncerRef.current?.onFinal(utteranceId, text, now, finalOptsNow) ?? "none";
      if (result !== "none") return; // fired or duplicate: this line was a transfer
    }
    // While a transfer job runs while idle, leave the debouncer path.
    if ((current === "idle" ? jobRef.current?.kind !== "transfer" : true) && runShortName(text, "final")) return;

    if (current === "idle") {
      if (signsIdle) {
        bridge.deskLog(`wake ignored (call may be live) text=${text.slice(0, 60)}`);
        return;
      }
      const quiet = rms !== undefined && rms < SEGMENT_RMS_MIN;
      const addr = idlePoppWake(text, wakeTuneFrom(settingsRef.current));
      const fillMe = isFillMeInWakeTrap(text);
      if (!jobRef.current && addr.matched && fillMe) {
        bridge.deskLog(`wake ignored "filled me in" text=${text.slice(0, 70)}`);
      } else if (!jobRef.current && addr.matched && quiet) {
        bridge.deskLog(`wake dropped quiet rms=${(rms ?? 0).toFixed(3)} text=${text.slice(0, 60)}`);
      } else if (!jobRef.current && addr.matched) {
        bridge.deskLog(`wake phrase heard score=${addr.score.toFixed(2)} text=${text.slice(0, 70)}`);
        void startJob("wake", "popp-bot");
      } else if (jobRef.current?.kind === "transfer") {
        debouncerRef.current?.onFinal(utteranceId, text, now, finalOptsNow);
      } else {
        if (addr.score > 0 && !addr.matched) {
          bridge.deskLog(`wake near-miss score=${addr.score.toFixed(2)} text=${text.slice(0, 80)}`);
        }
        bridge.deskLog(intentLog("final", text, { type: "none" }, "matcher"));
      }
      return;
    }

    if (isMessageLine(text)) return;

    const local = localIntent(text);
    // Hang-up comes only from the strict matcher on Jamie's own words (never the model, never bot speech).
    const hangup = spokenHangup(text, now, "final");
    bridge.deskLog(intentLog("final", text, hangup ? { type: "hangup" } : local.type === "hangup" ? { type: "none" } : local, "matcher"));
    if (hangup) {
      void runHangup("spoken");
      return;
    }
    if (utteranceTextRef.current.size > 40) utteranceTextRef.current.clear();
    if (callAudioRef.current || isBotSpeech(text, now) || now - connectedAtRef.current < INTENT_GUARD_MS) return;
    try {
      const intent = await classifyIntent(text, async (messages) => {
        let body = "";
        await bridge.streamChat(
          { messages, model: settingsRef.current.model, reasoningEffort: "low" },
          (token) => {
            body += token;
          },
        );
        return body;
      });
      bridge.deskLog(intentLog("final", text, intent, "model"));
      // The model may transfer a live call when the line has a transfer-like word. It can never hang up. Message commands never reach here.
      const modelIntent = intent as { type: string; botId?: string };
      const callLiveNow = statusRef.current !== "idle" || callHoldRef.current.heldLive();
      if (modelIntent.type === "transfer" && callLiveNow) {
        const target = BOTS.find((bot) => bot.id === modelIntent.botId);
        const liveBot = transferCurrentBot(false, liveBotRef.current.get());
        if (target && jobRef.current && jobRef.current.kind !== "hangup" && lastJobTargetRef.current === target.id) {
          bridge.deskLog(`transfer ${target.id} already in progress (model)`);
        }
        if (target && !jobRef.current && target.id !== liveBot && TRANSFER_WORD.test(text)) {
          if (callHoldRef.current.heldLive()) {
            bridge.deskLog(`transfer ${target.id} deferred (uia unavailable); following native transfer`);
          } else if (isBotQuestionTransferTrap(text) || isBotSpeech(text, Date.now())) {
            // A bot's own question/offer ("do you want me to transfer you to X?") is never a transfer command.
            bridge.deskLog(`transfer ${target.id} ignored bot question/speech (model) heard=${JSON.stringify(text.slice(0, 140))}`);
          } else {
            bridge.deskLog(`transfer commit ${target.id} (model) heard=${JSON.stringify(text.slice(0, 140))}`);
            setCommand({ id: Date.now(), text: `transfer to ${target.name}`.slice(0, 42) });
            void startJob("transfer", target.id, "model", true);
          }
        }
      }
    } catch {
      bridge.deskLog(intentLog("final", text, { type: "none" }, "model"));
    }
  };

  useEffect(() => {
    if (!muteReady.current) {
      muteReady.current = true;
      return;
    }
    const level = muteSessionLevel(status === "muted", settingsRef.current.callVolume ?? 1);
    void Promise.resolve(bridge.applyCallVolume(level)).catch(() => {});
    bridge.deskLog(`mute button ${status === "muted" ? "muted" : "open"} session=${level}`);
  }, [bridge, status]);

  // Proof the recognizer is not stopped by call state or mute: logs only when status or localMuted changes.
  useEffect(() => {
    const running = recognizerShouldRun({ status, localMuted, jobRunning: jobRef.current !== null, sleeping: resting });
    bridge.deskLog(`recognizer running state=${status} localMuted=${localMuted}${running ? "" : " VIOLATION"}`);
    // `resting` is read for the check only; it must not trigger extra log lines.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, status, localMuted]);

  useEffect(() => {
    const whisper = new WhisperClient(() => undefined);
    let stopped = false;
    const loop = new MicLoop();
    const transcribe = async (pcm: Float32Array) => {
      if (settingsRef.current.sttBackend !== "browser") {
        const sidecar = await bridge.transcribeSidecar(bytesToBase64(int16Bytes(pcm)));
        if (sidecar.ok) return sidecar.text;
      }
      return whisper.transcribe(pcm, 16000);
    };

    debouncerRef.current = createUtteranceDebouncer({
      silenceMs: 1200,
      roster: BOTS,
      onCommit,
      onUnresolved,
      onUnknownTarget: (tail) => bridge.deskLog(`transfer target not on roster tail=${tail}`),
      log: (m) => bridge.deskLog(m),
    });

    let partialBusy = false;
    let queuedPartial: Float32Array | null = null;
    const noteSpeech = () => {
      // Speech activity is tracked through speakingRef / micUntilRef / callAudioRef for the silence clock.
    };

    const onPartial = async (pcm: Float32Array) => {
      if (stopped) return;
      noteSpeech();
      if (statusRef.current === "idle" && jobRef.current && jobRef.current.kind !== "transfer") return; // idle partials are transcribed only to catch a >=0.95 wake
      if (partialBusy) {
        queuedPartial = pcm;
        return;
      }
      partialBusy = true;
      const utteranceId = utteranceRef.current;
      const quiet = segmentIsQuiet(pcm);
      let text = "";
      try {
        text = (await transcribe(pcm)).trim();
      } catch {
        partialBusy = false;
        return;
      }
      partialBusy = false;
      const next = queuedPartial;
      queuedPartial = null;
      if (!stopped && text) handlePartialText(utteranceId, text, quiet);
      if (next && !stopped) void onPartial(next);
    };

    const onSegment = async (pcm: Float32Array) => {
      const utteranceId = utteranceRef.current;
      speakingRef.current = false;
      setMicLive(false);
      setHeard((count) => count + 1);
      micUntilRef.current = Date.now() + MIC_TAIL_MS;
      let text = "";
      try {
        text = (await transcribe(pcm)).trim();
      } catch {
        return;
      }
      if (stopped) return;
      if (!text) {
        bridge.deskLog("heard empty");
        return;
      }
      await handleFinalText(utteranceId, text, segmentRms(pcm));
    };

    // Each probe partial is one whole phrase (like one VAD utterance), so it gets its own utterance id.
    // Sharing utteranceRef ("u0" while the probe denies the mic) let the next phrase overwrite a held
    // transfer before the 1.2 s debounce could commit it. After PROBE_END_MS the utterance is closed with a
    // debouncer final, as a mic segment would close it (a commit already made is a duplicate; an unknown name reports a miss).
    const probeTimers = new Set<ReturnType<typeof setTimeout>>();
    const endProbeUtterance = (utteranceId: string, text: string, rms?: number) => {
      onHeardSpeech(text);
      utteranceTextRef.current.set(utteranceId, text);
      if (speechGated() && statusRef.current !== "idle" && !selfMuteCommand(text) && spokenHangup(text, Date.now(), "probe")) {
        // A spoken hang-up from Jamie must still end the call while muted.
        bridge.deskLog("probe hangup delivered");
        void runHangup("spoken");
        return;
      }
      const mutePress = spokenSelfMute(text, Date.now(), "probe");
      if (mutePress) {
        // Safety net: handlePartialText normally pressed already; the once-per-utterance guard makes this a no-op then.
        requestSelfMute(utteranceId, mutePress, text);
        return;
      }
      if (speechGated()) return;
      const idleNoTransfer = statusRef.current === "idle" && jobRef.current?.kind !== "transfer";
      // Idle status but the call may be live: no wake; the explicit user transfer check below still runs.
      const signsIdle = idleNoTransfer && liveSigns(Date.now());
      if (idleNoTransfer && !signsIdle) {
        // Wake phrase while idle: behave like a mic segment final. Other idle probe phrases stay dropped.
        if (!jobRef.current && runShortName(text, "probe")) return;
        if (!jobRef.current && !isFillMeInWakeTrap(text) && idlePoppWake(text, wakeTuneFrom(settingsRef.current)).matched) void handleFinalText(utteranceId, text, rms);
        return;
      }
      const probeNow = Date.now();
      const result = debouncerRef.current?.onFinal(utteranceId, text, probeNow, finalOpts(text, probeNow)) ?? "none";
      // Live or held-live call: explicit transfer / wake phrase heard on the probe path (debouncer ran once, above).
      const committed = committedRef.current.has(utteranceId);
      if ((result === "none" || !committed) && !isMessageLine(text) && liveCallCommand(text, Date.now())) return;
      if (result === "none" && !isMessageLine(text) && statusRef.current !== "idle" && runShortName(text, "probe")) return;
      // onFinal above already marked this utterance done, so handleFinalText would see "duplicate"
      // and never reach its hang-up branch. Run the same hang-up action directly.
      if (result !== "none" || isMessageLine(text) || !spokenHangup(text, Date.now(), "probe")) return;
      if (statusRef.current === "idle") return;
      bridge.deskLog("probe hangup delivered");
      void runHangup("spoken");
    };

    const stopProbe = bridge.onTransferProbe((message) => {
      if (stopped) return;
      if (message.kind === "arm") {
        // Informational only. An arm signal never means the call is live.
        bridge.deskLog(`probe arm status=${statusRef.current}`);
        return;
      }
      if (message.kind !== "partial") return;
      const text = (message.text ?? "").trim();
      const probeRms = (message as typeof message & { rms?: unknown }).rms;
      const rms = typeof probeRms === "number" && Number.isFinite(probeRms) ? probeRms : undefined;
      setHeard((count) => count + 1);
      if (text) {
        setHeardLine(text);
        probeSeqRef.current += 1;
        const utteranceId = `p${probeSeqRef.current}`;
        handlePartialText(utteranceId, text, rms !== undefined && rms < SEGMENT_RMS_MIN);
        const timer = setTimeout(() => {
          probeTimers.delete(timer);
          if (!stopped) endProbeUtterance(utteranceId, text, rms);
        }, PROBE_END_MS);
        probeTimers.add(timer);
      }
    });

    loop.setGate(settingsRef.current.micGate ?? 0.08);
    // The recognizer runs in every state (idle, asleep, live, muted, mid-transfer). Only unmount stops it.
    const recognizerLog = createRecognizerLog();
    bridge.deskLog("recognizer starting reason=mount");
    void loop
      .start(settingsRef.current.micDeviceId, {
        onStart() {
          utteranceSeqRef.current += 1;
          utteranceRef.current = `u${utteranceSeqRef.current}`;
          if (speechGated()) return;
          speakingRef.current = true;
          setMicLive(true);
          setHeard((count) => count + 1);
        },
        onPartial(pcm) {
          void onPartial(pcm);
        },
        onSegment(pcm) {
          void onSegment(pcm);
        },
        onLevel(value) {
          levelRef.current = speechGated() ? 0 : value;
        },
      })
      .then(() => {
        if (stopped) return;
        setMicReady(true);
        const line = recognizerLog.change("started", "mount");
        if (line) bridge.deskLog(line);
      })
      .catch((error: unknown) => {
        if (stopped) return;
        setMicReady(false);
        const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        const line = recognizerLog.change("failed", reason);
        if (line) bridge.deskLog(line);
      });

    let polling = false;
    const pollTimer = setInterval(() => {
      if (polling || stopped) return;
      // Don't queue a background snapshot on the single-threaded UIA host while a wake/transfer job is in flight.
      // Mute and hangup jobs must still poll so ingest() can do the avatar/title follow-up.
      const pollJob = jobRef.current;
      if (pollJob && (pollJob.kind === "wake" || pollJob.kind === "transfer")) return;
      // Keep the single UIA host free for the toggle while a mute is in flight; its own verify reads run through the runner.
      if (interlockRef.current.view().pending) return;
      polling = true;
      void refresh()
        .then(() => {
          if (stopped) return;
          const now = Date.now();
          const seconds = Number(settingsRef.current.silenceSeconds);
          if (!(seconds > 0)) {
            silenceRef.current = initialSilenceState();
            return;
          }
          const step = stepSilenceBookkeeping(silenceRef.current, {
            status: statusRef.current,
            runnerIdle: pendingRef.current === 0,
            micTalking: speakingRef.current || now < micUntilRef.current,
            grokTalking: callAudioRef.current,
            now,
            hangupAfterMs: seconds * 1000,
          });
          silenceRef.current = step.state;
          if (step.requestHangup) {
            bridge.deskLog(`caller quiet ${seconds}s`);
            void runHangup("silence");
          }
        })
        .catch((error) => {
          if (!stopped) bridge.deskLog(`poll error ${error instanceof Error ? error.message : "failed"}`);
        })
        .finally(() => {
          polling = false;
        });
    }, POLL_MS);

    const tickTimer = setInterval(() => {
      if (stopped) return;
      const now = Date.now();
      debouncerRef.current?.tick(now);
      const kept = pruneNotices(noticesRef.current, now);
      if (kept.length !== noticesRef.current.length) commitNotices(kept);
    }, TICK_MS);

    return () => {
      stopped = true;
      stopProbe();
      for (const timer of probeTimers) clearTimeout(timer);
      clearInterval(pollTimer);
      clearInterval(tickTimer);
      runnerRef.current?.cancel();
      debouncerRef.current = null;
      void loop.stop();
      const stoppedLine = recognizerLog.change("stopped", "unmount");
      if (stoppedLine) bridge.deskLog(stoppedLine);
    };
    // Every closure below the hook body reads refs and stable setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  const effectiveMuted = muteView.muted;
  const muteLabel = muteView.badge === "muting" ? "Muting…" : muteView.badge === "unmuting" ? "Unmuting…" : null;
  if (effectiveMuted) levelRef.current = 0;
  const micLiveShown = effectiveMuted ? false : micLive;
  // fix38: Live/Muted (and the red Hang-up button) need a real Hang up read, an open End and chat modal, or a bounded held-live state.
  // A real read with hangup === false and no modal is never confirmed, so shownStatus is "idle".
  const snapNow = latestSnapRef.current;
  const liveConfirmed = snapNow?.hangup === true || snapNow?.endChatModal === true || callHoldRef.current.heldLive();
  const shownStatus: GrokCallStatus = liveConfirmed ? status : "idle";
  // fix39: a call may be live (raw status, held live, or live signs). Doze/transfer gating only; never feeds shownStatus or liveConfirmed.
  const callMaybeLiveNow = (): boolean => statusRef.current !== "idle" || callHoldRef.current.heldLive() || liveSigns(Date.now());
  const callMaybeLive = callMaybeLiveNow();
  // fix38: the button and the Live label come from this one derivation and can never disagree.
  const callUi = deriveCallUiSync(shownStatus);
  const dozing = resting && status === "idle";
  // fix37: a live call whose bot is not known (and no wake/transfer in flight) is neutral: plain "Live"/"Muted", Popp Bot avatar.
  const liveBotUnknown = callUi.showLiveLabel && !job && !liveKnown;
  const confirmedBotId = liveBotUnknown ? POPP_BOT_ID : binding.confirmedBotId;
  const avatarName = confirmedBotId !== POPP_BOT_ID ? BOTS.find((bot) => bot.id === confirmedBotId)?.name : undefined;

  const phase: SecretaryViewState["phase"] =
    job?.kind === "wake" ? "waking" : job?.kind === "transfer" ? "transferring" : shownStatus === "idle" ? "idle" : "calling";

  const desk = deriveDeskView({
    status: shownStatus,
    job,
    phase,
    confirmedBotId,
    avatarName,
    liveBotUnknown,
    dozing,
    grokTalking: callTalking,
    micTalking: micLiveShown,
    reaction: null,
  });

  useEffect(() => {
    const previous = prevPhaseRef.current;
    if (previous === phase) return;
    prevPhaseRef.current = phase;
    bridge.deskLog(`phase ${previous}->${phase}`);
    bridge.scansVoicePhase(phase);
  }, [bridge, phase]);

  const state: SecretaryViewState = {
    phase,
    botId: confirmedBotId,
    pose: job ? "connecting" : shownStatus === "idle" ? "idle" : "calling",
    actions: [],
  };

  const callState: "live" | "connecting" | "idle" | "unknown" = !polled
    ? "unknown"
    : shownStatus !== "idle"
      ? "live"
      : job && job.kind !== "hangup"
        ? "connecting"
        : "idle";

  const note = notices.length ? notices[notices.length - 1].text : null;

  return {
    state,
    levelRef,
    micReady,
    note,
    heard,
    callTalking,
    micLive: micLiveShown,
    heardLine,
    callState,
    resting: dozing,
    command,
    muted: effectiveMuted,
    pressMute,
    callLevelRef,
    status: shownStatus,
    desk,
    callUi,
    notices,
    confirmedBotId,
    muteBadge: muteView.badge,
    muteLabel,
    endCall: () => endCallRef.current(),
    endingCall: job?.kind === "hangup",
    /** fix39: a call is live or may be live (raw status, held live, or live signs). Doze/transfer gating only. */
    callMaybeLive,
    callMaybeLiveNow,
    lastMicFinalAtRef,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const size = 8192;
  for (let index = 0; index < bytes.length; index += size) {
    binary += String.fromCharCode(...bytes.subarray(index, index + size));
  }
  return btoa(binary);
}
