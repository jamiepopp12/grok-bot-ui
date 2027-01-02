import type { GrokCallStatus } from "./call-signals";

export interface DeskNotice {
  id: string;
  text: string;
  tone: "error" | "info";
  createdAt: number;
  expiresAt: number;
}

export const DEFAULT_NOTICE_TTL_MS = 4500;

let counter = 0;

export function createNotice(text: string, tone: "error" | "info", now: number, ttlMs = DEFAULT_NOTICE_TTL_MS): DeskNotice {
  counter += 1;
  return { id: `notice-${now}-${counter}`, text, tone, createdAt: now, expiresAt: now + ttlMs };
}

export function pruneNotices(notices: DeskNotice[], now: number): DeskNotice[] {
  return notices.filter((notice) => notice.expiresAt > now);
}

/**
 * Errors clear on any status change that does not land on idle.
 * That includes returning to live or muted. A change to idle keeps them.
 */
export function clearErrorsOnStatusChange(
  notices: DeskNotice[],
  prevStatus: GrokCallStatus,
  nextStatus: GrokCallStatus,
): DeskNotice[] {
  if (prevStatus === nextStatus || nextStatus === "idle") return notices;
  return notices.filter((notice) => notice.tone !== "error");
}
