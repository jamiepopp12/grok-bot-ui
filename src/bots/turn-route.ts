import { decideTransfer } from "./desk-route";
import { poppAddress } from "./handoff";
import { parseListenCommand } from "./listen";
import { parseDictate } from "./dictate";
import { parsePhraseCommand, type PhraseCommand } from "./personality";
import { isStandaloneHangup } from "./phrases";
import type { WakeTune } from "./popp-wake";

/**
 * What one utterance does. This returns immediately. Nothing here waits on a
 * timer, a speaker embedding, or the model.
 */
export type TurnPlan =
  | { type: "ignore" }
  | { type: "hangup" }
  | { type: "ack" }
  | { type: "talk"; text: string }
  | { type: "transfer"; botId: string; name: string }
  | { type: "confirm"; botId: string; name: string }
  | { type: "sleep" }
  | { type: "keep" }
  | { type: "phrase"; command: PhraseCommand }
  | { type: "dictate"; botId: string; botName: string; text: string };

export function planUtterance(
  transcript: string,
  ctx: {
    onCall: boolean;
    asleep: boolean;
    producingAudio?: boolean;
    tune?: WakeTune;
    pending?: { id: string; name: string } | null;
  },
): TurnPlan {
  if (ctx.onCall && ctx.producingAudio) return { type: "ignore" };
  if (ctx.onCall) {
    if (isStandaloneHangup(transcript)) return { type: "hangup" };
    return { type: "ignore" };
  }
  const phrase = parsePhraseCommand(transcript);
  if (phrase) return { type: "phrase", command: phrase };
  const listen = parseListenCommand(transcript);
  if (listen?.type === "sleep") return { type: "sleep" };
  if (listen?.type === "keep") return { type: "keep" };
  const dictated = parseDictate(transcript);
  if (dictated) return { type: "dictate", botId: dictated.bot.id, botName: dictated.bot.name, text: dictated.body };
  const addressed = poppAddress(transcript, ctx.tune);
  const transferSource = addressed.matched && addressed.remainder ? addressed.remainder : transcript;
  const transfer =
    transferHit(transferSource, ctx.pending) ?? (addressed.matched ? transferHit(transcript, ctx.pending) : null);
  if (transfer) return transfer;
  if (addressed.matched && !addressed.remainder) return { type: "ack" };
  if (addressed.matched && addressed.remainder) return { type: "talk", text: addressed.remainder };
  if (!ctx.asleep && transcript.trim()) return { type: "talk", text: transcript.trim() };
  return { type: "ignore" };
}

function transferHit(
  transcript: string,
  pending?: { id: string; name: string } | null,
): { type: "transfer"; botId: string; name: string } | { type: "confirm"; botId: string; name: string } | null {
  const decision = decideTransfer(transcript, { pending });
  if (decision.kind === "transfer" || decision.kind === "yes") {
    return { type: "transfer", botId: decision.botId, name: decision.name };
  }
  if (decision.kind === "confirm") return { type: "confirm", botId: decision.botId, name: decision.name };
  return null;
}

/** Local wait after a transcript before the model or a transfer. The 1.0.16 path waited on a speaker check. */
export const LOCAL_TURN_WAIT_MS = 0;

export interface ListenClock {
  awake: boolean;
  lastSpeechAt: number;
}

export function touchListen(clock: ListenClock, now: number, heard: boolean): ListenClock {
  if (!heard) {
    if (!clock.awake) return clock;
    return clock;
  }
  return { awake: true, lastSpeechAt: now };
}

export function listenExpired(clock: ListenClock, now: number, windowMs = 60_000): boolean {
  if (!clock.awake) return false;
  return now - clock.lastSpeechAt >= windowMs;
}
