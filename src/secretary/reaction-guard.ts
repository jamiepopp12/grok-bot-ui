/**
 * fix31b: pure helpers behind the Secretary overlay's emote face and reaction lifetime.
 * Kept free of React so the call -> hang-up -> second call sequence can be tested directly.
 */

/** Slack added on top of a reaction's clip durations before the watchdog ends it. */
export const REACTION_SLACK_MS = 3000;
/** The watchdog never fires sooner than this, even for a one-clip reaction with a short clip. */
export const REACTION_MIN_WATCHDOG_MS = 4000;
/** Duration assumed for a clip whose length the manifest does not give. */
export const REACTION_UNKNOWN_CLIP_MS = 6000;

export interface ReactionLike {
  clips: string[];
  index: number;
}

/** How long a reaction may run before it is ended even if its player never reported "ended". */
export function reactionWatchdogMs(reaction: ReactionLike, durations: Record<string, number>): number {
  let total = 0;
  for (const id of reaction.clips.slice(reaction.index)) total += durations[id] ?? REACTION_UNKNOWN_CLIP_MS;
  return Math.max(REACTION_MIN_WATCHDOG_MS, total + REACTION_SLACK_MS);
}

/**
 * True when nothing will ever play the reaction: the Popp video is not on stage and Popp is not the bot about to be shown.
 * (A pending swap back to Popp keeps the reaction: the video mounts a moment later and plays it.)
 */
export function reactionPlayerGone(input: { playerShown: boolean; playerTarget: boolean }): boolean {
  return !input.playerShown && !input.playerTarget;
}

/** Face shown (and logged as "emote <face>"). Priority: reaction, wake wave, picked emote, then the call face. */
export function resolveDisplayFace(input: {
  reactionFace: string | null;
  wakeWave: boolean;
  picked: string | null;
  asleep: boolean;
  callFace: string;
}): string {
  if (input.reactionFace) return input.reactionFace;
  if (input.wakeWave) return "wave";
  if (input.picked && !input.asleep) return input.picked;
  return input.callFace;
}

/** The desk.log line for a face change, or null when the face did not change. */
export function emoteLogLine(previous: string, face: string): string | null {
  return previous === face ? null : `emote ${face}`;
}
