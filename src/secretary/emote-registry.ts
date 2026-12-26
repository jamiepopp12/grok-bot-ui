/**
 * Data-driven emote registry + randomized idle scheduler.
 *
 * Pure TypeScript: no React / DOM imports, so it can be unit-tested directly in vitest.
 *
 * Drop-in workflow: put `fortnite-floss.webm` (etc.) into assets/popbot/emotes/.
 * Once the clip shows up in the manifest (by id or by clipFile stem), the matching
 * slot becomes available automatically with zero code changes.
 */

export type EmoteCategory = "idle-fun" | "dance" | "acrobatic" | "celebration";

export interface EmoteSlot {
  id: string;
  label: string;
  category: EmoteCategory;
  /** Optional clip file name (e.g. "flip.webm"). Its stem is also matched against the manifest. */
  clipFile?: string;
  /** Transform-based fallback used when no clip exists. Slots with this are always available. */
  transformEffect?: "flip" | "hop" | "spin" | "ball";
  /** Relative selection weight (> 0). Non-positive or non-finite weights are never picked. */
  weight: number;
  /** Approximate play duration in ms. */
  durationMs: number;
}

export const FIX20_EMOTE_IDS = ["backflip", "dance-floss", "victory-pump", "pet-cat", "jetpack-hover", "holo-wave"] as const;

/*
 * NOTE: durationMs for the bundled clips below are reasonable placeholders.
 * Adjust them to the real clip lengths if they differ.
 */
export const DEFAULT_EMOTE_SLOTS: readonly EmoteSlot[] = [
  // Existing bundled fun/dance clips (matched to the manifest by id)
  { id: "dance-groove", label: "Groove", category: "dance", weight: 1.0, durationMs: 4000 },
  { id: "dance-robot", label: "Robot Dance", category: "dance", weight: 1.0, durationMs: 4000 },
  { id: "dance-shuffle", label: "Shuffle", category: "dance", weight: 1.0, durationMs: 4000 },
  { id: "dance-spin", label: "Spin Dance", category: "dance", weight: 1.0, durationMs: 3500 },
  { id: "cool-pose", label: "Cool Pose", category: "idle-fun", weight: 1.0, durationMs: 2500 },
  { id: "flex", label: "Flex", category: "idle-fun", weight: 1.0, durationMs: 2500 },
  { id: "wave", label: "Wave", category: "idle-fun", weight: 1.0, durationMs: 2000 },
  { id: "hype-jump", label: "Hype Jump", category: "acrobatic", weight: 1.0, durationMs: 2000 },
  { id: "thumbsup", label: "Thumbs Up", category: "idle-fun", weight: 1.0, durationMs: 2000 },
  { id: "victory-celebrate", label: "Victory", category: "celebration", weight: 0.8, durationMs: 3000 },
  { id: "fist-pump", label: "Fist Pump", category: "celebration", weight: 0.8, durationMs: 2500 },
  { id: "hero-hover", label: "Hero Hover", category: "idle-fun", weight: 0.8, durationMs: 3000 },
  { id: "ball-play", label: "Ball play", category: "idle-fun", transformEffect: "hop", weight: 0.25, durationMs: 6000 },

  // Drop-in slots: become available when the clip appears in the manifest
  {
    id: "flip",
    label: "Backflip",
    category: "acrobatic",
    clipFile: "flip.webm",
    transformEffect: "flip", // placeholder transform flip until flip.webm exists
    weight: 1.2,
    durationMs: 1400,
  },
  {
    id: "fortnite-floss",
    label: "Floss Dance",
    category: "dance",
    clipFile: "fortnite-floss.webm",
    weight: 1.0,
    durationMs: 4000,
  },
  {
    id: "fortnite-griddy",
    label: "Griddy",
    category: "dance",
    clipFile: "fortnite-griddy.webm",
    weight: 1.0,
    durationMs: 4000,
  },
  // FIX20 real-alpha emotes (matched to the manifest by id or clipFile stem)
  { id: "backflip", label: "Backflip", category: "acrobatic", clipFile: "backflip.webm", weight: 0.7, durationMs: 3750 },
  { id: "dance-floss", label: "Floss Dance", category: "dance", clipFile: "dance-floss.webm", weight: 0.7, durationMs: 3750 },
  { id: "victory-pump", label: "Victory Fist Pump", category: "celebration", clipFile: "victory-pump.webm", weight: 0.6, durationMs: 3750 },
  { id: "pet-cat", label: "Pet the Cat", category: "idle-fun", clipFile: "pet-cat.webm", weight: 0.6, durationMs: 3750 },
  { id: "jetpack-hover", label: "Jetpack Hover", category: "acrobatic", clipFile: "jetpack-hover.webm", weight: 0.6, durationMs: 3750 },
  { id: "holo-wave", label: "Holo Wave", category: "idle-fun", clipFile: "holo-wave.webm", weight: 0.7, durationMs: 3750 },
  // Remaining bundled clips (matched to the manifest by id; durations from the manifest)
  { id: "hero-landing", label: "Hero Landing", category: "acrobatic", weight: 0.7, durationMs: 4000 },
  { id: "hero-blast", label: "Hero Blast", category: "celebration", weight: 0.7, durationMs: 4000 },
  { id: "hero-powerup", label: "Hero Power-up", category: "celebration", weight: 0.7, durationMs: 4000 },
  { id: "salute", label: "Salute", category: "idle-fun", weight: 0.9, durationMs: 4000 },
  { id: "laugh", label: "Laugh", category: "idle-fun", weight: 1.0, durationMs: 4000 },
  { id: "excited", label: "Excited", category: "celebration", weight: 1.0, durationMs: 4000 },
  { id: "happy", label: "Happy", category: "idle-fun", weight: 0.9, durationMs: 4000 },
  { id: "surprised", label: "Surprised", category: "idle-fun", weight: 0.8, durationMs: 4000 },
  { id: "confused", label: "Confused", category: "idle-fun", weight: 0.8, durationMs: 4000 },
  { id: "arm-swing", label: "Arm Swing", category: "dance", weight: 0.9, durationMs: 4000 },
  // Fix27 idle-fun drinks (matched to the manifest by id / clipFile stem). run-left / run-right are NOT idle emotes.
  { id: "drink", label: "Drink", category: "idle-fun", clipFile: "drink.webm", weight: 0.8, durationMs: 4000 },
  { id: "drink-coffee", label: "Coffee", category: "idle-fun", clipFile: "drink-coffee.webm", weight: 0.6, durationMs: 4000 },
  { id: "get-up", label: "Get Up", category: "idle-fun", clipFile: "get-up.webm", weight: 0, durationMs: 4000 },
  { id: "lie-down", label: "Lie Down", category: "idle-fun", clipFile: "lie-down.webm", weight: 0, durationMs: 4000 },
  { id: "sleep-roll", label: "Sleep Roll", category: "idle-fun", clipFile: "sleep-roll.webm", weight: 0, durationMs: 6042 },
  { id: "pickup-and-throw", label: "Pick up & Throw", category: "idle-fun", clipFile: "pickup-and-throw.webm", weight: 0.5, durationMs: 4000 },
  { id: "kick", label: "Kick", category: "idle-fun", clipFile: "kick.webm", weight: 0.5, durationMs: 4000 },
  { id: "stroll-drink", label: "Stroll & Drink", category: "idle-fun", clipFile: "stroll-drink.webm", weight: 0.8, durationMs: 5250 },
  { id: "patrol-wave", label: "Patrol & Wave", category: "idle-fun", clipFile: "patrol-wave.webm", weight: 0.8, durationMs: 8000 },
];

export interface EmoteRegistry {
  slots: EmoteSlot[];
  register(slot: EmoteSlot): void;
  resolveAvailable(manifestClipIds: ReadonlySet<string>): EmoteSlot[];
  pickRandom(
    manifestClipIds: ReadonlySet<string>,
    rng?: () => number,
    lastId?: string | null,
  ): EmoteSlot | null;
}

/** Strip any directory and the final extension: "a/b/flip.webm" -> "flip". */
function clipStem(clipFile: string): string {
  const base = clipFile.split(/[\\/]/).pop() ?? clipFile;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** Safe rng value in [0, 1). */
function rand(rng: () => number): number {
  const v = rng();
  if (!Number.isFinite(v) || v < 0) return 0;
  return v >= 1 ? 0.999999999 : v;
}

/** Core state clips that must never be chosen as a random idle emote. */
export const NON_IDLE_EMOTE_IDS: ReadonlySet<string> = new Set(["talking", "listening", "thinking", "sleep", "sleep-roll", "idle", "get-up", "lie-down"]);

/** Travel clips only play while the actor wanders (LivingActor); never as a random idle emote. */
export const TRAVEL_EMOTE_IDS: ReadonlySet<string> = new Set(["run-left", "run-right"]);

function isPickable(slot: EmoteSlot): boolean {
  if (NON_IDLE_EMOTE_IDS.has(slot.id)) return false;
  if (slot.clipFile && NON_IDLE_EMOTE_IDS.has(clipStem(slot.clipFile))) return false;
  if (TRAVEL_EMOTE_IDS.has(slot.id)) return false;
  if (slot.clipFile && TRAVEL_EMOTE_IDS.has(clipStem(slot.clipFile))) return false;
  return Number.isFinite(slot.weight) && slot.weight > 0;
}

export function createEmoteRegistry(initial: readonly EmoteSlot[] = DEFAULT_EMOTE_SLOTS): EmoteRegistry {
  const slots: EmoteSlot[] = initial.map((s) => ({ ...s }));

  function register(slot: EmoteSlot): void {
    const copy = { ...slot };
    const idx = slots.findIndex((s) => s.id === copy.id);
    if (idx >= 0) slots[idx] = copy; // same id replaces (allows overrides)
    else slots.push(copy);
  }

  function resolveAvailable(manifestClipIds: ReadonlySet<string>): EmoteSlot[] {
    return slots.filter((slot) => {
      if (slot.transformEffect) return true;
      if (manifestClipIds.has(slot.id)) return true;
      if (slot.clipFile && manifestClipIds.has(clipStem(slot.clipFile))) return true;
      return false;
    });
  }

  function pickRandom(
    manifestClipIds: ReadonlySet<string>,
    rng: () => number = Math.random,
    lastId: string | null = null,
  ): EmoteSlot | null {
    const available = resolveAvailable(manifestClipIds).filter(isPickable);
    if (available.length === 0) return null;

    let pool = available;
    if (available.length > 1 && lastId != null) {
      const filtered = available.filter((s) => s.id !== lastId);
      if (filtered.length > 0) pool = filtered;
    }

    const total = pool.reduce((sum, s) => sum + s.weight, 0);
    let roll = rand(rng) * total;
    for (const slot of pool) {
      roll -= slot.weight;
      if (roll < 0) return slot;
    }
    return pool[pool.length - 1];
  }

  return { slots, register, resolveAvailable, pickRandom };
}

export interface IdleEmoteDecision {
  play: EmoteSlot | null;
  nextAt: number;
}

/** Randomized delay so idle emotes never look like a loop. Default 8s–18s. */
export function nextIdleDelayMs(
  rng: () => number = Math.random,
  minMs = 8_000,
  maxMs = 18_000,
): number {
  let lo = Number.isFinite(minMs) ? Math.max(0, minMs) : 8_000;
  let hi = Number.isFinite(maxMs) ? Math.max(0, maxMs) : 18_000;
  if (hi < lo) [lo, hi] = [hi, lo];
  return Math.round(lo + rand(rng) * (hi - lo));
}

export function stepIdleEmoteScheduler(input: {
  now: number;
  nextAt: number;
  status: "idle" | "live" | "muted";
  phase: string;
  sleeping: boolean;
  funEmotesEnabled: boolean;
  activeEmoteUntil: number;
  manifestClipIds: ReadonlySet<string>;
  registry: EmoteRegistry;
  lastId?: string | null;
  rng?: () => number;
}): IdleEmoteDecision {
  const {
    now,
    nextAt,
    status,
    phase,
    sleeping,
    funEmotesEnabled,
    activeEmoteUntil,
    manifestClipIds,
    registry,
    lastId = null,
    rng = Math.random,
  } = input;

  // Not due yet: nothing to do, keep the schedule.
  if (now < nextAt) return { play: null, nextAt };

  // Hard blocks: never play during a call, while sleeping, when disabled, or mid-emote.
  const inCall = status !== "idle" || phase !== "idle";
  const emoteActive = now < activeEmoteUntil;
  if (inCall || sleeping || !funEmotesEnabled || emoteActive) {
    // Reschedule so an emote doesn't fire the instant the block clears.
    const base = emoteActive ? Math.max(now, activeEmoteUntil) : now;
    return { play: null, nextAt: base + nextIdleDelayMs(rng) };
  }

  const slot = registry.pickRandom(manifestClipIds, rng, lastId);
  if (!slot) return { play: null, nextAt: now + nextIdleDelayMs(rng) };

  return { play: slot, nextAt: now + slot.durationMs + nextIdleDelayMs(rng) };
}
