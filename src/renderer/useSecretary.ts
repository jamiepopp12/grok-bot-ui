import { useEffect, useRef, useState } from "react";
import { int16Bytes } from "../core/pcm";
import { callAudioActive, callAudioFromHost } from "../secretary/audio";
import { poppAddress } from "../bots/handoff";
import { BOTS } from "../bots/map";
import { classifyIntent, intentLog, localIntent } from "../secretary/intent";
import { muteSessionLevel } from "../core/window-chrome";
import { createMuteLogGate, selfMuteCommand, type MutePress } from "../secretary/mute";
import { shortNameCommand } from "../secretary/short-name";
/** Maps settings onto WakeTune. Only fields WakeTune defines are passed (threshold); wakeSensitivity has no WakeTune field. */
function wakeTuneFrom(settings: { wakeThreshold?: number | null }): { threshold?: number } {
  return typeof settings.wakeThreshold === "number" ? { threshold: settings.wakeThreshold } : {};
}

import {
  deriveCallStatus,
  snapshotFromControls,
  type GrokCallStatus,
  type GrokMuteState,
  type GrokUiState,
  type UiaControl,
} from "../secretary/call-signals";
import { deepLinkUrl } from "../secretary/drive";
import { createTransferRunner, type TransferOutcome, type TransferRunner, type UiaPort } from "../secretary/transfer";
import { guardPort } from "../secretary/transfer-guard";
import { createUtteranceDebouncer, type UtteranceCommit, type UtteranceDebouncer } from "../secretary/utterance";
import { sidebarQueries } from "../secretary/sidebar";
import { initialAvatarBinding, liveBotFromLabels, nextAvatarBinding, type AvatarBinding, type AvatarEvent } from "../secretary/avatar";
import { createLiveBotTracker, transferCurrentBot } from "../secretary/live-bot";
import { clearErrorsOnStatusChange, createNotice, pruneNotices, type DeskNotice } from "../secretary/notices";
import { deriveDeskView, type DeskView, type TransferJobView as DeskJob } from "../secretary/presence";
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
/** Grace before a failed call-start notice is shown (the call may still come up). */
const FAILURE_GRACE_MS = 20_000;
/** How long the avatar stays on a job's target after the job ends or fails. */
const STICKY_HOLD_MS = 45_000;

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
  notices: DeskNotice[];
  confirmedBotId: string;
} {
  const bridge = getBridge();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [status, setStatus] = useState<GrokCallStatus>("idle");
  const [polled, setPolled] = useState(false);
  const [job, setJobState] = useState<DeskJob | null>(null);
  const [binding, setBinding] = useState<AvatarBinding>(() => initialAvatarBinding());
  const [notices, setNotices] = useState<DeskNotice[]>([]);
  const [micReady, setMicReady] = useState(true);
  const [heard, setHeard] = useState(0);
  const [callTalking, setCallTalking] = useState(false);
  const [micLive, setMicLive] = useState(false);
  const [heardLine, setHeardLine] = useState("");
  const [resting, setResting] = useState(false);
  const [command, setCommand] = useState<{ id: number; text: string } | null>(null);
  const [localMuted, setLocalMuted] = useState(false);

  const levelRef = useRef(0);
  const callLevelRef = useRef(0);
  const statusRef = useRef<GrokCallStatus>("idle");
  const localMutedRef = useRef(false);
  const polledRef = useRef(false);
  const jobRef = useRef<DeskJob | null>(null);
  const jobSeqRef = useRef(0);
  const pendingRef = useRef(0);
  const avatarRef = useRef<AvatarBinding>(binding);
  const noticesRef = useRef<DeskNotice[]>([]);
  const seqRef = useRef(0);
  const callAudioRef = useRef(false);
  const speakingRef = useRef(false);
  const micUntilRef = useRef(0);
  const connectedAtRef = useRef(0);
  const utteranceSeqRef = useRef(0);
  const utteranceRef = useRef("u0");
  const probeSeqRef = useRef(0);
  const muteKeyRef = useRef("");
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
  const muteRunningRef = useRef(false);
  const queuedMuteRef = useRef<"on" | "off" | null>(null);
  const queuedMuteSourceRef = useRef<MuteSource>("click");
  const lastMuteActionAtRef = useRef(0);
  const stickyBotRef = useRef<{ botId: string; until: number } | null>(null);
  const jobEndedAtRef = useRef(0);
  const heldNoticeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const diagLogAt = useRef(0);

  const setJob = (next: DeskJob | null) => {
    jobRef.current = next;
    setJobState(next);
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

  /** Local (app-side) mute: works with no call. Silences the mic path and blocks wake/transfer. */
  const setLocalMute = (next: boolean) => {
    localMutedRef.current = next;
    setLocalMuted(next);
    if (next) {
      speakingRef.current = false;
      setMicLive(false);
      levelRef.current = 0;
    }
  };

  /** True when speech must not wake or transfer (Grok call muted, or local mute on). */
  const speechGated = () => statusRef.current === "muted" || localMutedRef.current;

  const commitNotices = (next: DeskNotice[]) => {
    noticesRef.current = next;
    setNotices(next);
  };

  const addNotice = (text: string, tone: "error" | "info" = "error") => {
    const notice = createNotice(text, tone, Date.now());
    const current = noticesRef.current;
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

  /** Back to Popp Bot only when idle and nothing is in flight. A transfer's brief idle must not flicker the avatar. */
  const syncIdleAvatar = () => {
    const idle = statusRef.current === "idle";
    // Sticky hold: keep the job's target avatar (and its refs) through a failed or just-finished job.
    if (idle && stickyHoldActive()) return;
    if (idle && stickyBotRef.current) stickyBotRef.current = null;
    if (idle) verifiedJobBotRef.current = null;
    if (idle && !jobRef.current && pendingRef.current === 0) {
      lastJobTargetRef.current = null;
      setAvatar({ type: "status-idle" });
    }
  };

  const ingest = (snap: GrokUiState, poll: PollResult) => {
    const now = Date.now();
    const next = deriveCallStatus(snap);
    // Idle seen via runner snapshots (poll is skipped during jobs) must clear the quiet clock.
    if (next === "idle") {
      silenceRef.current = initialSilenceState();
      // No Hang up, no call: the bot that was on it is gone. A new call must be observed or verified again.
      liveBotRef.current.ended();
    }
    const prev = statusRef.current;
    latestSnapRef.current = snap;

    if (!polledRef.current) {
      polledRef.current = true;
      setPolled(true);
    }

    const audio = callAudioFromHost(poll);
    const peak = next === "muted" ? 0 : Math.max(0, Math.min(1, audio.peak));
    callLevelRef.current = peak;
    callAudioRef.current = next !== "muted" && callAudioActive(peak);
    setCallTalking((was) => (was === callAudioRef.current ? was : callAudioRef.current));

    if (next !== prev) {
      statusRef.current = next;
      setStatus(next);
      bridge.deskLog(`call ${prev}->${next} seq=${snap.seq} hangup=${snap.hangup} mute=${snap.mute}`);
      const kept = clearErrorsOnStatusChange(noticesRef.current, prev, next);
      if (kept !== noticesRef.current) commitNotices(kept);
      if (next !== "muted" && !localMutedRef.current) muteGateRef.current.reset();
      if (next === "idle" && !stickyHoldActive()) verifiedJobBotRef.current = null;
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

    if (prev === "idle" && next !== "idle") {
      const failed = lastFailedStartRef.current;
      if (failed && now - failed.at <= 30_000 && !jobRef.current) {
        lastFailedStartRef.current = null;
        setAvatar({ type: "job-verified", botId: failed.botId });
        bridge.deskLog(`${failed.kind} verified ${failed.botId} late`);
        commitNotices(noticesRef.current.filter((n) => n.text !== "Couldn't start call"));
      } else if (!jobRef.current) {
        // Window titles only: sidebar candidates/signals contain other bots' names.
        const observed = liveBotFromLabels(poll.titles ?? [], []);
        // Only a window title proves which bot is live. The guess below is for the avatar display only.
        if (observed) liveBotRef.current.observed(observed);
        const target = observed ?? verifiedJobBotRef.current ?? lastJobTargetRef.current;
        if (target && target !== avatarRef.current.confirmedBotId) setAvatar({ type: "live-observed", botId: target });
      }
    } else if (next !== "idle" && !jobRef.current) {
      // Window titles only: never let noisy sidebar labels overwrite a transferred bot.
      const observed = liveBotFromLabels(poll.titles ?? [], []);
      if (observed) liveBotRef.current.observed(observed);
      if (observed && observed !== avatarRef.current.confirmedBotId) setAvatar({ type: "live-observed", botId: observed });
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

    syncIdleAvatar();
  };

  /** One read of the real Grok Bot UI. Used by both the poll loop and the transfer runner. */
  const refresh = async (): Promise<GrokUiState> => {
    const t0 = Date.now();
    const poll = await bridge.secretaryPoll();
    if (Date.now() - t0 > 1000) bridge.deskLog(`poll ms=${Date.now() - t0}`);
    seqRef.current += 1;
    const snap = pollToGrokUiState(poll, seqRef.current);
    ingest(snap, poll);
    return snap;
  };

  const makePort = (): UiaPort => {
    const drive = async (actions: Array<{ type: string; [key: string]: unknown }>) => {
      const report = await bridge.secretaryDrive(actions);
      bridge.deskLog(`drive ${actions.map((a) => a.type).join(",")} ok=${report.ok}${report.error ? ` error=${report.error}` : ""}`);
      return { ok: report.ok, reason: report.error };
    };
    return {
      snapshot: refresh,
      clickHangup: () => drive([{ type: "hang-up" }]),
      openDeepLink: async (url) => {
        const bot = BOTS.find((item) => deepLinkUrl(item) === url);
        const result = await bridge.summonBot(url, bot?.name ?? "");
        return { ok: result.ok, reason: result.message };
      },
      clickSidebarBot: async (name) => {
        const bot = BOTS.find((b) => b.name === name || b.id === name);
        const result = await drive([{ type: "select-sidebar", queries: bot ? sidebarQueries(bot) : [name] }]);
        if (result.ok) bridge.deskLog(`sidebar:${name}`);
        return result;
      },
      clickEndAndChat: () => drive([{ type: "start-voice-chat" }]),
      clickStartVoiceChat: () => drive([{ type: "start-voice-chat" }]),
      clickMuteToggle: async () => {
        try {
          const res = await bridge.muteGrok(statusRef.current !== "muted");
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

  const startJob = async (kind: "wake" | "transfer", botId: string) => {
    const runner = runnerRef.current;
    const bot = BOTS.find((item) => item.id === botId);
    if (!runner || !bot) {
      addNotice(`Couldn't find ${botId}`);
      return;
    }
    const id = (jobSeqRef.current += 1);
    lastJobTargetRef.current = bot.id;
    lastFailedStartRef.current = null;
    setJob({ kind, targetBotId: bot.id, targetName: bot.name, step: "queued" });
    if (kind === "wake") setResting(false);
    // Noop / immediate Hang up decisions use the bot actually on the live call (verified or window-observed),
    // never the optimistic job-start avatar or a failed job's target. A live call of unknown bot is never a noop.
    const currentBotId = transferCurrentBot(statusRef.current === "idle", liveBotRef.current.get());
    bridge.deskLog(`transfer decision ${kind} target=${bot.id} current=${currentBotId ?? "none"} avatar=${avatarRef.current.confirmedBotId}`);
    cancelHeldNotice();
    setAvatar({ type: "job-verified", botId: bot.id });
    bridge.deskLog(`avatar target ${bot.id} (job start)`);
    stickyBotRef.current = { botId: bot.id, until: Number.POSITIVE_INFINITY };
    jobEndedAtRef.current = 0;
    pendingRef.current += 1;
    const startedAt = Date.now();
    const attempt = (): Promise<TransferOutcome> =>
      runner
        .startCall({ botId: bot.id, name: bot.name, chatUrl: deepLinkUrl(bot) }, currentBotId, { kind, startedAt })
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
      if (jobSeqRef.current === id) outcome = await attempt();
    }

    pendingRef.current -= 1;
    if (jobSeqRef.current === id) setJob(null);

    if (outcome.ok) {
      verifiedJobBotRef.current = outcome.botId;
      liveBotRef.current.verified(outcome.botId);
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
      if (outcome.reason === "no-hangup" || outcome.reason === "start-not-available" || outcome.reason === "error") {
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
    syncIdleAvatar();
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
      setResting(true);
    } else if (result.reason !== "cancelled" && result.reason !== "superseded") {
      bridge.deskLog(`hangup error ${result.reason ?? "failed"}`);
      addNotice("Couldn't hang up");
    }
    syncIdleAvatar();
  };

  const runMute = async (wanted: "on" | "off", source: MuteSource = "click") => {
    const runner = runnerRef.current;
    if (!runner) return;
    if (muteRunningRef.current) {
      queuedMuteRef.current = wanted;
      queuedMuteSourceRef.current = source;
      return;
    }
    try {
      muteRunningRef.current = true;
      pendingRef.current += 1;
      const result = await runner.setMute(wanted).catch((error) => ({
        ok: false,
        toggled: false,
        mute: "unknown" as const,
        reason: error instanceof Error ? error.message : String(error),
      }));
      pendingRef.current -= 1;
      bridge.deskLog(`mute result source=${source} target=${wanted} ok=${result.ok} reason=${result.reason ?? "none"}`);
      if (!result.ok) {
        if (result.reason === "no-call") {
          bridge.deskLog(`mute fallback local ${wanted} after no-call source=${source}`);
          setLocalMute(wanted === "on");
        } else {
          bridge.deskLog(`mute error ${result.reason ?? "failed"}`);
          addNotice("Couldn't change mute", "error");
        }
      }
    } finally {
      muteRunningRef.current = false;
      const q = queuedMuteRef.current;
      const qSource = queuedMuteSourceRef.current;
      queuedMuteRef.current = null;
      if (q) void runMute(q, qSource);
    }
  };

  const pressMute = (press: MutePress, source: MuteSource = "click") => {
    const nowMs = Date.now();
    if (source === "click" && nowMs - lastMuteActionAtRef.current < 400) {
      bridge.deskLog("mute click ignored debounce");
      return;
    }
    lastMuteActionAtRef.current = nowMs;
    // A false idle can still be a live call: also trust the hang-up button or a verified job.
    const stickyLive = stickyBotRef.current !== null && verifiedJobBotRef.current !== null;
    const liveCall = statusRef.current !== "idle" || latestSnapRef.current?.hangup === true || stickyLive;
    // Current = real Grok state from the latest UIA snapshot when a call is up, else status/local mute.
    const snapMute = latestSnapRef.current?.mute ?? "unknown";
    const currentlyMuted =
      liveCall && (snapMute === "on" || snapMute === "off")
        ? snapMute === "on" || localMutedRef.current
        : statusRef.current === "muted" || localMutedRef.current;
    const wanted: "on" | "off" = press === "mute" ? "on" : press === "unmute" ? "off" : currentlyMuted ? "off" : "on";
    bridge.deskLog(`mute action source=${source} press=${press} target=${wanted} path=${liveCall ? "grok" : "local"} status=${statusRef.current} current=${currentlyMuted} snapMute=${snapMute}`);
    if (liveCall) {
      // Live Grok call: drive Grok's own Mute button to the wanted state.
      if (wanted === "off" && localMutedRef.current) setLocalMute(false);
      void runMute(wanted, source);
      return;
    }
    // No call: mute locally instead of refusing.
    setLocalMute(wanted === "on");
    bridge.deskLog(`mute local ${wanted}`);
  };
  const pressMuteRef = useRef(pressMute);
  pressMuteRef.current = pressMute;

  const requestSelfMute = (utteranceId: string, press: "mute" | "unmute") => {
    const key = `${utteranceId}:${press}`;
    if (muteKeyRef.current === key) return;
    muteKeyRef.current = key;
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
    if (current === "muted" || localMutedRef.current) {
      gateLog(now);
      return;
    }
    const inTransfer = jobRef.current?.kind === "transfer";
    if (current === "idle" && !inTransfer) {
      bridge.deskLog(`transfer ignored no call ${commit.botId}`);
      return;
    }
    bridge.deskLog(`transfer commit ${commit.botId} utt=${commit.utteranceId}`);
    setCommand({ id: now, text: `transfer to ${commit.botName}`.slice(0, 42) });
    void startJob("transfer", commit.botId);
  };

  const onUnresolved = (message: string) => {
    bridge.deskLog("transfer error not-on-roster");
    addNotice(message);
  };

  /** Partial speech (mic partial or probe partial). Only the debouncer may start a transfer. */
  const handlePartialText = (utteranceId: string, text: string) => {
    const now = Date.now();
    // Self mute/unmute is checked FIRST so a spoken "unmute" always works while muted.
    const press = selfMuteCommand(text);
    if (press) {
      requestSelfMute(utteranceId, press);
      return;
    }
    if (speechGated()) {
      gateLog(now);
      return;
    }
    muteGateRef.current.shouldLog(now, false);
    if (statusRef.current === "idle" && jobRef.current?.kind !== "transfer") {
      // Idle partial: wake right away only on a near-certain match. Otherwise wait for the final.
      if (!jobRef.current) {
        const addr = poppAddress(text, wakeTuneFrom(settingsRef.current));
        if (addr.matched && addr.score >= WAKE_PARTIAL_SCORE) {
          bridge.deskLog("wake phrase heard (partial)");
          void startJob("wake", "popp-bot");
        }
      }
      return;
    }
    debouncerRef.current?.onPartial(utteranceId, text, now);
  };

  /** Short-name voice command ("Homer", "hey Bart"). Returns true when the text was consumed. */
  const runShortName = (text: string, source: "final" | "probe"): boolean => {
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
      bridge.deskLog(`short name call ${r.botId} (${source})`);
      void startJob("wake", r.botId);
      return true;
    }
    // "Already on call" only when that bot is genuinely on the live call, not the sticky/optimistic avatar.
    if (liveBotRef.current.get() === r.botId) {
      bridge.deskLog(`short name ${r.botId} already on call`);
      return true;
    }
    bridge.deskLog(`short name transfer ${r.botId} (${source})`);
    setCommand({ id: Date.now(), text: `transfer to ${r.botName}`.slice(0, 42) });
    void startJob("transfer", r.botId);
    return true;
  };

  const handleFinalText = async (utteranceId: string, text: string) => {
    const now = Date.now();
    // Self mute/unmute is checked FIRST so a spoken "unmute" always works while muted.
    const press = selfMuteCommand(text);
    if (press) {
      requestSelfMute(utteranceId, press);
      return;
    }
    const current = statusRef.current;
    if (speechGated()) {
      gateLog(now);
      return;
    }
    muteGateRef.current.shouldLog(now, false);
    // While a transfer job runs while idle, leave the debouncer path.
    if ((current === "idle" ? jobRef.current?.kind !== "transfer" : true) && runShortName(text, "final")) return;

    if (current === "idle") {
      const addr = poppAddress(text, wakeTuneFrom(settingsRef.current));
      if (!jobRef.current && addr.matched) {
        bridge.deskLog("wake phrase heard");
        void startJob("wake", "popp-bot");
      } else if (jobRef.current?.kind === "transfer") {
        debouncerRef.current?.onFinal(utteranceId, text, now);
      } else {
        if (addr.score > 0 && !addr.matched) {
          bridge.deskLog(`wake near-miss score=${addr.score.toFixed(2)} text=${text.slice(0, 80)}`);
        }
        bridge.deskLog(intentLog("final", text, { type: "none" }, "matcher"));
      }
      return;
    }

    const result = debouncerRef.current?.onFinal(utteranceId, text, now) ?? "none";
    if (result !== "none") return; // fired or duplicate: this line was a transfer
    if (isMessageLine(text)) return;

    const local = localIntent(text);
    bridge.deskLog(intentLog("final", text, local, "matcher"));
    if (local.type === "hangup") {
      void runHangup("spoken");
      return;
    }
    if (callAudioRef.current || now - connectedAtRef.current < INTENT_GUARD_MS) return;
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
      // The model may only hang up. Transfers come from the utterance debouncer alone.
      if (intent.type === "hangup" && statusRef.current !== "idle") void runHangup("model");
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
      if (!stopped && text) handlePartialText(utteranceId, text);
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
      await handleFinalText(utteranceId, text);
    };

    // Each probe partial is one whole phrase (like one VAD utterance), so it gets its own utterance id.
    // Sharing utteranceRef ("u0" while the probe denies the mic) let the next phrase overwrite a held
    // transfer before the 1.2 s debounce could commit it. After PROBE_END_MS the utterance is closed with a
    // debouncer final, as a mic segment would close it (a commit already made is a duplicate; an unknown name reports a miss).
    const probeTimers = new Set<ReturnType<typeof setTimeout>>();
    const endProbeUtterance = (utteranceId: string, text: string) => {
      if (speechGated() && statusRef.current !== "idle" && !selfMuteCommand(text) && localIntent(text).type === "hangup") {
        // A spoken hang-up must still end the call while muted.
        bridge.deskLog("probe hangup delivered");
        void runHangup("spoken");
        return;
      }
      if (selfMuteCommand(text) || speechGated()) return;
      if (statusRef.current === "idle" && jobRef.current?.kind !== "transfer") {
        // Wake phrase while idle: behave like a mic segment final. Other idle probe phrases stay dropped.
        if (!jobRef.current && runShortName(text, "probe")) return;
        if (!jobRef.current && poppAddress(text, wakeTuneFrom(settingsRef.current)).matched) void handleFinalText(utteranceId, text);
        return;
      }
      const result = debouncerRef.current?.onFinal(utteranceId, text, Date.now()) ?? "none";
      if (result === "none" && !isMessageLine(text) && statusRef.current !== "idle" && runShortName(text, "probe")) return;
      // onFinal above already marked this utterance done, so handleFinalText would see "duplicate"
      // and never reach its hang-up branch. Run the same hang-up action directly.
      if (result !== "none" || isMessageLine(text) || localIntent(text).type !== "hangup") return;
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
      setHeard((count) => count + 1);
      if (text) {
        setHeardLine(text);
        probeSeqRef.current += 1;
        const utteranceId = `p${probeSeqRef.current}`;
        handlePartialText(utteranceId, text);
        const timer = setTimeout(() => {
          probeTimers.delete(timer);
          if (!stopped) endProbeUtterance(utteranceId, text);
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
          if (statusRef.current === "muted" || localMutedRef.current) return;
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
          levelRef.current = statusRef.current === "muted" || localMutedRef.current ? 0 : value;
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

  const effectiveMuted = status === "muted" || localMuted;
  if (effectiveMuted) levelRef.current = 0;
  const micLiveShown = effectiveMuted ? false : micLive;
  const dozing = resting && status === "idle";
  const confirmedBotId = binding.confirmedBotId;

  const desk = deriveDeskView({
    status,
    job,
    confirmedBotId,
    dozing,
    grokTalking: callTalking,
    micTalking: micLiveShown,
    reaction: null,
  });

  const phase: SecretaryViewState["phase"] =
    job?.kind === "wake" ? "waking" : job?.kind === "transfer" ? "transferring" : status === "idle" ? "idle" : "calling";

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
    pose: job ? "connecting" : status === "idle" ? "idle" : "calling",
    actions: [],
  };

  const callState: "live" | "connecting" | "idle" | "unknown" = !polled
    ? "unknown"
    : status !== "idle"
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
    status,
    desk,
    notices,
    confirmedBotId,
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
