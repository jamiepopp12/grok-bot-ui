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
  { id: "backflip", label: "Backflip", category: "acrobatic", clipFile: "backflip.webm", weight: 0.7, durationMs: 3050 },
  { id: "dance-floss", label: "Floss Dance", category: "dance", clipFile: "dance-floss.webm", weight: 0.7, durationMs: 3050 },
  { id: "victory-pump", label: "Victory Fist Pump", category: "celebration", clipFile: "victory-pump.webm", weight: 0.6, durationMs: 3050 },
  { id: "pet-cat", label: "Pet the Cat", category: "idle-fun", clipFile: "pet-cat.webm", weight: 0.6, durationMs: 3050 },
  { id: "jetpack-hover", label: "Jetpack Hover", category: "acrobatic", clipFile: "jetpack-hover.webm", weight: 0.6, durationMs: 3050 },
  { id: "holo-wave", label: "Holo Wave", category: "idle-fun", clipFile: "holo-wave.webm", weight: 0.7, durationMs: 3050 },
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

function isPickable(slot: EmoteSlot): boolean {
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

/** Randomized delay so idle emotes never look like a loop. Default 14s–32s. */
export function nextIdleDelayMs(
  rng: () => number = Math.random,
  minMs = 14_000,
  maxMs = 32_000,
): number {
  let lo = Number.isFinite(minMs) ? Math.max(0, minMs) : 14_000;
  let hi = Number.isFinite(maxMs) ? Math.max(0, maxMs) : 32_000;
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
