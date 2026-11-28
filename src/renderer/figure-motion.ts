import type { Phase } from "../core/types";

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

const REST: Joints = {
  head: 0,
  lua: 8,
  lla: 6,
  rua: -8,
  rla: -6,
  tx: 0,
  ty: 0,
  squash: 1,
  mouth: 0,
  eyes: 0,
};

const POSES: Record<FigurePose, Joints> = {
  idle: REST,
  listen: { ...REST, head: -16, lua: 14, rua: -12 },
  think: { ...REST, head: -10, lua: -36, lla: -78, ty: 2 },
  speak: { ...REST, head: -4, lua: 28, lla: -24, rua: -34, rla: 18, mouth: 0.75 },
  salute: { ...REST, head: -6, rua: -148, rla: -28, squash: 0.96 },
  laugh: { ...REST, head: 14, lua: 46, rua: -46, ty: -6, squash: 0.88, mouth: 1 },
  wave: { ...REST, head: -8, rua: -158, rla: -8, ty: -4, squash: 0.94 },
  thumbsup: { ...REST, head: -4, rua: -78, rla: -88, squash: 0.97 },
  shrug: { ...REST, head: 6, lua: -24, lla: -36, rua: 24, rla: 36, ty: -3 },
  sleep: { ...REST, head: 26, ty: 4, eyes: 1, lua: 18, rua: -18 },
  bored: { ...REST, head: 4, tx: 0 },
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

/** How far he steps out of the ring during the bored clip. 0 at both ends. */
export function boredOffset(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return Math.sin(t * Math.PI) * 78;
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
