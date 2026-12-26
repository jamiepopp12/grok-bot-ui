// FILE: src/secretary/cat-meow.ts
//
// DOM-free: this file must compile under tsconfig.main.json (no "dom" lib).
// Browser audio APIs are reached through globalThis with minimal structural
// types declared below. Do not reference DOM global type names here.

export const CAT_MEOW_VOLUME = 0.3;
export const CAT_MEOW_POUNCE_COOLDOWN_MS = 28_000;
export const CAT_MEOW_CLICK_COOLDOWN_MS = 3_500;
export const CAT_MEOW_POUNCE_CHANCE = 0.35;

export type CatMeowTrigger = "pounce" | "click";

export interface CatMeowGateInput {
  enabled: boolean;
  inCall: boolean;
  micListening: boolean;
  sleeping: boolean;
  trigger: CatMeowTrigger;
  /** Timestamp (ms) of the last meow. 0 means none yet. */
  lastPlayedAt: number;
  /** Current timestamp (ms). */
  now: number;
  /** Optional random source in [0, 1) for tests. */
  rng?: () => number;
}

/** Decide whether a cat meow may play right now. */
export function canPlayCatMeow(input: CatMeowGateInput): boolean {
  if (!input.enabled || input.inCall || input.micListening || input.sleeping) return false;

  if (input.trigger === "click") {
    if (input.lastPlayedAt > 0 && input.now - input.lastPlayedAt < CAT_MEOW_CLICK_COOLDOWN_MS) return false;
    return true;
  }

  if (input.trigger === "pounce") {
    if (input.lastPlayedAt > 0 && input.now - input.lastPlayedAt < CAT_MEOW_POUNCE_COOLDOWN_MS) return false;
    return (input.rng ? input.rng() : Math.random()) < CAT_MEOW_POUNCE_CHANCE;
  }

  return false;
}

// ---- Minimal structural types (no DOM lib needed) ----

interface MediaElementLike {
  volume: number;
  play(): unknown;
}

interface ParamLike {
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
  exponentialRampToValueAtTime(value: number, time: number): unknown;
}

interface NodeLike {
  connect(destination: unknown): unknown;
  disconnect(): void;
}

interface OscillatorLike extends NodeLike {
  type: string;
  frequency: ParamLike;
  onended: (() => void) | null;
  start(time: number): void;
  stop(time: number): void;
}

interface FilterLike extends NodeLike {
  type: string;
  frequency: ParamLike;
}

interface GainLike extends NodeLike {
  gain: ParamLike;
}

interface SoundContextLike {
  state: string;
  currentTime: number;
  destination: unknown;
  resume?: () => unknown;
  close?: () => unknown;
  createOscillator(): OscillatorLike;
  createBiquadFilter(): FilterLike;
  createGain(): GainLike;
}

interface AudioHostLike {
  Audio?: new (src?: string) => MediaElementLike;
  AudioContext?: new () => SoundContextLike;
  webkitAudioContext?: new () => SoundContextLike;
}

function host(): AudioHostLike {
  return globalThis as unknown as AudioHostLike;
}

/** Swallow a rejection from a promise-like value without throwing. */
function swallowRejection(value: unknown, onReject?: () => void): void {
  try {
    const maybe = value as { catch?: (handler: () => void) => unknown } | null | undefined;
    if (maybe && typeof maybe.catch === "function") {
      maybe.catch(() => {
        if (onReject) {
          try {
            onReject();
          } catch {
            // ignore
          }
        }
      });
    }
  } catch {
    // ignore
  }
}

/** Play a short meow. Uses audioUrl when given, else a synthesized fallback. Never throws. */
export function playCatMeow(audioUrl?: string, volume: number = CAT_MEOW_VOLUME): void {
  try {
    const raw = Number.isFinite(volume) ? volume : CAT_MEOW_VOLUME;
    const v = Math.min(1, Math.max(0, raw));
    const AudioCtor = host().Audio;

    if (typeof audioUrl === "string" && audioUrl.length > 0 && typeof AudioCtor === "function") {
      try {
        const audio = new AudioCtor(audioUrl);
        audio.volume = v;
        const result = audio.play();
        swallowRejection(result, () => synthFallback(v));
        return;
      } catch {
        synthFallback(v);
        return;
      }
    }

    synthFallback(v);
  } catch {
    // Never throw from a cosmetic sound.
  }
}

/** Soft robotic meow: 490 -> 840 -> 450 Hz sweep over about 0.32 s. */
function synthFallback(v: number): void {
  try {
    const h = host();
    const Ctor = h.AudioContext ?? h.webkitAudioContext;
    if (typeof Ctor !== "function") return;

    const ctx = new Ctor();
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      swallowRejection(ctx.resume());
    }

    const duration = 0.32;
    const t0 = ctx.currentTime;
    const peak = Math.max(v * 0.28, 0.0001);

    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(490, t0);
    osc.frequency.linearRampToValueAtTime(840, t0 + duration * 0.45);
    osc.frequency.linearRampToValueAtTime(450, t0 + duration);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(2200, t0);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + duration * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.onended = () => {
      try {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
        if (typeof ctx.close === "function") swallowRejection(ctx.close());
      } catch {
        // ignore cleanup errors
      }
    };

    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  } catch {
    // Never throw.
  }
}
