import { POPP_BOT_ID } from "../bots/handoff";
import { BOTS } from "../bots/map";
import type { CallVisual } from "./buttons";
import type { Intent } from "./intent";
import type { OverlayPose } from "./pose";
import { sidebarQueries, type SidebarBot } from "./sidebar";
import { HANDOFF_MS } from "./grok-window";
import { DEFAULT_SILENCE_SEC, stepSilence } from "./silence";

export type SecretaryPhase = "idle" | "waking" | "calling" | "transferring" | "hanging-up";

export type SecretaryAction =
  | { type: "focus" }
  | { type: "select-sidebar"; queries: string[] }
  | { type: "start-voice-chat" }
  | { type: "hang-up" }
  | { type: "set-avatar"; botId: string };

export interface SecretaryState {
  phase: SecretaryPhase;
  botId: string;
  pose: OverlayPose;
  quietSince: number | null;
  hangupIn: number | null;
  /** Ignore a still-live call until this time. The transfer has not hung up yet. */
  handoffUntil: number | null;
  /** First idle poll. The avatar stays until this has been idle for 2s. */
  idleSince: number | null;
  /** Actions produced by the latest event. The driver runs them once. */
  actions: SecretaryAction[];
}

export type SecretaryEvent =
  | { type: "wake" }
  | { type: "intent"; intent: Intent }
  | { type: "observe"; call: CallVisual; micSpeech: boolean; callAudio: boolean; liveBotId?: string }
  | { type: "failed" }
  /** Test hook only. The main process forwards it when POPP_TRANSFER_PROBE=1. */
  | { type: "probe-call" };

export interface SecretaryOptions {
  timeoutSec?: number;
}

export function createSecretary(): SecretaryState {
  return {
    phase: "idle",
    botId: POPP_BOT_ID,
    pose: "idle",
    quietSince: null,
    hangupIn: null,
    handoffUntil: null,
    idleSince: null,
    actions: [],
  };
}

function queriesFor(botId: string, botName = ""): string[] {
  const bot = BOTS.find((item) => item.id === botId);
  const source: SidebarBot = bot ?? { id: botId, name: botName || botId, aliases: [] };
  return sidebarQueries(source);
}

function cleared(state: SecretaryState, patch: Partial<SecretaryState>): SecretaryState {
  return { ...state, hangupIn: null, actions: [], ...patch };
}

function idleDesk(): SecretaryState {
  return createSecretary();
}

function enterCalling(state: SecretaryState, event: Extract<SecretaryEvent, { type: "observe" }>, now: number, timeoutSec: number): SecretaryState {
  const active = event.micSpeech || event.callAudio;
  const clock = stepSilence(active ? null : (state.phase === "calling" ? state.quietSince : null), now, active, timeoutSec);
  if (clock.hangup) {
    return cleared(state, {
      phase: "hanging-up",
      pose: "idle",
      quietSince: clock.quietSince,
      actions: [{ type: "hang-up" }],
    });
  }
  return cleared(state, {
    phase: "calling",
    pose: event.callAudio ? "talking" : "listening",
    quietSince: clock.quietSince,
    hangupIn: clock.hangupIn,
  });
}

export function reduceSecretary(state: SecretaryState, event: SecretaryEvent, now: number, options: SecretaryOptions = {}): SecretaryState {
  const timeoutSec = options.timeoutSec ?? DEFAULT_SILENCE_SEC;
  if (event.type === "failed") {
    if (state.phase === "idle") return cleared(state, { actions: [] });
    return idleDesk();
  }
  if (event.type === "probe-call") {
    if (state.phase !== "idle") return cleared(state, { actions: [] });
    return cleared(state, { phase: "calling", pose: "listening", quietSince: null, actions: [] });
  }
  if (event.type === "wake") {
    if (state.phase !== "idle") return cleared(state, { actions: [] });
    return cleared(state, {
      phase: "waking",
      botId: POPP_BOT_ID,
      pose: "connecting",
      quietSince: null,
      actions: [
        { type: "focus" },
        { type: "select-sidebar", queries: queriesFor(POPP_BOT_ID, "Popp Bot") },
        { type: "start-voice-chat" },
      ],
    });
  }
  if (event.type === "intent") {
    if (state.phase !== "calling") return cleared(state, { actions: [] });
    if (event.intent.type === "none") return cleared(state, { actions: [] });
    if (event.intent.type === "hangup") {
      return cleared(state, { phase: "hanging-up", pose: "idle", actions: [{ type: "hang-up" }] });
    }
    if (event.intent.botId === state.botId) return cleared(state, { actions: [] });
    return cleared(state, {
      phase: "transferring",
      botId: event.intent.botId,
      pose: "connecting",
      quietSince: null,
      handoffUntil: now + HANDOFF_MS,
      actions: [
        { type: "hang-up" },
        { type: "select-sidebar", queries: queriesFor(event.intent.botId, event.intent.botName) },
        { type: "start-voice-chat" },
        { type: "set-avatar", botId: event.intent.botId },
      ],
    });
  }
  if (state.phase === "waking" || state.phase === "transferring") {
    if (event.call === "live") {
      if (state.phase === "transferring" && state.handoffUntil != null && now < state.handoffUntil) return cleared(state, { actions: [] });
      const botId = state.phase === "waking" ? POPP_BOT_ID : event.liveBotId || state.botId;
      return enterCalling({ ...state, quietSince: null, handoffUntil: null, idleSince: null, botId }, event, now, timeoutSec);
    }
    if (event.call === "connecting") return cleared(state, { pose: "connecting" });
    return cleared(state, { actions: [] });
  }
  if (state.phase === "calling") {
    if (event.call === "connecting") return cleared(state, { pose: "connecting", quietSince: null });
    if (event.call === "idle") {
      const since = state.idleSince ?? now;
      if (now - since < 2000) return cleared(state, { idleSince: since, actions: [] });
      return idleDesk();
    }
    if (event.call !== "live") return cleared(state, { idleSince: null, actions: [] });
    return enterCalling({ ...state, idleSince: null, botId: event.liveBotId || state.botId }, event, now, timeoutSec);
  }
  if (state.phase === "hanging-up") {
    if (event.call === "idle" || event.call === "unknown") return idleDesk();
    return cleared(state, { actions: [] });
  }
  return cleared(state, { actions: [] });
}
