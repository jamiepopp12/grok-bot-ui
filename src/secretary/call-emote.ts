import type { GrokCallStatus } from "./call-signals";

/**
 * What Popp Bot can see during a Grok Bot call:
 * - UI Automation: Hang up / End call means the call is live, Start voice chat means it is idle,
 *   and a Connecting progress bar means the call is still coming up.
 * - Speaker meter: the Windows session named "Grok Bot", or the default render meter when that
 *   session is missing. That is the bot talking, not the microphone.
 * - Microphone level: Jamie talking. It keeps running through a transfer and through sleep.
 * - Words: reactions use the line Popp Bot heard from Jamie. His own spoken lines are ignored.
 */
export type CallFace =
  | "idle"
  | "listening"
  | "talking"
  | "thinking"
  | "laugh"
  | "surprised"
  | "confused"
  | "excited"
  | "happy"
  | "wave"
  | "sleep"
  | "hero-powerup"
  | "hero-blast"
  | "hero-hover"
  | "hero-landing"
  | "victory-celebrate"
  | "fist-pump"
  | "hype-jump"
  | "thumbsup"
  | "salute"
  | "flex"
  | "cool-pose"
  | "dance-groove"
  | "dance-robot"
  | "dance-shuffle"
  | "dance-spin";

export interface Reaction {
  clips: string[];
  fly: boolean;
}

export const REACTION_COOLDOWN_DEFAULT_SEC = 18;

const DANCE = ["dance-groove", "dance-robot", "dance-shuffle", "dance-spin"];
const WIN = ["victory-celebrate", "fist-pump"];

interface PhraseGroup {
  phrases: string[];
  clips?: string[];
  pick?: string[];
  fly?: boolean;
}

/** Listed order is the priority. Longer phrases inside a group are tried first. */
const GROUPS: PhraseGroup[] = [
  { phrases: ["just do it", "make it happen", "handle it", "let's go", "on it"], clips: ["hero-powerup", "hero-blast"] },
  { phrases: ["fast", "quick", "hurry", "asap", "rush", "speed"], clips: ["hero-hover"], fly: true },
  { phrases: ["nailed it", "done", "finished", "perfect", "shipped", "sold"], pick: WIN },
  { phrases: ["money", "profit", "sale", "order", "offer", "paid"], clips: ["hype-jump"] },
  { phrases: ["thank you", "good job", "thanks", "nice"], clips: ["thumbsup"] },
  { phrases: ["morning", "hi", "hey", "bye", "later"], clips: ["wave"] },
  { phrases: ["yes sir", "copy that", "will do", "roger"], clips: ["salute"] },
  { phrases: ["strong", "beast", "power", "tough"], clips: ["flex"] },
  { phrases: ["chill", "relax", "cool", "easy"], clips: ["cool-pose"] },
  { phrases: ["christmas", "celebrate", "party", "music", "dance"], pick: DANCE },
  { phrases: ["haha", "lol", "funny", "laughing", "laugh"], clips: ["laugh"] },
  { phrases: ["no way", "oh my", "wow", "whoa", "surprised"], clips: ["surprised"] },
  { phrases: ["don't get it", "do not get it", "confused", "huh"], clips: ["confused"] },
  { phrases: ["excited", "awesome", "yes"], clips: ["excited"] },
  { phrases: ["love it", "happy", "great"], clips: ["happy"] },
];

const NEAREST: Record<string, string[]> = {
  "hero-powerup": ["hero-blast", "excited"],
  "hero-blast": ["hero-powerup", "excited"],
  "hero-hover": ["hype-jump", "excited"],
  "hero-landing": ["hype-jump", "idle"],
  "victory-celebrate": ["fist-pump", "happy"],
  "fist-pump": ["victory-celebrate", "happy"],
  "hype-jump": ["excited", "happy"],
  thumbsup: ["wave", "happy"],
  salute: ["thumbsup", "wave"],
  flex: ["fist-pump", "excited"],
  "cool-pose": ["idle", "wave"],
  "dance-groove": ["dance-robot", "dance-shuffle", "happy"],
  "dance-robot": ["dance-groove", "dance-shuffle", "happy"],
  "dance-shuffle": ["dance-groove", "dance-spin", "happy"],
  "dance-spin": ["dance-shuffle", "dance-groove", "happy"],
};

function tokens(line: string): string[] {
  return line
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function hasPhrase(words: string[], phrase: string): boolean {
  const parts = tokens(phrase);
  if (!parts.length || parts.length > words.length) return false;
  for (let start = 0; start <= words.length - parts.length; start += 1) {
    if (parts.every((part, index) => words[start + index] === part)) return true;
  }
  return false;
}

function orderedPhrases(phrases: string[]): string[] {
  return phrases
    .map((phrase, index) => ({ phrase, index, length: tokens(phrase).length }))
    .sort((a, b) => b.length - a.length || a.index - b.index)
    .map((row) => row.phrase);
}

/** One reaction for the line. Whole words only, and a longer phrase beats a shorter one in the same group. */
export function reactionFromLine(line: string, random: () => number = Math.random): Reaction | null {
  const words = tokens(line);
  if (!words.length) return null;
  for (const group of GROUPS) {
    for (const phrase of orderedPhrases(group.phrases)) {
      if (!hasPhrase(words, phrase)) continue;
      if (group.pick?.length) {
        const index = Math.min(group.pick.length - 1, Math.floor(random() * group.pick.length));
        return { clips: [group.pick[index] ?? group.pick[0]], fly: false };
      }
      return { clips: [...(group.clips ?? [])], fly: group.fly === true };
    }
  }
  return null;
}

/** Use the clip when it exists. Otherwise the nearest shipped clip, then idle. */
export function clipOrNearest(id: string, existing: Set<string>): { id: string; remapped: boolean } {
  if (existing.has(id)) return { id, remapped: false };
  for (const candidate of NEAREST[id] ?? []) {
    if (existing.has(candidate)) return { id: candidate, remapped: true };
  }
  return { id: existing.has("idle") ? "idle" : id, remapped: true };
}

export function reactionAllowed(now: number, lastAt: number | null, cooldownSec: number): boolean {
  if (lastAt == null) return true;
  const sec = Math.min(20, Math.max(15, cooldownSec));
  return now - lastAt >= sec * 1000;
}

export function gateReaction(input: {
  line: string;
  source: "jamie" | "popp";
  intent: "none" | "transfer" | "hangup";
  now: number;
  lastAt: number | null;
  cooldownSec: number;
  random?: () => number;
}): { reaction: Reaction | null; lastAt: number | null; blocked: "self" | "transfer" | "cooldown" | null } {
  if (input.source !== "jamie") return { reaction: null, lastAt: input.lastAt, blocked: "self" };
  if (input.intent === "transfer" || input.intent === "hangup") {
    return { reaction: null, lastAt: input.lastAt, blocked: "transfer" };
  }
  const reaction = reactionFromLine(input.line, input.random);
  if (!reaction) return { reaction: null, lastAt: input.lastAt, blocked: null };
  if (!reactionAllowed(input.now, input.lastAt, input.cooldownSec)) {
    return { reaction: null, lastAt: input.lastAt, blocked: "cooldown" };
  }
  return { reaction, lastAt: input.now, blocked: null };
}

/**
 * Play the landing only when a transfer/wake job has just verified and the call is not idle.
 * The previous status is accepted for callers but does not widen the rule.
 */
export function landingClip(
  _prevStatus: GrokCallStatus,
  nextStatus: GrokCallStatus,
  jobJustVerified: boolean,
): CallFace | null {
  if (jobJustVerified && nextStatus !== "idle") return "hero-landing";
  return null;
}

/**
 * The base face for the desk when no reaction or picked emote is playing.
 * Same rules as deriveDeskView in presence.ts: a job or a connecting call is "thinking",
 * dozing is "sleep", a live call shows who is talking, and an idle desk shows the mic.
 * Reactions come from gateReaction, so the `line` field is accepted but not used here.
 */
export function faceForCall(input: {
  phase: string;
  connecting: boolean;
  grokTalking: boolean;
  micTalking: boolean;
  line?: string;
  dozing: boolean;
}): CallFace {
  const { phase } = input;
  if (phase === "waking" || phase === "transferring" || phase === "hanging-up") return "thinking";
  if (input.connecting) return "thinking";
  if (input.dozing) return "sleep";
  if (phase === "calling") return input.grokTalking ? "talking" : "listening";
  return input.micTalking ? "listening" : "idle";
}

export interface MicHypeState {
  since: number | null;
  previous: number;
}

export function stepMicHype(state: MicHypeState, level: number, now: number): { state: MicHypeState; clip: "hype-jump" | null } {
  const delta = Math.abs(level - state.previous);
  const loudFast = level >= 0.55 && (delta >= 0.08 || level >= 0.75);
  const calm = level < 0.2;
  if (calm || !loudFast) return { state: { since: null, previous: level }, clip: null };
  const since = state.since ?? now;
  if (now - since >= 2_000) return { state: { since: null, previous: level }, clip: "hype-jump" };
  return { state: { since, previous: level }, clip: null };
}

/** A reaction hands back to the same place. The body clip does not change for the mouth. */
export function settledHandoff(pose: { x: number; y: number; scale: number }): { x: number; y: number; scale: number } {
  return { x: pose.x, y: pose.y, scale: pose.scale };
}

/**
 * Listening and talking stay on the idle body.
 * Jamie's voice is the mic wave. Popp Bot's voice is the mouth. The body clip does not swap.
 * While a call is live or muted, "listening" uses the listening body clip. Idle keeps the idle body.
 */
export function bodyEmote(face: string, status?: import("./call-signals").GrokCallStatus): string {
  if (face === "listening") return status === "live" || status === "muted" ? "listening" : "idle";
  return face;
}
