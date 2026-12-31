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
const DANCE_ALL = ["dance-groove", "dance-robot", "dance-shuffle", "dance-spin", "dance-floss"];
const WIN = ["victory-celebrate", "fist-pump"];
const WIN_ALL = ["victory-celebrate", "fist-pump", "victory-pump"];
const GREET = ["wave", "holo-wave", "patrol-wave"];
const CHILL = ["cool-pose", "drink-coffee", "stroll-drink"];
const EXCITED = ["excited", "hype-jump", "backflip"];
const HAPPY = ["happy", "arm-swing", "thumbsup"];

interface PhraseGroup {
  phrases: string[];
  clips?: string[];
  pick?: string[];
  /** Expanded pool used when cycling during conversation (when recent history is non-empty). */
  cyclePool?: string[];
  fly?: boolean;
}

/** Listed order is the priority. Longer phrases inside a group are tried first. */
const GROUPS: PhraseGroup[] = [
  { phrases: ["just do it", "make it happen", "handle it", "let's go", "on it"], clips: ["hero-powerup", "hero-blast"] },
  { phrases: ["fast", "quick", "hurry", "asap", "rush", "speed"], clips: ["hero-hover"], fly: true },
  { phrases: ["nailed it", "done", "finished", "perfect", "shipped", "sold"], pick: WIN, cyclePool: WIN_ALL },
  { phrases: ["money", "profit", "sale", "order", "offer", "paid"], clips: ["hype-jump"] },
  { phrases: ["thank you", "good job", "thanks", "nice"], clips: ["thumbsup"] },
  { phrases: ["morning", "hi", "hey", "bye", "later"], clips: ["wave"], cyclePool: GREET },
  { phrases: ["yes sir", "copy that", "will do", "roger"], clips: ["salute"] },
  { phrases: ["strong", "beast", "power", "tough"], clips: ["flex"] },
  { phrases: ["chill", "relax", "cool", "easy"], clips: ["cool-pose"], cyclePool: CHILL },
  { phrases: ["christmas", "celebrate", "party", "music", "dance"], pick: DANCE, cyclePool: DANCE_ALL },
  { phrases: ["haha", "lol", "funny", "laughing", "laugh"], clips: ["laugh"] },
  { phrases: ["no way", "oh my", "wow", "whoa", "surprised"], clips: ["surprised"] },
  { phrases: ["don't get it", "do not get it", "confused", "huh"], clips: ["confused"] },
  { phrases: ["excited", "awesome", "yes"], clips: ["excited"], cyclePool: EXCITED },
  { phrases: ["love it", "happy", "great"], clips: ["happy"], cyclePool: HAPPY },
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

/** Pick from pool avoiding any clip in `recent` when alternatives exist. */
export function pickWithoutRecent(
  pool: readonly string[],
  recent: readonly string[] = [],
  random: () => number = Math.random,
): string {
  if (!pool.length) return "happy";
  const recentSet = new Set(recent);
  const fresh = pool.filter((id) => !recentSet.has(id));
  const candidates = fresh.length > 0 ? fresh : pool;
  const index = Math.min(candidates.length - 1, Math.floor(Math.max(0, Math.min(0.999999, random())) * candidates.length));
  return candidates[index] ?? candidates[0];
}

/** One reaction for the line. Whole words only, and a longer phrase beats a shorter one in the same group. */
export function reactionFromLine(
  line: string,
  random: () => number = Math.random,
  recent: readonly string[] = [],
): Reaction | null {
  const words = tokens(line);
  if (!words.length) return null;
  for (const group of GROUPS) {
    for (const phrase of orderedPhrases(group.phrases)) {
      if (!hasPhrase(words, phrase)) continue;
      if (recent.length > 0 && group.cyclePool?.length) {
        const chosen = pickWithoutRecent(group.cyclePool, recent, random);
        return { clips: [chosen], fly: group.fly === true };
      }
      if (group.pick?.length) {
        const chosen = pickWithoutRecent(group.pick, recent, random);
        return { clips: [chosen], fly: false };
      }
      return { clips: [...(group.clips ?? [])], fly: group.fly === true };
    }
  }
  return null;
}

/* ---------- Strict voice-command emotes ---------- */

interface EmoteCommandRule {
  phrases: readonly string[];
  clips?: readonly string[];
  pick?: readonly string[];
  fly?: boolean;
}

const EMOTE_COMMANDS: readonly EmoteCommandRule[] = [
  { phrases: ["do the floss", "floss dance", "floss"], clips: ["dance-floss"] },
  { phrases: ["robot dance", "do the robot"], clips: ["dance-robot"] },
  { phrases: ["shuffle dance", "do the shuffle", "shuffle"], clips: ["dance-shuffle"] },
  { phrases: ["spin dance", "do a spin"], clips: ["dance-spin"] },
  { phrases: ["do a dance", "dance for me", "dance"], pick: DANCE_ALL },
  { phrases: ["do a backflip", "do a flip", "backflip", "flip"], clips: ["backflip"] },
  { phrases: ["thumbs up", "thumb up"], clips: ["thumbsup"] },
  { phrases: ["say hi", "say hello", "wave hello", "wave hi", "wave"], pick: GREET },
  { phrases: ["salute me", "salute"], clips: ["salute"] },
  { phrases: ["flex for me", "show your muscles", "flex"], clips: ["flex"] },
  { phrases: ["fist pump", "pump it"], clips: ["fist-pump"] },
  { phrases: ["celebrate", "victory dance", "victory"], pick: WIN_ALL },
  { phrases: ["cool pose", "strike a pose", "pose"], clips: ["cool-pose"] },
  { phrases: ["hover", "fly around", "jetpack", "fly"], clips: ["jetpack-hover"], fly: true },
  { phrases: ["pet the cat", "pet cat"], clips: ["pet-cat"] },
  { phrases: ["get coffee", "drink coffee", "coffee", "get a drink", "drink"], clips: ["drink-coffee"] },
  { phrases: ["jump", "hype jump"], clips: ["hype-jump"] },
  { phrases: ["laugh", "haha"], clips: ["laugh"] },
  { phrases: ["power up", "hero blast"], clips: ["hero-powerup", "hero-blast"] },
];

const POPP_ADDRESS_PREFIXES: readonly string[] = [
  "hey popp bot",
  "ok popp bot",
  "okay popp bot",
  "yo popp bot",
  "popp bot",
  "hey pop bot",
  "pop bot",
  "hey poppbot",
  "poppbot",
];

const IMPERATIVE_LEADS: readonly string[] = [
  "do a",
  "do the",
  "give me a",
  "show me a",
  "show me",
];

const COMMAND_FILLER = new Set(["please", "can", "you", "go", "ahead", "and", "now", "just"]);

/**
 * Strict voice-command emote matcher.
 * Fires ONLY on an explicit command phrase addressed to Popp Bot (e.g. "Popp Bot, dance",
 * "Popp Bot wave", "Popp Bot thumbs up") or a clear imperative emote command ("do a backflip",
 * "give me a thumbs up"), avoiding false triggers during ordinary conversation.
 */
export function matchEmoteCommand(
  line: string,
  random: () => number = Math.random,
  recent: readonly string[] = [],
): Reaction | null {
  const words = tokens(line);
  if (!words.length || words.length > 10) return null;

  let rest: string[] | null = null;
  for (const prefix of POPP_ADDRESS_PREFIXES) {
    const parts = tokens(prefix);
    if (parts.length <= words.length && parts.every((p, i) => words[i] === p)) {
      rest = words.slice(parts.length);
      break;
    }
  }

  const addressed = rest !== null;
  if (!rest) {
    for (const lead of IMPERATIVE_LEADS) {
      const parts = tokens(lead);
      if (parts.length < words.length && parts.every((p, i) => words[i] === p)) {
        rest = words;
        break;
      }
    }
  }
  if (!rest || !rest.length) return null;

  let idx = 0;
  while (addressed && idx < rest.length && COMMAND_FILLER.has(rest[idx])) idx += 1;
  const cmdWords = rest.slice(idx);
  if (!cmdWords.length) return null;

  for (const rule of EMOTE_COMMANDS) {
    for (const phrase of orderedPhrases([...rule.phrases])) {
      const parts = tokens(phrase);
      if (!addressed && parts.length < 2) continue;
      const exactTail =
        parts.length === cmdWords.length && parts.every((p, i) => cmdWords[i] === p);
      const startsWithCmd =
        addressed && parts.length <= cmdWords.length && cmdWords.length - parts.length <= 2 &&
        parts.every((p, i) => cmdWords[i] === p);
      const imperativeMatch =
        !addressed && hasPhrase(cmdWords, phrase) && cmdWords.length <= parts.length + 3;
      if (exactTail || startsWithCmd || imperativeMatch) {
        if (rule.pick) {
          return { clips: [pickWithoutRecent(rule.pick, recent, random)], fly: Boolean(rule.fly) };
        }
        return { clips: [...(rule.clips ?? [])], fly: Boolean(rule.fly) };
      }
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
  recent?: readonly string[];
}): { reaction: Reaction | null; lastAt: number | null; blocked: "self" | "transfer" | "cooldown" | null } {
  if (input.source !== "jamie") return { reaction: null, lastAt: input.lastAt, blocked: "self" };
  if (input.intent === "transfer" || input.intent === "hangup") {
    return { reaction: null, lastAt: input.lastAt, blocked: "transfer" };
  }
  const reaction = reactionFromLine(input.line, input.random, input.recent);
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
