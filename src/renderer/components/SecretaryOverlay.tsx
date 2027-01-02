import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { POPP_BOT_ID } from "../../bots/handoff";
import { BOTS } from "../../bots/map";
import type { Character, Settings } from "../../core/types";
import { APP_VISIBLE_NAME } from "../../secretary/chrome";
import { Emblem } from "./Emblem";
import { getBridge } from "../bridge";
import { EmotePlayer } from "../emotes/EmotePlayer";
import { popbotLibrary } from "../emotes/library";
import { FUN_EMOTE_MS, pickFunEmote, resolveClip, resolveClipById } from "../emotes/manifest";
import { transferredAvatar } from "../../secretary/avatar";
import { bodyEmote, faceForCall, gateReaction, landingClip, matchEmoteCommand, stepMicHype, type MicHypeState } from "../../secretary/call-emote";
import { emoteLogLine, reactionPlayerGone, reactionWatchdogMs, resolveDisplayFace } from "../../secretary/reaction-guard";
import { localIntent } from "../../secretary/intent";
import type { GrokCallStatus } from "../../secretary/call-signals";
import { deriveDeskView, type TransferJobView } from "../../secretary/presence";
import { clearErrorsOnStatusChange, createNotice, pruneNotices, type DeskNotice } from "../../secretary/notices";
import { dozeDue, dozeHoldReason, sustainedAboveGate } from "../../secretary/doze";
import { nextTransition, playableSequence, sequenceDurationMs, type TransitionEvent } from "../../secretary/stage-visuals";
import { SLEEP_LOOP_MS, SLEEP_ROLL_ID, SLEEP_ROLL_MS, newSleepRotation, sleepRotationEnabled, stepSleepRotation, type SleepRotationState } from "../../secretary/sleep-rotation";
import { monogramUrl } from "../monogram";
import { PORTRAITS } from "../portraits";
import { useSecretary } from "../useSecretary";
import { EmotePicker } from "./EmotePicker";
import { ScanDialog } from "./ScanDialog";
import { StatusPill } from "./StatusPill";
import { MIC_BAR_COUNT, micBarHeights, smoothMicLevel } from "../../secretary/mic-wave";
import { initialMotion, motionMode, stepMotion, type MotionState } from "../avatar-motion";
import { funnyFromLine } from "../../secretary/funny";
import { SettingsDialog } from "./SettingsDialog";
import { RoomStage } from "./RoomStage";
import { LivingActor } from "./LivingActor";
import type { TravelClip } from "./LivingActor";
import { RoomProps } from "./RoomProps";
import type { DemoScene } from "./RoomProps";
import { canPlayCatMeow, playCatMeow, CAT_MEOW_VOLUME } from "../../secretary/cat-meow";
import catMeowUrl from "../../../assets/popbot/cat/meow.ogg";
import { createEmoteRegistry, nextIdleDelayMs, stepIdleEmoteScheduler } from "../../secretary/emote-registry";
import { isStageBusy } from "../stage-life";
import "../room-stage.css";
import "../portrait-swap.css";
import { usePortraitSwap } from "../portrait-swap";
import { useLogoPortrait } from "../logo-portraits";
import { preloadPortrait, resolveCommittedTarget, shouldHoldPortrait } from "../portrait-commit";
import { MessagePanel } from "./MessagePanel";
import { appendMessage, createMessage, type MessageEntry, type MessageTone } from "../messages/message-log";

const MAX_VISIBLE_NOTICES = 3;
const SPEECH_GATE = 0.08;
const DOZE_LEVEL_HOLD_MS = 1000;
const DOZE_MIC_LIVE_MAX_MS = 15_000;
const DOZE_HOLD_LOG_MS = 30_000;
type DozeHoldReason = "heard" | "micLive" | "level" | "phase" | "callLive";

/**
 * Reads an optional transfer job (with target name) if useSecretary exposes one.
 * Falls back to a job built from the call phase, which has no target name
 * and therefore no caption.
 */
function readJob(desk: unknown, phase: string): TransferJobView | null {
  const exposed = (desk as { job?: TransferJobView | null }).job;
  if (exposed) return exposed;
  if (phase === "waking") return { kind: "wake", step: phase };
  if (phase === "transferring") return { kind: "transfer", step: phase };
  if (phase === "hanging-up") return { kind: "hangup", step: phase };
  return null;
}

/** Call status for a raw desk phase string. Only a live call counts as "live". */
function statusOfPhase(phase: string): GrokCallStatus {
  return phase === "calling" ? "live" : "idle";
}

export function SecretaryOverlay({
  character,
  settings,
  onSettings,
}: {
  character: Character;
  settings: Settings;
  onSettings: (settings: Settings) => void;
}) {
  const bridge = getBridge();
  const desk = useSecretary(settings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scansOpen, setScansOpen] = useState(false);
  const [focusKey, setFocusKey] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextAt, setContextAt] = useState<{ x: number; y: number } | null>(null);
  const [emotesOpen, setEmotesOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [version, setVersion] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [asleep, setAsleep] = useState(false);
  // fix30: sleep idle rotation (sleep-roll after every 2-4 sleep loops). Logic lives in src/secretary/sleep-rotation.ts.
  const [sleepRot, setSleepRot] = useState<SleepRotationState>(() => newSleepRotation());
  const rollPendingRef = useRef<{ event: TransitionEvent; asleepBefore: boolean; mutedNow: boolean } | null>(null);
  const rollPlayingRef = useRef(false);
  // fix30: "seq" = the get-up sequence is the visible clip, "clip" = legacy 1800 ms wave fallback. wakeClip keeps its boolean meaning for the waking flags.
  const [wakeMode, setWakeMode] = useState<"seq" | "clip" | null>(null);
  const wakeClip = wakeMode !== null;
  const [popping, setPopping] = useState(false);
  const [notices, setNotices] = useState<DeskNotice[]>([]);
  // Fix27: run-left / run-right chosen by LivingActor while a wander run is in flight.
  const [travelClip, setTravelClip] = useState<TravelClip | null>(null);
  // Fix27 item 14: message panel log (collapsed by default).
  const [messages, setMessages] = useState<MessageEntry[]>([]);
  const seenNoticeIds = useRef<Set<string>>(new Set());
  const msgPhaseWas = useRef<string>(desk.state.phase);
  const pushMessage = (text: string, tone: MessageTone = "info") =>
    setMessages((current) => appendMessage(current, createMessage(text, tone)));
  const activityRef = useRef(Date.now());
  const asleepRef = useRef(false);
  const callLiveNowRef = useRef<() => boolean>(desk.callMaybeLiveNow);
  callLiveNowRef.current = desk.callMaybeLiveNow;
  const botMark = useRef(desk.state.botId);
  const faceMark = useRef("");
  const noteMark = useRef("");
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const demo = typeof location !== "undefined" ? new URLSearchParams(location.hash.replace(/^#/, "")).get("demo") : null;
  const bot = BOTS.find((item) => item.id === desk.state.botId) ?? BOTS[0];
  const muteShown = desk.muted || demo === "mute";
  const muteTitle = desk.muteLabel
    ? desk.muteLabel
    : muteShown
      ? desk.status === "idle" && desk.muteBadge === "muted"
        ? "Popp Bot muted"
        : "Unmute"
      : "Mute";
  const showEndCall = desk.status !== "idle";
  const name = bot?.name ?? "Popp Bot";
  const accent = bot?.accent || character.accent;
  const library = popbotLibrary();
  const [reaction, setReaction] = useState<{ clips: string[]; index: number; fly: boolean } | null>(null);
  const reactionAt = useRef<number | null>(null);
  const recentEmotesRef = useRef<string[]>([]);
  const rememberEmote = (id: string) => {
    const next = [...recentEmotesRef.current.filter((x) => x !== id), id].slice(-6);
    recentEmotesRef.current = next;
  };
  const phaseWas = useRef(desk.state.phase);
  const hypeRef = useRef<MicHypeState>({ since: null, previous: 0 });
  const heardReaction = useRef("");
  const reactionFace = reaction?.clips[reaction.index] ?? null;
  const callFace = faceForCall({
    phase: desk.state.phase,
    connecting: desk.state.pose === "connecting",
    grokTalking: desk.callTalking,
    micTalking: desk.micLive,
    line: "",
    dozing: asleep || (desk.resting && desk.state.phase !== "calling" && desk.state.phase !== "waking"),
  });
  const face = resolveDisplayFace({ reactionFace, wakeWave: wakeMode === "clip", picked, asleep, callFace });
  const bodyKey = bodyEmote(face, desk.status);
  const popbotClipRaw = picked && !asleep && !wakeClip && !reaction
    ? resolveClipById(library.manifest, picked, library.urls)
    : resolveClip(library.manifest, bodyKey, library.urls);
  const popbotClip = reaction ? { ...popbotClipRaw, loop: false } : popbotClipRaw;
  const sleepClip = { ...resolveClip(library.manifest, "sleep", library.urls), loop: true };
  const resting = asleep || demo === "sleep" || (desk.resting && desk.state.phase !== "calling" && desk.state.phase !== "waking");

  const isMuted = desk.muted || demo === "mute";
  const callStatus: GrokCallStatus = isMuted ? "muted" : desk.state.phase === "calling" ? "live" : "idle";
  // Fix27: a call is live (not idle). Mic activity only blocks stage life / wander while this is true.
  const callLive = desk.status !== "idle";
  // Strictly ?qa=1-only QA driver for automated visual/video verification (no-op in normal runtime).
  const [qaState, setQaState] = useState<{
    talking?: boolean;
    sleeping?: boolean;
    routine?: "stroll-back" | "drink-trip" | "run-up";
  } | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || new URLSearchParams(window.location.search).get("qa") !== "1") return undefined;
    const api = {
      setTalking: (on: boolean, level = 0.8) => {
        desk.levelRef.current = on ? level : 0;
        setQaState((prev) => ({ ...(prev ?? {}), talking: on, sleeping: false }));
      },
      setLevel: (level: number) => {
        desk.levelRef.current = level;
      },
      setSleeping: (on: boolean) => {
        setAsleep(on);
        setQaState((prev) => ({ ...(prev ?? {}), sleeping: on, talking: false }));
      },
      setEmote: (id: string | null) => {
        setReaction(id ? { clips: [id], index: 0, fly: id === "jetpack-hover" || id === "hero-hover" } : null);
      },
      voiceCommand: (line: string) => {
        const cmd = matchEmoteCommand(line, Math.random, recentEmotesRef.current);
        if (cmd) {
          setReaction({ clips: cmd.clips, index: 0, fly: cmd.fly });
          cmd.clips.forEach((id) => rememberEmote(id));
        }
        return cmd;
      },
      startRoutine: (id?: "stroll-back" | "drink-trip" | "run-up") => {
        setQaState((prev) => ({ ...(prev ?? {}), routine: id, talking: false, sleeping: false }));
      },
      openMenu: (on: boolean) => setMenuOpen(on),
      openEmotes: (on: boolean) => setEmotesOpen(on),
      openSettings: (on: boolean) => setSettingsOpen(on),
      reset: () => {
        desk.levelRef.current = 0;
        setAsleep(false);
        setReaction(null);
        setMenuOpen(false);
        setEmotesOpen(false);
        setSettingsOpen(false);
        setQaState(null);
      },
    };
    (window as unknown as { __poppQa?: typeof api }).__poppQa = api;
    return () => { delete (window as unknown as { __poppQa?: typeof api }).__poppQa; };
  }, [desk.levelRef]);

  const stageBusy = isStageBusy({
    inCall: desk.status !== "idle",
    phase: desk.state.phase,
    waking: wakeClip,
    transferring: desk.state.phase === "transferring",
  });
  const stageBotKey = demo === "other" ? "homer" : desk.state.botId;
  const botNameForStage = demo === "other" ? "Homer" : stageBotKey && stageBotKey !== POPP_BOT_ID ? stageBotKey.split(/[-_\s]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : undefined;
  const targetView = deriveDeskView({
    status: callStatus,
    job: readJob(desk, desk.state.phase),
    phase: desk.state.phase,
    confirmedBotId: stageBotKey,
    avatarName: botNameForStage,
    dozing: resting,
    grokTalking: desk.callTalking,
    micTalking: desk.micLive,
    reaction: null,
  });

  const deskJob = readJob(desk, desk.state.phase);
  // fix32: a committed transfer switches the UI (stage, portrait, name) now; a failed one restores the prior bot.
  const [commit, setCommit] = useState<{ committed: string | null; restore: string | null }>({ committed: null, restore: null });
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const jobTarget = deskJob && deskJob.kind === "transfer" && deskJob.targetBotId ? deskJob.targetBotId : null;
  const lastShownBeforeJobRef = useRef(targetView.avatarBotId);
  useEffect(() => {
    if (jobTarget && commitRef.current.committed !== jobTarget) {
      setCommit({ committed: jobTarget, restore: null });
      bridge.deskLog(`portrait commit ${jobTarget} prior=${lastShownBeforeJobRef.current}`);
    } else if (!deskJob && commitRef.current.committed) {
      // Job ended. If the call is not live on the committed bot the transfer failed: restore the prior bot.
      const failed = desk.state.phase !== "calling" && desk.state.botId !== commitRef.current.committed;
      if (failed) {
        bridge.deskLog(`portrait restore ${lastShownBeforeJobRef.current} (transfer to ${commitRef.current.committed} failed)`);
        setCommit({ committed: null, restore: lastShownBeforeJobRef.current });
      } else {
        setCommit({ committed: null, restore: null });
      }
    } else if (!deskJob && commitRef.current.restore && desk.state.botId === commitRef.current.restore) {
      setCommit({ committed: null, restore: null });
    }
  }, [jobTarget, deskJob === null, desk.state.phase, desk.state.botId]);
  const baseTargetBotId = demo === "other" ? "homer" : targetView.avatarBotId;
  const targetBotId = demo === "other" ? "homer" : resolveCommittedTarget({ viewTargetBotId: baseTargetBotId, committedBotId: commit.committed, failedRestoreBotId: commit.restore, jobTargetBotId: jobTarget });
  const targetAvatar = transferredAvatar(targetBotId, PORTRAITS, PORTRAITS[POPP_BOT_ID] ?? monogramUrl(name, accent));
  useEffect(() => {
    preloadPortrait(targetAvatar.src);
  }, [targetAvatar.src]);
  // fix31 B6: stageBotId is the DISPLAYED bot. It only changes after the target portrait is decoded, and it never
  // falls back to Popp Bot while a transfer/wake/hangup job is in flight and another bot is on screen.
  const shownIdRef = useRef(targetBotId);
  const transferCommittedNow = jobTarget !== null || commit.committed !== null;
  const swapHold = shouldHoldPortrait({ jobActive: deskJob !== null, targetBotId, shownBotId: shownIdRef.current, transferCommitted: transferCommittedNow });
  const swapRaw = usePortraitSwap(targetBotId, targetAvatar.src, swapHold);
  // fix33: for a committed transfer the receiving bot's portrait, name and screen show in this very render
  // (the portrait is preloaded above), instead of waiting for the swap hook's decode. Everything below reads `swap`.
  const stageImmediate = demo !== "other" && transferCommittedNow && targetBotId !== swapRaw.cur.id;
  const swap = stageImmediate ? { ...swapRaw, cur: { ...swapRaw.cur, id: targetBotId, src: targetAvatar.src } } : swapRaw;
  const stageBotId = swap.cur.id;
  shownIdRef.current = stageBotId;
  if (!deskJob && !commit.committed) lastShownBeforeJobRef.current = stageBotId;
  const viewRef = useRef(targetView);
  const swapPending = stageBotId !== targetBotId;
  const view = swapPending ? { ...viewRef.current, caption: targetView.caption } : targetView; // name + status pill stay with the displayed portrait
  if (!swapPending) viewRef.current = targetView;
  const shownBot = BOTS.find((item) => item.id === stageBotId) ?? bot;
  const showPoppVideo = stageBotId === POPP_BOT_ID;
  // fix32 E2: logo-style portraits float free, centered, with no frame.
  const logoPortrait = useLogoPortrait(stageBotId, swap.cur.src);
  const stageKind = showPoppVideo ? "video" : "gif";
  const sleepBase = ((isMuted || asleep) && !reaction) || demo === "sleep";
  // fix30: rotation needs sleep-roll in the manifest (with a src), a Popp Bot stage, and no reduced-motion preference.
  const sleepRollRaw = resolveClipById(library.manifest, SLEEP_ROLL_ID, library.urls);
  const rollUsable = library.manifest.clips.some((clip) => clip.id === SLEEP_ROLL_ID) && Boolean(sleepRollRaw?.src);
  const reducedMotionNow = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const rotationOn = sleepRotationEnabled({ sleeping: sleepBase && showPoppVideo, rollAvailable: rollUsable, reducedMotion: reducedMotionNow });
  // A pending wake/unmute keeps sleep-roll on screen until it ends (rollPendingRef is set before the state change that drops sleepBase).
  const rollShown = rollUsable && !reducedMotionNow && !reaction && sleepRot.variant === "sleep-roll" && (rotationOn || rollPendingRef.current !== null);
  rollPlayingRef.current = rollShown;
  const baseClip = rollShown ? { ...sleepRollRaw, loop: false } : sleepBase ? sleepClip : popbotClip;
  const bodyShown = !(picked && !asleep && !wakeClip && !reaction);
  const isSleep = (isMuted && !reaction) || demo === "sleep" || (bodyShown && bodyKey === "sleep") || (baseClip as { id?: string }).id === "sleep" || rollShown;
  const stageClip: string = isSleep ? "sleep" : bodyShown ? String(bodyKey) : String(picked);
  // Travel clip replaces the idle body clip only (never a reaction, picked emote, sleep, or wake) and only if it resolves.
  const travelResolved = travelClip ? { ...resolveClipById(library.manifest, travelClip, library.urls), loop: false } : null;
  const travelOn = Boolean(travelClip && travelResolved?.src && !reaction && !picked && !isSleep && !asleep && !wakeClip && String(bodyKey) === "idle");
  const shownClip = travelOn && travelResolved ? travelResolved : baseClip;
  // fix39: idle clip shown by EmotePlayer when the requested clip fails or has no src and nothing working is on screen.
  const idleFallbackClip = resolveClip(library.manifest, "idle", library.urls);

  // fix30: clip actually shown to the actor + a counter that bumps whenever it (re)starts.
  const actorClipId: string | null = (() => {
    const src = shownClip?.src ?? "";
    const m = /(?:^|\/)([a-z0-9-]+)\.(?:webm|mp4|webp)(?:[?#]|$)/i.exec(src);
    return m ? m[1] : stageClip ?? null;
  })();
  const actorClipSig = actorClipId ?? "";
  const actorClipKeyRef = useRef({ sig: actorClipSig, n: 0 });
  if (actorClipKeyRef.current.sig !== actorClipSig) {
    actorClipKeyRef.current = { sig: actorClipSig, n: actorClipKeyRef.current.n + 1 };
  }
  const actorClipKey = actorClipKeyRef.current.n;

  const avatar = targetAvatar;
  const ringRef = useRef<HTMLDivElement>(null);
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const motionRef = useRef<MotionState>(initialMotion(1100, 700, 480, 640));
  const saver = false;
  const smoothed = useRef(0);
  const meterLevelRef = useRef(0);
  const lastMeterMsRef = useRef(0);
  const funnyUntil = useRef(0);
  const [actorPose, setActorPose] = useState({ x: 0.5, y: 0.75 });
  const [flipActive, setFlipActive] = useState(false);
  const [ballPlayKey, setBallPlayKey] = useState(0);
  const demoBallElapsedSec = typeof window !== "undefined" && /[#&?]demo=ball(?:&|$)/.test(window.location.hash) ? 2.6 : undefined;
  const demoScene: DemoScene | undefined = (() => {
    if (typeof window === "undefined") return undefined;
    const match = /[#&?]demo=(idle|sleep|cat-walk-1|cat-walk-2|cat-chase|cat-pounce|ball|hop)(?:&|$)/.exec(window.location.hash);
    return match ? (match[1] as DemoScene) : undefined;
  })();
  const lifeDemo = (() => {
    if (typeof window === "undefined") return undefined;
    const m = /[#&?]demo=(far-back|mid-walk|drink-entry|run-up-close)(?:&|$)/.exec(window.location.hash);
    return m ? (m[1] as "far-back" | "mid-walk" | "drink-entry" | "run-up-close") : undefined;
  })();
  const lifeDemoRun = (() => {
    if (typeof window === "undefined") return undefined;
    const m = /[#&?]demo=(stroll-back|drink-trip|run-up)(?:&|$)/.exec(window.location.hash);
    return m ? (m[1] as "stroll-back" | "drink-trip" | "run-up") : undefined;
  })();
  const lastMeowAtRef = useRef(0);
  const [kickActive, setKickActive] = useState(false);
  const kickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerCatMeow = (trigger: "pounce" | "click") => {
    const now = Date.now();
    const allowed = canPlayCatMeow({
      enabled: settings.catMeow !== false,
      inCall: desk.status !== "idle",
      micListening: desk.micLive && !isMuted,
      sleeping: isSleep,
      trigger,
      lastPlayedAt: lastMeowAtRef.current,
      now,
    });
    if (!allowed) return;
    lastMeowAtRef.current = now;
    playCatMeow(catMeowUrl, CAT_MEOW_VOLUME);
  };
  const triggerBallKick = () => {
    setKickActive(true);
    if (kickTimerRef.current) clearTimeout(kickTimerRef.current);
    kickTimerRef.current = setTimeout(() => {
      setKickActive(false);
      kickTimerRef.current = null;
    }, 700);
  };
  const emoteRegistryRef = useRef(createEmoteRegistry());
  const nextIdleEmoteAtRef = useRef(Date.now() + nextIdleDelayMs());
  const lastIdleEmoteRef = useRef<string | null>(null);
  const activeIdleUntilRef = useRef(0);
  const flipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleLiveRef = useRef({
    callStatus,
    phase: desk.state.phase,
    sleeping: resting || demo === "sleep",
    funEmotes: settings.funEmotes !== false,
    clips: library.manifest.clips,
  });
  idleLiveRef.current = {
    callStatus,
    phase: desk.state.phase,
    sleeping: resting || demo === "sleep",
    funEmotes: settings.funEmotes !== false,
    clips: library.manifest.clips,
  };
  const logEmotePlay = (id: string, source: "idle" | "phrase" | "event" | "command") => {
    bridge.deskLog(`emote play id=${id} source=${source}`);
  };
  // fix30: one place that turns a state change into a clip sequence (see nextTransition). Returns true if a reaction was started.
  const startTransition = (event: TransitionEvent, asleepBefore: boolean, mutedNow: boolean = isMuted): boolean => {
    if (desk.state.botId !== POPP_BOT_ID) return false;
    const ids = new Set(library.manifest.clips.map((clip) => clip.id));
    const clips = playableSequence(nextTransition({ event, asleep: asleepBefore, muted: mutedNow }), ids);
    if (!clips.length) return false;
    // fix30: sleep-roll is on screen: let it finish (its last frame is the sleep pose), then finishRoll starts the sequence.
    if (rollPlayingRef.current) {
      rollPendingRef.current = { event, asleepBefore, mutedNow };
      return true;
    }
    setReaction({ clips, index: 0, fly: false });
    logEmotePlay(clips.join(">"), "event");
    return true;
  };
  const startTransitionRef = useRef(startTransition);
  startTransitionRef.current = startTransition;
  const dozeWake = () => {
    asleepRef.current = false;
    const played = startTransition("doze-wake", true);
    setWakeMode(played ? "seq" : "clip");
    setAsleep(false);
    bridge.deskLog("doze wake");
  };
  const dozeWakeRef = useRef(dozeWake);
  dozeWakeRef.current = dozeWake;
  // fix30: sleep idle rotation. One tick per sleep loop (6042 ms from when the sleep clip starts showing) lands on the loop seam;
  // sleep-roll starts and ends on the sleep pose, so the swap is invisible. Ticks stop while sleep-roll plays.
  const finishRoll = () => {
    const pending = rollPendingRef.current;
    rollPendingRef.current = null;
    setSleepRot((current) => stepSleepRotation(current, "roll-ended"));
    if (pending) startTransitionRef.current(pending.event, pending.asleepBefore, pending.mutedNow);
  };
  const finishRollRef = useRef(finishRoll);
  finishRollRef.current = finishRoll;
  useEffect(() => {
    if (!rotationOn && !rollShown) {
      rollPendingRef.current = null;
      setSleepRot((current) => (current.variant === "sleep" && current.loops === 0 ? current : newSleepRotation()));
      return;
    }
    if (sleepRot.variant === "sleep-roll") {
      // Safety net if onEnded never fires (error / stall).
      const timer = window.setTimeout(() => finishRollRef.current(), SLEEP_ROLL_MS + 1500);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setInterval(() => setSleepRot((current) => stepSleepRotation(current, "loop")), SLEEP_LOOP_MS);
    return () => window.clearInterval(timer);
  }, [rotationOn, rollShown, sleepRot.variant]);
  useEffect(() => {
    const timer = setInterval(() => {
      const live = idleLiveRef.current;
      const now = Date.now();
      const manifestClipIds = new Set((live.clips ?? []).map((c) => c.id));
      const decision = stepIdleEmoteScheduler({
        now,
        nextAt: nextIdleEmoteAtRef.current,
        status: live.callStatus,
        phase: live.phase,
        sleeping: live.sleeping,
        funEmotesEnabled: live.funEmotes,
        activeEmoteUntil: activeIdleUntilRef.current,
        manifestClipIds,
        registry: emoteRegistryRef.current,
        lastId: lastIdleEmoteRef.current,
      });
      if (!decision.play) return;
      const play = decision.play;
      nextIdleEmoteAtRef.current = decision.nextAt;
      lastIdleEmoteRef.current = play.id;
      activeIdleUntilRef.current = now + play.durationMs;
      if (play.transformEffect === "flip" && !manifestClipIds.has(play.id)) {
        logEmotePlay(play.id, "idle");
        setFlipActive(true);
        if (flipTimerRef.current) clearTimeout(flipTimerRef.current);
        flipTimerRef.current = setTimeout(() => {
          setFlipActive(false);
          flipTimerRef.current = null;
        }, play.durationMs);
      } else if (play.id === "ball-play") {
        logEmotePlay(play.id, "idle");
        setBallPlayKey((k) => k + 1);
      } else if (manifestClipIds.has(play.id)) {
        logEmotePlay(play.id, "idle");
        setReaction({ clips: [play.id], index: 0, fly: false });
      }
    }, 1000);
    return () => {
      clearInterval(timer);
      if (flipTimerRef.current) clearTimeout(flipTimerRef.current);
      if (kickTimerRef.current) clearTimeout(kickTimerRef.current);
    };
  }, []);
  // Log the idle-emote setting once on mount.
  useEffect(() => {
    bridge.deskLog(`idle emotes enabled=${settings.funEmotes !== false} funEmotes setting=${String(settings.funEmotes)}`);
  }, []);

  // Mute beat (Popp Bot only, never on first render). Sequencing lives in nextTransition:
  // awake mute = salute > lie-down > sleep; mute while already lying asleep = no clip (no stand-up pop); unmute = get-up > thumbsup.
  const muteMark = useRef<boolean | null>(null);
  useEffect(() => {
    const previous = muteMark.current;
    muteMark.current = desk.muted;
    if (previous === null || previous === desk.muted) return;
    if (desk.state.botId !== POPP_BOT_ID) return;
    startTransitionRef.current(desk.muted ? "mute" : "unmute", asleep, desk.muted);
    // Unmuting from doze sleep plays get-up, so the doze flag must clear or the sleep clip would pop back in afterwards.
    if (!desk.muted && asleep) {
      asleepRef.current = false;
      activityRef.current = Date.now();
      setAsleep(false);
    }
  }, [desk.muted]);

  // Safety: a reaction can never stick while muted (the sleep clip loops, so onEnded may not fire).
  // The timeout covers every clip still to play (current + remaining), not just the current one.
  useEffect(() => {
    if (!reaction || !isMuted) return;
    const durations: Record<string, number> = {};
    for (const item of library.manifest.clips) {
      if (typeof item.durationMs === "number") durations[item.id] = item.durationMs;
    }
    const timeoutMs = sequenceDurationMs(reaction.clips.slice(reaction.index), durations) + 600;
    const timer = window.setTimeout(() => {
      setReaction((current) => (current === reaction ? null : current));
    }, timeoutMs);
    return () => window.clearTimeout(timer);
  }, [reaction, isMuted]);
  // fix31b: a reaction must never outlive its player. A reaction only ends through EmotePlayer onEnded, so when the Popp
  // video is gone (another bot's portrait is on stage and Popp is not the bot about to be shown) it can never end, and it
  // pins face/emote on its clip forever, hiding listening/talking/thinking. A pending swap back to Popp keeps it.
  useEffect(() => {
    if (!reaction) return;
    if (!reactionPlayerGone({ playerShown: showPoppVideo, playerTarget: targetBotId === POPP_BOT_ID })) return;
    bridge.deskLog(`reaction dropped ${reaction.clips[reaction.index] ?? "?"} (player gone, stage=${stageBotId})`);
    setReaction(null);
  }, [reaction, showPoppVideo, targetBotId]);
  // fix31b: watchdog for every reaction (the muted-only one above stays). Covers the clips still to play plus slack.
  useEffect(() => {
    if (!reaction) return;
    const durations: Record<string, number> = {};
    for (const item of library.manifest.clips) {
      if (typeof item.durationMs === "number") durations[item.id] = item.durationMs;
    }
    const timer = window.setTimeout(() => {
      bridge.deskLog(`reaction watchdog ended ${reaction.clips[reaction.index] ?? "?"}`);
      setReaction((current) => (current === reaction ? null : current));
    }, reactionWatchdogMs(reaction, durations));
    return () => window.clearTimeout(timer);
  }, [reaction]);
  const statusMark = useRef("");
  const statusWas = useRef<GrokCallStatus>(callStatus);
  const stageMark = useRef("");
  const micControlRef = useRef<HTMLDivElement>(null);
  const levelSinceRef = useRef<number | null>(null);
  const micLiveSinceRef = useRef<number | null>(null);
  const heardLineMark = useRef("");
  const holdLogAt = useRef(0);

  // Errors clear on a status change that does not land on idle (see notices.ts).
  useEffect(() => {
    const previous = statusWas.current;
    statusWas.current = callStatus;
    setNotices((current) => clearErrorsOnStatusChange(current, previous, callStatus));
  }, [callStatus]);

  // fix33: a call coming up, or a transfer/wake starting, supersedes an earlier failure: drop error toasts.
  const jobInFlight = deskJob !== null && (deskJob.kind === "transfer" || deskJob.kind === "wake");
  const toastEdgeRef = useRef({ callLive: false, jobInFlight: false });
  useEffect(() => {
    const was = toastEdgeRef.current;
    toastEdgeRef.current = { callLive, jobInFlight };
    if (!(callLive && !was.callLive) && !(jobInFlight && !was.jobInFlight)) return;
    setNotices((current) => (current.some((notice) => notice.tone === "error") ? current.filter((notice) => notice.tone !== "error") : current));
  }, [callLive, jobInFlight]);

  // Turn the transfer/call error note into a transient toast instead of a persistent banner.
  useEffect(() => {
    const note = desk.note;
    if (!note) {
      noteMark.current = "";
      return;
    }
    if (noteMark.current === note) return;
    noteMark.current = note;
    const now = Date.now();
    setNotices((current) => [...pruneNotices(current, now), createNotice(note, "error", now)].slice(-MAX_VISIBLE_NOTICES));
  }, [desk.note]);

  // Auto-clear toasts when they expire.
  useEffect(() => {
    if (!notices.length) return;
    const nextExpiry = Math.min(...notices.map((notice) => notice.expiresAt));
    const timer = window.setTimeout(() => {
      setNotices((current) => pruneNotices(current, Date.now()));
    }, Math.max(0, nextExpiry - Date.now()) + 20);
    return () => window.clearTimeout(timer);
  }, [notices]);

  // fix33: never render an expired toast, even if the expiry timer was reset or lost by an effect re-run.
  const shownNotices = pruneNotices(notices, Date.now());

  // Message panel: every desk notice (new id) is logged to the panel.
  useEffect(() => {
    const seen = seenNoticeIds.current;
    for (const notice of desk.notices) {
      if (seen.has(notice.id)) continue;
      seen.add(notice.id);
      pushMessage(notice.text, notice.tone);
    }
    if (seen.size > 200) seenNoticeIds.current = new Set(desk.notices.map((n) => n.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk.notices]);

  // Message panel: error notes shown as toasts.
  const panelNoteWas = useRef("");
  useEffect(() => {
    const note = desk.note;
    if (!note || panelNoteWas.current === note) {
      if (!note) panelNoteWas.current = "";
      return;
    }
    panelNoteWas.current = note;
    pushMessage(note, "error");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk.note]);

  // Message panel: what Popp Bot heard.
  useEffect(() => {
    const line = desk.heardLine.trim();
    if (line) pushMessage("heard: " + line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk.heardLine]);

  // Message panel: command captions (hang up, transfer to X).
  useEffect(() => {
    if (desk.command) pushMessage("command: " + desk.command.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk.command?.id]);

  // Message panel: wake / transfer / call-end results, from phase changes.
  useEffect(() => {
    const previous = msgPhaseWas.current;
    const next: string = desk.state.phase;
    msgPhaseWas.current = next;
    if (previous === next) return;
    const name = botNameForStage ?? "the bot";
    if (previous === "waking" && next === "calling") pushMessage("wake ok: call connected (" + name + ")");
    else if (previous === "transferring" && next === "calling") pushMessage("transfer ok: now talking to " + name);
    else if (previous === "calling" && next === "idle") pushMessage("call ended");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk.state.phase]);

  useEffect(() => {
    const key = `${view.badge.id}:${view.badge.label}`;
    if (statusMark.current === key) return;
    statusMark.current = key;
    bridge.deskLog(`status ${view.badge.id} ${view.badge.label}`);
  }, [bridge, view.badge.id, view.badge.label]);

  useEffect(() => {
    const key = `${stageKind}|${stageBotId}|${stageClip}|${view.badge.id}`;
    if (stageMark.current === key) return;
    stageMark.current = key;
    bridge.deskLog(`stage ${stageKind} bot=${stageBotId} clip=${stageClip} badge=${view.badge.id}`);
  }, [bridge, stageKind, stageBotId, stageClip, view.badge.id]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const node = ringRef.current;
      if (node) {
        const target = desk.micReady ? Math.max(0, Math.min(1, desk.levelRef.current)) : desk.callTalking ? 0.7 : 0;
        smoothed.current += (target - smoothed.current) * 0.18;
        node.style.setProperty("--mic", smoothed.current.toFixed(3));
        node.dataset.listening = desk.micLive ? "true" : "false";
        if (desk.state.botId === POPP_BOT_ID && desk.state.phase === "calling" && !desk.state.actions.length) {
          const hype = stepMicHype(hypeRef.current, desk.levelRef.current, Date.now());
          hypeRef.current = hype.state;
          if (hype.clip && reactionAt.current != null && Date.now() - reactionAt.current < (settingsRef.current.reactionCooldownSec ?? 18) * 1000) {
            hypeRef.current = { since: null, previous: desk.levelRef.current };
          } else if (hype.clip) {
            reactionAt.current = Date.now();
            setReaction({ clips: [hype.clip], index: 0, fly: false });
            bridge.deskLog(`reaction ${hype.clip}`);
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [desk.levelRef, desk.micReady]);

  useEffect(() => {
    if (funnyFromLine(desk.heardLine) || demo === "laugh") funnyUntil.current = Date.now() + 2400;
  }, [demo, desk.heardLine]);

  useEffect(() => {
    let frame = 0;
    const tick = (now: number) => {
      const funny = Date.now() < funnyUntil.current || demo === "laugh";
      const mode = demo === "settle" || demo === "listen" || demo === "talk" || demo === "mute" || demo === "walk" ? "settle" : demo === "sleep" ? "yawn" : demo === "wake" ? "hop" : demo === "transfer" ? "slide" : motionMode({
        roam: settings.roamAvatar,
        pinned: settings.roamPinned,
        saver,
        phase: desk.state.phase,
        listening: desk.micLive,
        talking: desk.callTalking,
        funny,
        waking: wakeClip || desk.state.phase === "waking",
        sleeping: asleep || view.badge.id === "sleeping",
        reactionFly: reaction?.fly === true,
      });
      const current = motionRef.current;
      if (current.mode !== mode) {
        current.mode = mode;
        current.started = now;
      }
      const stage = ringRef.current?.offsetParent instanceof HTMLElement ? ringRef.current.offsetParent : null;
      const width = stage?.clientWidth || window.innerWidth || 1100;
      const height = stage?.clientHeight || window.innerHeight || 700;
      const fittedH = Math.round(Math.min(height * 0.86, width * 0.72, 760));
      const fittedW = Math.round(fittedH * (240 / 320));
      motionRef.current = stepMotion(current, now, width, height, fittedW, fittedH);
      const liveLevel = desk.levelRef.current;
      const meterMuted = desk.muted || demo === "mute";
      const jamieTalking = (demo === "listen" || (desk.micLive && liveLevel >= SPEECH_GATE)) && !meterMuted;
      const node = ringRef.current;
      if (node) {
        node.style.width = `${fittedW}px`;
        node.style.height = `${fittedH}px`;
        node.style.left = `${motionRef.current.x}px`;
        node.style.top = `${motionRef.current.y}px`;
        node.style.transform = "none";
        node.dataset.motion = motionRef.current.mode;
      }
      const micControl = micControlRef.current;
      if (micControl) micControl.dataset.speaking = jamieTalking ? "true" : "false";

      // Mic meter: fast attack / gentle release, driven by the smoothed level.
      const dtMs = lastMeterMsRef.current > 0 ? Math.max(0, Math.min(100, now - lastMeterMsRef.current)) : 16;
      lastMeterMsRef.current = now;
      let smoothed = 0;
      if (meterMuted) {
        meterLevelRef.current = 0;
      } else {
        const rawTarget = demo === "listen" ? 0.62 : desk.micLive ? liveLevel : liveLevel >= SPEECH_GATE ? liveLevel : 0;
        smoothed = smoothMicLevel(meterLevelRef.current, rawTarget, dtMs);
        meterLevelRef.current = smoothed;
      }
      const meterActive = (demo === "listen" || smoothed >= SPEECH_GATE) && !meterMuted;
      const heights = micBarHeights(smoothed, now, meterActive);
      heights.forEach((height, index) => {
        const bar = barRefs.current[index];
        if (bar) bar.style.height = `${height.toFixed(1)}px`;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [asleep, demo, desk.callTalking, desk.micLive, desk.muted, desk.state.phase, view.badge.id, reaction?.fly, saver, settings.roamAvatar, settings.roamPinned, wakeClip]);

  useEffect(() => {
    document.title = APP_VISIBLE_NAME;
    document.documentElement.dataset.overlay = "panel";
    void bridge.appVersion().then(setVersion);
  }, [bridge]);

  useEffect(() => {
    void bridge.setAlwaysOnTop(settings.alwaysOnTop);
  }, [bridge, settings.alwaysOnTop]);

  useEffect(() => {
    // Compare as a plain string so the check does not depend on the exact phase union.
    const phase: string = desk.state.phase;
    const covered = phase === "waking" || phase === "calling" || phase === "transferring" || phase === "hanging-up";
    void bridge.setCallCover(covered && settings.stayAboveGrok);
  }, [bridge, desk.state.phase, settings.stayAboveGrok]);

  useEffect(() => {
    if (!picked) return;
    const clip = library.manifest.clips.find((item) => item.id === picked);
    const timer = window.setTimeout(() => setPicked(null), (clip?.durationMs ?? 4000) + 240);
    return () => window.clearTimeout(timer);
  }, [library.manifest.clips, picked]);

  useEffect(() => {
    const line = emoteLogLine(faceMark.current, face);
    if (!line) return;
    faceMark.current = face;
    bridge.deskLog(line);
  }, [bridge, face]);

  useEffect(() => {
    if (botMark.current === desk.state.botId) return;
    botMark.current = desk.state.botId;
    setPopping(true);
    bridge.deskLog(`avatar ${desk.state.botId} ${avatar.source}`);
    const timer = window.setTimeout(() => setPopping(false), 480);
    return () => window.clearTimeout(timer);
  }, [avatar.source, bridge, desk.state.botId]);

  // Fallback wave lasts 1800 ms. A get-up sequence holds the waking flag until its reaction ends (never cut at 1800 ms).
  useEffect(() => {
    if (wakeMode !== "clip") return;
    const timer = window.setTimeout(() => setWakeMode(null), 1800);
    return () => window.clearTimeout(timer);
  }, [wakeMode]);
  useEffect(() => {
    if (wakeMode === "seq" && !reaction) setWakeMode(null);
  }, [wakeMode, reaction]);

  // Doze clock: desk.heard alone is not activity. Only a new non-empty heard line counts.
  useEffect(() => {
    const line = desk.heardLine.trim();
    if (!line || line === heardLineMark.current) return;
    heardLineMark.current = line;
    const now = Date.now();
    micLiveSinceRef.current = desk.micLive ? now : null;
    if (!asleepRef.current && now - holdLogAt.current >= DOZE_HOLD_LOG_MS) {
      holdLogAt.current = now;
      bridge.deskLog(`doze hold reason=heard idleFor=${Math.round((now - activityRef.current) / 1000)}s`);
    }
    activityRef.current = now;
    if (!asleepRef.current) return;
    dozeWakeRef.current();
  }, [bridge, desk.heardLine, desk.micLive]);

  // Continuous mic-live time only counts as activity while backed by real level (see interval below).
  useEffect(() => {
    micLiveSinceRef.current = desk.micLive ? Date.now() : null;
  }, [desk.micLive]);

  useEffect(() => {
    const touch = () => {
      activityRef.current = Date.now();
    };
    window.addEventListener("pointerdown", touch, { passive: true });
    window.addEventListener("pointermove", touch, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("pointermove", touch);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      const phase = desk.state.phase;
      const level = desk.levelRef.current;
      const gate = sustainedAboveGate(levelSinceRef.current, level, SPEECH_GATE, now, DOZE_LEVEL_HOLD_MS);
      levelSinceRef.current = gate.since;
      // fix39: a mic final is activity too. It is a separate signal because setHeardLine is probe-only and drives the heard-line emote reactions.
      const micFinalAt = desk.lastMicFinalAtRef.current;
      if (micFinalAt > activityRef.current) {
        if (!asleepRef.current && now - holdLogAt.current >= DOZE_HOLD_LOG_MS) {
          holdLogAt.current = now;
          bridge.deskLog(`doze hold reason=heard idleFor=${Math.round((now - activityRef.current) / 1000)}s`);
        }
        activityRef.current = micFinalAt;
        if (asleepRef.current) {
          dozeWakeRef.current();
          return;
        }
      }
      const micSince = micLiveSinceRef.current;
      const micBacked = desk.micLive && level >= SPEECH_GATE && micSince !== null && now - micSince <= DOZE_MIC_LIVE_MAX_MS;
      const reason: DozeHoldReason | null = dozeHoldReason({ phase, deskStatus: desk.status, callMaybeLive: callLiveNowRef.current(), levelActive: gate.active, micBacked });
      if (reason) {
        if (!asleepRef.current && now - holdLogAt.current >= DOZE_HOLD_LOG_MS) {
          holdLogAt.current = now;
          bridge.deskLog(`doze hold reason=${reason} idleFor=${Math.round((now - activityRef.current) / 1000)}s`);
        }
        activityRef.current = now;
        if (asleepRef.current) dozeWakeRef.current();
        return;
      }
      if (dozeDue(activityRef.current, now, settings.dozeAfterSec, phase) && !asleepRef.current) {
        asleepRef.current = true;
        startTransitionRef.current("doze-sleep", false); // lie-down plays first; sleep loop only takes over after it ends
        setAsleep(true);
        bridge.deskLog("doze asleep");
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [bridge, desk.levelRef, desk.micLive, desk.state.phase, desk.status, settings.dozeAfterSec]);

  useEffect(() => {
    const line = desk.heardLine.trim();
    if (!line || line === heardReaction.current || desk.state.botId !== POPP_BOT_ID) return;
    heardReaction.current = line;
    const intent = localIntent(line);
    const intentKind = intent.type === "transfer" || intent.type === "hangup" ? intent.type : "none";
    if (intentKind === "none") {
      const cmd = matchEmoteCommand(line, Math.random, recentEmotesRef.current);
      if (cmd) {
        reactionAt.current = Date.now();
        const nextReaction = { clips: cmd.clips, index: 0, fly: cmd.fly };
        setReaction((current) => (current && current.clips[current.index] === "get-up" ? current : nextReaction));
        bridge.deskLog(`emote command ${cmd.clips.join(" ")}`);
        cmd.clips.forEach((id) => { rememberEmote(id); logEmotePlay(id, "command"); });
        return;
      }
    }
    const gated = gateReaction({
      line,
      source: "jamie",
      intent: intentKind,
      now: Date.now(),
      lastAt: reactionAt.current,
      cooldownSec: settingsRef.current.reactionCooldownSec ?? 18,
      recent: recentEmotesRef.current,
    });
    reactionAt.current = gated.lastAt;
    if (!gated.reaction) return;
    const nextReaction = { clips: gated.reaction.clips, index: 0, fly: gated.reaction.fly };
    // fix30: a phrase reaction must not cut a get-up (lying to standing) mid-way.
    setReaction((current) => (current && current.clips[current.index] === "get-up" ? current : nextReaction));
    bridge.deskLog(`reaction ${gated.reaction.clips.join(" ")}`);
    gated.reaction.clips.forEach((id) => { rememberEmote(id); logEmotePlay(id, "phrase"); });
  }, [bridge, desk.heardLine, desk.state.botId]);

  useEffect(() => {
    const previous: string = phaseWas.current;
    const next: string = desk.state.phase;
    phaseWas.current = desk.state.phase;
    if (desk.state.botId !== POPP_BOT_ID) return;
    // A wake or transfer job has just verified when the call lands in "calling" from that job's phase.
    const jobJustVerified = (previous === "waking" || previous === "transferring") && next === "calling";
    const landing = landingClip(statusOfPhase(previous), statusOfPhase(next), jobJustVerified);
    if (!landing) return;
    setReaction({ clips: [landing], index: 0, fly: false });
    bridge.deskLog(`reaction ${landing}`);
    logEmotePlay(landing, "event");
  }, [bridge, desk.state.botId, desk.state.phase]);

  useEffect(() => {
    if (!settings.funEmotes || asleep) return;
    const timer = window.setInterval(() => {
      if (desk.state.pose !== "idle") return;
      const fun = pickFunEmote(library.manifest.clips, Math.random, recentEmotesRef.current);
      if (fun) {
        rememberEmote(fun.id);
        setPicked(fun.id);
        logEmotePlay(fun.id, "idle");
      }
    }, FUN_EMOTE_MS);
    return () => window.clearInterval(timer);
  }, [asleep, desk.state.pose, library.manifest.clips, settings.funEmotes]);

  useEffect(() => {
    const openSettings = () => {
      setFocusKey(false);
      setSettingsOpen(true);
      setMenuOpen(false);
    };
    const openKey = () => {
      setFocusKey(true);
      setSettingsOpen(true);
      setMenuOpen(false);
    };
    const openEmotes = () => {
      setEmotesOpen(true);
      setMenuOpen(false);
    };
    const openAbout = () => {
      setAboutOpen(true);
      setMenuOpen(false);
    };
    const openScans = () => {
      setScansOpen(true);
      setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        openSettings();
      }
    };
    window.addEventListener("keydown", onKey);
    const stops = [
      bridge.onTraySettings(openSettings),
      bridge.onTrayKey(openKey),
      bridge.onTrayEmotes(openEmotes),
      bridge.onTrayAbout(openAbout),
      bridge.onTrayScans(openScans),
      bridge.onTrayPatch((partial) => onSettings({ ...settingsRef.current, ...partial })),
    ];
    return () => {
      window.removeEventListener("keydown", onKey);
      for (const stop of stops) stop();
    };
  }, [bridge]);

  async function patch(partial: Partial<Settings>) {
    const next = { ...settings, ...partial };
    onSettings(next);
    await bridge.saveSettings(next);
    if (partial.alwaysOnTop !== undefined) await bridge.setAlwaysOnTop(next.alwaysOnTop);
    if (partial.launchAtStartup !== undefined) await bridge.setLaunchAtStartup(next.launchAtStartup);
    await bridge.syncTray();
  }

  const menuOpenedAt = useRef(0);
  const closeMenus = () => {
    if (Date.now() - menuOpenedAt.current < 400) return;
    setMenuOpen(false);
    setContextAt(null);
  };

  useEffect(() => {
    if (!menuOpen && !contextAt && !emotesOpen && !aboutOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      setContextAt(null);
      setEmotesOpen(false);
      setAboutOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen, contextAt, emotesOpen, aboutOpen]);

  return (
    <main
      className="popbot-shell"
      data-pose={desk.state.pose}
      data-phase={desk.state.phase}
      data-emote={face}
      data-doze={asleep ? "asleep" : "awake"}
      data-avatar={view.avatarBotId}
      data-roam={settings.roamAvatar && !settings.roamPinned && !saver ? "on" : "off"}
      data-sleep={desk.state.botId === POPP_BOT_ID && demo !== "other" && (desk.muted || demo === "mute") ? "side" : "off"}
      onPointerDown={() => {
        activityRef.current = Date.now();
        if (!asleepRef.current) return;
        dozeWakeRef.current();
      }}
      style={{ ["--accent" as string]: shownBot?.accent || character.accent, ["--accent-2" as string]: shownBot?.accentSecondary || character.accentSecondary }}
    >
      <header className="popbot-titlebar">
        <button
          type="button"
          className="popbot-menu-btn"
          aria-label="Menu"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          title={menuOpen ? "Close menu (Esc)" : "Open menu"}
          data-testid="app-menu"
          onClick={() => {
            setContextAt(null);
            setMenuOpen((open) => !open);
          }}
        >
          <span />
          <span />
          <span />
        </button>
        <div
          className="popbot-drag"
          onContextMenu={(event) => {
            event.preventDefault();
          }}
        >
          <Emblem className="popp-portrait-mark" />
          <p className="popbot-word">{APP_VISIBLE_NAME}</p>
        </div>
        <div
          className="popbot-mic-control"
          ref={micControlRef}
          data-testid="mic-wave"
          data-talking={desk.micLive || demo === "listen" ? "true" : "false"}
          data-muted={desk.muted || demo === "mute" ? "true" : "false"}
          onPointerDown={() => void bridge.setPointerPassthrough(false)}
        >
          <span className="mic-bars" aria-hidden="true">
            {Array.from({ length: MIC_BAR_COUNT }, (_, index) => (
              <span
                key={index}
                ref={(node) => {
                  barRefs.current[index] = node;
                }}
              />
            ))}
          </span>
          <button
            type="button"
            className={`popbot-mute${desk.muted || demo === "mute" ? " is-muted" : ""}`}
            data-testid="mute"
            data-state={desk.muted || demo === "mute" ? "muted" : "open"}
            data-pending={desk.muteLabel ? "true" : undefined}
            aria-pressed={desk.muted || demo === "mute"}
            aria-label={muteTitle}
            title={muteTitle}
            onClick={() => desk.pressMute("toggle")}
          >
            {desk.muted || demo === "mute" ? <MutedMicIcon /> : <OpenMicIcon />}
          </button>
          {showEndCall ? (
            <button
              type="button"
              className="popbot-mute popbot-end-call"
              data-testid="end-call"
              aria-label="End call"
              title="End call"
              disabled={desk.endingCall}
              onClick={() => desk.endCall()}
            >
              <EndCallIcon />
            </button>
          ) : null}
        </div>
        <div className="popbot-window-controls">
          <button type="button" aria-label="Minimize" title="Minimize window" data-testid="minimize" onClick={() => void bridge.windowControl("minimize")}>
            –
          </button>
          <button type="button" aria-label="Maximize" title="Maximize or restore window" data-testid="maximize" onClick={() => void bridge.windowControl("maximize")}>
            □
          </button>
          <button type="button" className="is-close" aria-label="Close" title="Close window" data-testid="close-window" onClick={() => void bridge.windowControl("close")}>
            ×
          </button>
        </div>
      </header>
      {shownNotices.length ? (
        <div
          className="popbot-toasts"
          data-testid="desk-notices"
          style={{
            position: "absolute",
            top: 56,
            left: 0,
            right: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 6,
            pointerEvents: "none",
            zIndex: 20,
          }}
        >
          {shownNotices.map((notice) => (
            <p
              key={notice.id}
              className={`popbot-toast${notice.tone === "error" ? " popbot-error-pill" : ""}`}
              data-tone={notice.tone}
              data-testid={notice.tone === "error" ? "transfer-error" : "desk-notice"}
              role={notice.tone === "error" ? "alert" : "status"}
            >
              {notice.text}
            </p>
          ))}
        </div>
      ) : null}
      <section className="popbot-stage" onClick={closeMenus}>
        <RoomStage
          botId={stageBotId}
          badgeId={view.badge.id}
          clip={stageClip}
          speakingLevel={desk.micLive ? desk.levelRef.current : 0}
          talking={qaState?.talking ?? desk.callTalking}
          listening={desk.micLive && !isMuted}
        >
          <RoomProps
            visible={stageBotId === POPP_BOT_ID}
            actorX={actorPose.x}
            actorY={actorPose.y}
            sleeping={qaState?.sleeping ?? isSleep}
            ballPlayKey={ballPlayKey}
            actorClip={actorClipId}
            actorClipKey={actorClipKey}
            demoBallElapsedSec={demoBallElapsedSec}
            inCall={desk.status !== "idle"}
            paused={stageBusy}
            demoScene={demoScene}
            onCatClick={() => triggerCatMeow("click")}
            onCatPounce={() => triggerCatMeow("pounce")}
            onBallKick={triggerBallKick}
            onCatLog={(line) => bridge.deskLog(line)}
          />
          {showPoppVideo ? (
            <LivingActor
              active={stageBotId === POPP_BOT_ID}
              sleeping={qaState?.sleeping ?? isSleep}
              talking={qaState?.talking ?? desk.callTalking}
              listening={desk.micLive && !isMuted}
              speechLevel={desk.micLive ? desk.levelRef.current : 0}
              levelRef={desk.levelRef}
              clipKey={stageClip}
              flipActive={flipActive}
              kickActive={kickActive}
              demoElevation={demoScene === "hop" ? 0.85 : undefined}
              lifeBusy={stageBusy || (callLive && desk.micLive && !isMuted)}
              callLive={callLive}
              lifeDemo={lifeDemo}
              lifeDemoRun={qaState?.routine ?? lifeDemoRun}
              wanderPaused={demoScene !== undefined || lifeDemo !== undefined || lifeDemoRun !== undefined}
              onPoseChange={setActorPose}
              onTravelClip={(clip) => {
                setTravelClip(clip);
                if (clip) bridge.deskLog(`travel clip ${clip}`);
              }}
              waking={wakeClip || desk.state.phase === "waking"}
              onLog={(line) => bridge.deskLog(line)}
            >
              <div
                className={`popbot-native-emote${isSleep ? " is-sleep" : ""}`}
                data-frame="none"
                data-testid="avatar-popp"
                data-pose={isSleep ? "sleep" : "stand"}
                data-clip={isSleep ? "sleep" : stageClip}
                data-media="video"
                data-travel={travelOn ? (travelClip ?? "none") : "none"}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  menuOpenedAt.current = Date.now();
                  setMenuOpen(false);
                  const width = 300;
                  const height = 360;
                  const x = Math.max(12, Math.min(event.clientX, window.innerWidth - width - 12));
                  const maxY = Math.min(window.innerHeight - height - 12, window.innerHeight - height - 150);
                  const y = Math.max(64, Math.min(event.clientY, maxY));
                  setContextAt({ x, y });
                }}
              >
                <EmotePlayer
                  clip={shownClip}
                  fallback={idleFallbackClip}
                  clipId={isSleep ? "sleep" : stageClip}
                  label={APP_VISIBLE_NAME}
                  volume={settings.voiceVolume}
                  onEnded={() => {
                    if (rollShown) {
                      finishRoll();
                      return;
                    }
                    setReaction((current) => {
                      if (!current) return null;
                      if (current.index + 1 < current.clips.length) return { ...current, index: current.index + 1 };
                      return null;
                    });
                    setPicked(null);
                  }}
                  onLog={(line) => bridge.deskLog(line)}
                />
              </div>
            </LivingActor>
          ) : (
            <div className="popbot-gif-stage" {...logoPortrait.stageProps} data-frame="none" data-testid="avatar-other" data-bot={stageBotId} data-pop={popping ? "1" : "0"}>
              <div className="holo-screen" data-testid="holo-screen">
                <div className="holo-screen-frame">
                  <div className="portrait-swap" data-testid="portrait-swap" data-shown={stageBotId}>
                  {swap.prev ? <img key={swap.prev.src} className="secretary-portrait" src={swap.prev.src} alt="" aria-hidden="true" /> : null}
                  <img
                    key={swap.cur.src}
                    className={`secretary-portrait${swap.fading ? " is-fade-in" : ""}`}
                    src={swap.cur.src}
                    alt={shownBot?.name ?? name}
                    ref={(el) => {
                      if (el && el.complete && el.naturalWidth > 0 && el.dataset.nwLogged !== "1") {
                        el.dataset.nwLogged = "1";
                        bridge.deskLog(`avatar image ${stageBotId} naturalWidth=${el.naturalWidth}`);
                      }
                    }}
                    onLoad={(e) => {
                      bridge.deskLog(`avatar image ${stageBotId} naturalWidth=${e.currentTarget.naturalWidth}`);
                    }}
                    onError={(e) => {
                      const img = e.currentTarget;
                      bridge.deskLog(`avatar load failed ${stageBotId} ${img.src}`);
                      if (img.dataset.fallback === "1") return;
                      img.dataset.fallback = "1";
                      const assetSrc = `/assets/characters/${stageBotId}/avatar.jpg`;
                      img.src = img.src.endsWith(assetSrc) ? PORTRAITS[POPP_BOT_ID] ?? monogramUrl(name, accent) : assetSrc;
                    }}
                  />
                  </div>
                  <div className="holo-scanline" aria-hidden="true" />
                </div>
                <div className="holo-reflection" aria-hidden="true" />
                <div className="holo-shadow" aria-hidden="true" />
              </div>
            </div>
          )}
        </RoomStage>
        <StatusPill id={view.badge.id} label={view.badge.label} />
        {view.caption ? (
          <p className="popbot-caption" data-testid="transfer-caption" aria-live="polite">
            {view.caption}
          </p>
        ) : null}
      </section>
      <MessagePanel messages={messages} />
      {menuOpen || contextAt || emotesOpen || aboutOpen
        ? createPortal(
            <div className="popbot-overlay-root">
              {emotesOpen || aboutOpen ? (
                <button
                  type="button"
                  className="popbot-backdrop"
                  aria-label="Close"
                  onClick={() => {
                    setEmotesOpen(false);
                    setAboutOpen(false);
                  }}
                />
              ) : null}
              {menuOpen ? (
                <AppMenu
                  settings={settings}
                  onSettings={() => {
                    setFocusKey(false);
                    setSettingsOpen(true);
                    setMenuOpen(false);
                  }}
                  onKey={() => {
                    setFocusKey(true);
                    setSettingsOpen(true);
                    setMenuOpen(false);
                  }}
                  onEmotes={() => {
                    setEmotesOpen(true);
                    setMenuOpen(false);
                  }}
                  onAbout={() => {
                    setAboutOpen(true);
                    setMenuOpen(false);
                  }}
                  onScans={() => {
                    setScansOpen(true);
                    setMenuOpen(false);
                  }}
                  onPatch={(partial) => void patch(partial)}
                  onQuit={() => void bridge.quit()}
                />
              ) : null}
              {contextAt ? (
                <div className="popbot-menu is-context" style={{ left: contextAt.x, top: contextAt.y }} role="menu" data-testid="avatar-menu">
                  <MenuList
                    settings={settings}
                    onSettings={() => {
                      setFocusKey(false);
                      setSettingsOpen(true);
                      setContextAt(null);
                    }}
                    onKey={() => {
                      setFocusKey(true);
                      setSettingsOpen(true);
                      setContextAt(null);
                    }}
                    onEmotes={() => {
                      setEmotesOpen(true);
                      setContextAt(null);
                    }}
                    onAbout={() => {
                      setAboutOpen(true);
                      setContextAt(null);
                    }}
                    onScans={() => {
                      setScansOpen(true);
                      setContextAt(null);
                    }}
                    onPatch={(partial) => {
                      void patch(partial);
                      setContextAt(null);
                    }}
                    onQuit={() => void bridge.quit()}
                  />
                </div>
              ) : null}
              {emotesOpen ? (
                <EmotePicker
                  clips={library.manifest.clips}
                  urls={library.urls}
                  poster={popbotClip.poster}
                  onPick={(id) => {
                    setPicked(id);
                    setEmotesOpen(false);
                  }}
                  onClose={() => setEmotesOpen(false)}
                />
              ) : null}
              {aboutOpen ? (
                <div className="popbot-sheet is-about" role="dialog" aria-label="About" data-testid="about">
                  <Emblem className="popp-portrait-about" />
                  <p className="popbot-kicker">About</p>
                  <h2>{APP_VISIBLE_NAME}</h2>
                  <p>Version {version || "2.5.0"}</p>
                  <p className="popbot-note">{APP_VISIBLE_NAME} listens and drives voice calls in the Grok Bot app. This window does not speak.</p>
                  <button type="button" className="popbot-action" onClick={() => setAboutOpen(false)}>
                    Close
                  </button>
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
      <ScanDialog open={scansOpen} onOpenChange={setScansOpen} />
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={(open) => {
          setSettingsOpen(open);
          if (!open) setFocusKey(false);
        }}
        character={character}
        settings={settings}
        onSettings={onSettings}
        onChanged={() => undefined}
        onClear={() => undefined}
        onTestVoice={() => undefined}
        focusKey={focusKey}
      />
    </main>
  );
}

function AppMenu(props: MenuProps) {
  const menuRef = useRef<HTMLElement>(null);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('button[role^="menuitem"]')?.focus();
  }, []);

  const handleKeyDown = (event: { key: string; preventDefault: () => void; currentTarget: HTMLElement }) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]'));
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const last = items.length - 1;
    let next = 0;
    if (event.key === "End") next = last;
    else if (event.key === "ArrowDown") next = current >= last ? 0 : current + 1;
    else if (event.key === "ArrowUp") next = current <= 0 ? last : current - 1;
    items[next].focus();
  };

  return (
    <nav ref={menuRef} className="popbot-menu" role="menu" data-testid="app-menu-panel" onKeyDown={handleKeyDown}>
      <MenuList {...props} />
    </nav>
  );
}

interface MenuProps {
  settings: Settings;
  onSettings: () => void;
  onKey: () => void;
  onEmotes: () => void;
  onAbout: () => void;
  onScans: () => void;
  onPatch: (partial: Partial<Settings>) => void;
  onQuit: () => void;
}

function MenuList({ settings, onSettings, onKey, onEmotes, onAbout, onScans, onPatch, onQuit }: MenuProps) {
  return (
    <>
      <button type="button" role="menuitem" title="Open settings" onClick={onSettings}>
        <MenuIcon name="settings" />
        <span>Settings</span>
      </button>
      <button type="button" role="menuitem" data-testid="menu-scans" title="Open scans" onClick={onScans}>
        <MenuIcon name="scans" />
        <span>Scans</span>
      </button>
      <button type="button" role="menuitem" data-testid="menu-key" title="Set or change your xAI API key" onClick={onKey}>
        <MenuIcon name="key" />
        <span>xAI key</span>
      </button>
      <button type="button" role="menuitem" data-testid="menu-emotes" title="Browse and preview emotes" onClick={onEmotes}>
        <MenuIcon name="emotes" />
        <span>Emotes</span>
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.alwaysOnTop} title="Keep this window above other windows" onClick={() => onPatch({ alwaysOnTop: !settings.alwaysOnTop })}>
        <MenuIcon name="pin" />
        <span>Always on top</span>
        <Switch on={settings.alwaysOnTop} />
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.stayAboveGrok} title="Keep Popp Bot above Grok Bot" onClick={() => onPatch({ stayAboveGrok: !settings.stayAboveGrok })}>
        <MenuIcon name="pin" />
        <span>Keep Popp Bot above Grok Bot</span>
        <Switch on={settings.stayAboveGrok} />
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.launchAtStartup} title="Launch Popp Bot when Windows starts" onClick={() => onPatch({ launchAtStartup: !settings.launchAtStartup })}>
        <MenuIcon name="windows" />
        <span>Start with Windows</span>
        <Switch on={settings.launchAtStartup} />
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.funEmotes} title="Occasionally play a random fun emote while idle" onClick={() => onPatch({ funEmotes: !settings.funEmotes })}>
        <MenuIcon name="spark" />
        <span>Random fun emote while idle</span>
        <Switch on={settings.funEmotes} />
      </button>
      <button type="button" role="menuitemcheckbox" data-testid="menu-cat-meow" aria-checked={settings.catMeow !== false} title="Play a soft robotic meow when the cat pounces or is clicked" onClick={() => onPatch({ catMeow: settings.catMeow === false })}>
        <MenuIcon name="cat" />
        <span>Robot cat meow</span>
        <Switch on={settings.catMeow !== false} />
      </button>
      <button type="button" role="menuitem" data-testid="menu-about" title="About Popp Bot" onClick={onAbout}>
        <MenuIcon name="about" />
        <span>About</span>
      </button>
      <button type="button" role="menuitem" className="is-quit" title="Quit Popp Bot" onClick={onQuit}>
        <MenuIcon name="quit" />
        <span>Quit</span>
      </button>
    </>
  );
}

function Switch({ on }: { on: boolean }) {
  return (
    <span className="popbot-switch" data-on={on ? "true" : "false"}>
      <span />
    </span>
  );
}

function MenuIcon({ name }: { name: "settings" | "scans" | "key" | "emotes" | "pin" | "windows" | "spark" | "about" | "quit" | "cat" }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (name === "settings") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />
      </svg>
    );
  }
  if (name === "scans") {
    return (
      <svg {...common}>
        <circle cx="11" cy="11" r="6" />
        <path d="M16 16l4 4M8 11h6M11 8v6" />
      </svg>
    );
  }
  if (name === "key") {
    return (
      <svg {...common}>
        <circle cx="8" cy="14" r="3.2" />
        <path d="M11 14h10l-2 2M17 14l2-2" />
      </svg>
    );
  }
  if (name === "emotes") {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    );
  }
  if (name === "pin") {
    return (
      <svg {...common}>
        <path d="M9 4h6l-1 6h3l-7 10 1.2-6H8L9 4z" />
      </svg>
    );
  }
  if (name === "windows") {
    return (
      <svg {...common}>
        <rect x="4" y="5" width="16" height="12" rx="1.5" />
        <path d="M4 9h16" />
      </svg>
    );
  }
  if (name === "spark") {
    return (
      <svg {...common}>
        <path d="M12 3l1.4 5.2L18 10l-4.6 1.8L12 17l-1.4-5.2L6 10l4.6-1.8L12 3zM18 15l.6 2 2 .6-2 .6-.6 2-.6-2-2-.6 2-.6.6-2z" />
      </svg>
    );
  }
  if (name === "about") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 11v5M12 8h.01" />
      </svg>
    );
  }
  if (name === "cat") {
    return (
      <svg {...common}>
        <path d="M5 18V7l3.6 3h4.8L17 7v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
        <path d="M9 14h.01M13 14h.01M20 10a3.4 3.4 0 0 1 0 5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function MicGlyph({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" shapeRendering="geometricPrecision">
      <rect x="9.15" y="2.3" width="5.7" height="10.4" rx="2.85" fill="currentColor" />
      <path d="M6.15 8.3v1.7a5.85 5.85 0 0 0 11.7 0V8.3" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
      <path d="M12 16.1v3.3" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
      {muted ? (
        <>
          <path d="M5.2 5.2 18.8 18.8" stroke="#041018" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M5.2 5.2 18.8 18.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </>
      ) : null}
    </svg>
  );
}

function EndCallIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" shapeRendering="geometricPrecision">
      <path
        d="M3.2 14.3c0-1 .5-1.7 1.4-2.1 4.7-2.3 10.1-2.3 14.8 0 .9.4 1.4 1.1 1.4 2.1v1.6c0 .6-.5 1-1 .9l-3.2-.6c-.5-.1-.8-.5-.8-1v-1.4c-2.1-.7-4.5-.7-6.6 0v1.4c0 .5-.3.9-.8 1l-3.2.6c-.6.1-1-.3-1-.9v-1.6z"
        fill="currentColor"
      />
    </svg>
  );
}

function OpenMicIcon() {
  return <MicGlyph muted={false} />;
}

function MutedMicIcon() {
  return <MicGlyph muted={true} />;
}
