import type { Phase } from "../core/types";
import { widescreenBounds, type WidescreenBounds } from "./avatar-motion";

export type FigurePose =
  | "idle"
  | "listen"
  | "think"
  | "speak"
  | "salute"
  | "laugh"
  | "wave"
  | "thumbsup"
  | "shrug"
  | "sleep"
  | "bored";

export type Quip = "none" | "laugh" | "salute" | "shrug" | "thumb";

export interface Joints {
  head: number;
  lua: number;
  lla: number;
  rua: number;
  rla: number;
  tx: number;
  ty: number;
  squash: number;
  mouth: number;
  eyes: number;
}

/**
 * Shared sprite geometry. All numbers are viewBox units unless noted.
 * Every clip draws inside the same box, and the feet rest on FIGURE_FOOT_Y.
 */
export const FIGURE_SOURCE_W = 446;
export const FIGURE_SOURCE_H = 1005;
/** Headroom above the head so lifts (bored, laugh, hover) are not clipped. */
export const FIGURE_TOP = 24;
/** Drawn height of the figure. */
export const FIGURE_H = 162;
/** Width of the sprite box. The figure is centered in it. */
export const FIGURE_VIEW_W = 160;
/** The ONE baseline for every clip: sleep, idle, listen, think, speak, dances, hero moves. */
export const FIGURE_FOOT_Y = FIGURE_TOP + FIGURE_H;
/** Space kept under the feet inside the sprite box (flames and sole are never cut). */
export const FIGURE_FOOT_MARGIN = 14;
export const FIGURE_VIEW_H = FIGURE_FOOT_Y + FIGURE_FOOT_MARGIN;
export const FIGURE_SCALE = FIGURE_H / FIGURE_SOURCE_H;
export const FIGURE_ORIGIN_X = FIGURE_VIEW_W / 2 - (FIGURE_SOURCE_W * FIGURE_SCALE) / 2;
export const FIGURE_ORIGIN_Y = FIGURE_TOP;
/**
 * Squash and breathing scale about the feet (source px), not the chest, so the
 * soles stay on FIGURE_FOOT_Y in every clip. Assumes the feet touch the bottom
 * edge of the part PNGs.
 */
export const FIGURE_SQUASH_PIVOT = { x: 223, y: FIGURE_SOURCE_H };

/** Zero arm angles match the photographed hands-on-hips rest. Poses are deltas from that. */
const REST: Joints = {
  head: 0,
  lua: 0,
  lla: 0,
  rua: 0,
  rla: 0,
  tx: 0,
  ty: 0,
  squash: 1,
  mouth: 0,
  eyes: 0,
};

const POSES: Record<FigurePose, Joints> = {
  idle: REST,
  listen: { ...REST, head: -14 },
  think: { ...REST, head: -8, lua: 96, ty: 2 },
  speak: { ...REST, head: -4, lua: 8, rua: -8, mouth: 0.8 },
  salute: { ...REST, head: -6, rua: -78, squash: 0.97 },
  laugh: { ...REST, head: 10, lua: 88, rua: -88, ty: -5, squash: 0.92, mouth: 1 },
  wave: { ...REST, head: -8, rua: -108, ty: -3, squash: 0.96 },
  thumbsup: { ...REST, head: -4, rua: -92, squash: 0.97 },
  shrug: { ...REST, head: 8, lua: 26, rua: -26, ty: -3 },
  sleep: { ...REST, head: 22, ty: 3, eyes: 1 },
  bored: { ...REST, head: 2, ty: -10 },
};

export function poseTargets(pose: FigurePose): Joints {
  return { ...POSES[pose] };
}

/** Frame-rate independent ease. About 160 ms to settle, so motion stays at 60 fps. */
export function damp(current: number, target: number, dtMs: number, timeConstant = 150): number {
  if (dtMs <= 0) return current;
  const k = 1 - Math.exp(-dtMs / timeConstant);
  return current + (target - current) * k;
}

export function dampJoints(current: Joints, target: Joints, dtMs: number, reduced: boolean): Joints {
  if (reduced) return { ...target };
  const next = { ...current };
  (Object.keys(target) as (keyof Joints)[]).forEach((key) => {
    next[key] = damp(current[key], target[key], dtMs, key === "tx" ? 280 : 150);
  });
  return next;
}

/** Breathing, a look-around, and a speaking beat. Added on top of the pose so he never freezes. */
export function secondaryMotion(
  timeMs: number,
  pose: FigurePose,
  level: number,
  reduced: boolean,
): { breath: number; look: number; gesture: number; wave: number } {
  if (reduced) return { breath: 0, look: 0, gesture: 0, wave: 0 };
  const breath = Math.sin(timeMs / 520) * (pose === "sleep" ? 0.008 : 0.02);
  const look = pose === "idle" || pose === "listen" ? Math.sin(timeMs / 1700) * 7 : Math.sin(timeMs / 2400) * 2;
  const gesture = pose === "speak" ? Math.sin(timeMs / 220) * (8 + level * 10) : 0;
  const wave = pose === "wave" ? Math.sin(timeMs / 140) * 16 : 0;
  return { breath, look, gesture, wave };
}

/**
 * Legacy sideways step out of the ring during the bored clip. 0 at both ends.
 * The widescreen figure no longer uses it: horizontal travel belongs to avatar-motion.
 */
export function boredOffset(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return Math.sin(t * Math.PI) * 78;
}

/** Vertical-only lift for the bored/hero clip. Always <= 0 (up), 0 at both ends. */
export function boredLift(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return -Math.sin(t * Math.PI) * 22;
}

/** Idle hover, upward only (0 to -2.8) so the feet never sink below the baseline. */
export function hoverLift(timeMs: number, reduced: boolean, bored: boolean): number {
  if (reduced || bored) return 0;
  return (-(1 + Math.sin(timeMs / 900)) / 2) * 2.8;
}

/**
 * Final vertical offset for the figure group. Never positive, so no clip
 * (sleep and think have positive ty targets) pushes the feet below FIGURE_FOOT_Y.
 */
export function groundedLift(ty: number, hover = 0): number {
  return Math.min(0, ty + hover);
}

export function resolveFigurePose(input: {
  onCall: boolean;
  phase: Phase;
  lineSpeaking: boolean;
  asleep: boolean;
  wake: boolean;
  quip: Quip;
  bored: boolean;
}): FigurePose {
  if (input.onCall) return "idle";
  if (input.lineSpeaking || input.phase === "speaking") return "speak";
  if (input.wake) return "wave";
  if (input.phase === "listening" || input.phase === "transcribing") return "listen";
  if (input.phase === "thinking") return "think";
  if (input.asleep) return "sleep";
  if (input.quip === "laugh") return "laugh";
  if (input.quip === "salute") return "salute";
  if (input.quip === "shrug") return "shrug";
  if (input.quip === "thumb") return "thumbsup";
  if (input.bored) return "bored";
  return "idle";
}

/**
 * Walk across the widescreen only while truly idle. Every other clip (sleep,
 * listen, think, speak, quips, wake wave, bored hero move, calls, transfers)
 * freezes x so clip swaps never jump.
 */
export function figureWalks(input: { pose: FigurePose; phase: string; onCall: boolean; reduced: boolean }): boolean {
  if (input.reduced || input.onCall) return false;
  return input.pose === "idle" && input.phase === "idle";
}

/** Sprite box size in px for a given viewport. Keeps the sprite fully inside the window. */
export function figureSpriteSize(viewW: number, viewH: number): { w: number; h: number } {
  const aspect = FIGURE_VIEW_W / FIGURE_VIEW_H;
  let h = Math.min(480, Math.max(120, Math.round(viewH * 0.5)));
  h = Math.min(h, Math.max(1, Math.floor(viewH)));
  let w = Math.round(h * aspect);
  if (viewW > 0 && w > viewW) {
    w = Math.max(1, Math.floor(viewW));
    h = Math.round(w / aspect);
  }
  return { w, h };
}

/** Full-widescreen movement bounds for the figure sprite box. */
export function figureBounds(viewW: number, viewH: number): { size: { w: number; h: number }; bounds: WidescreenBounds } {
  const size = figureSpriteSize(viewW, viewH);
  return { size, bounds: widescreenBounds(viewW, viewH, size.w, size.h) };
}
