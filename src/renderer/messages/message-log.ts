export type MessageTone = "error" | "info";

export interface MessageEntry {
  /** Monotonic id (increases with creation order). Used for unread tracking. */
  id: number;
  /** Epoch milliseconds. */
  at: number;
  text: string;
  tone: MessageTone;
}

export const MESSAGE_CAP = 50;

let nextId = 0;

/** Builds an entry with a fresh, strictly increasing id. */
export function createMessage(text: string, tone: MessageTone = "info", at: number = Date.now()): MessageEntry {
  nextId += 1;
  return { id: nextId, at, text, tone };
}

/** Returns a new list with msg at the end (newest last), keeping only the last `cap` entries. Never mutates. */
export function appendMessage(list: readonly MessageEntry[], msg: MessageEntry, cap: number = MESSAGE_CAP): MessageEntry[] {
  if (!(cap > 0)) return [];
  const next = [...list, msg];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** Number of entries newer than the last-read id. */
export function unreadCount(list: readonly MessageEntry[], readId: number): number {
  let count = 0;
  for (const item of list) if (item.id > readId) count += 1;
  return count;
}

/** Local-time HH:MM:SS for an epoch-ms timestamp. */
export function formatTime(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
