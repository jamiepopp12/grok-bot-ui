import { formatWhen } from "./time";
import type { Reminder } from "./types";

export function addReminder(items: Reminder[], item: Reminder): Reminder[] {
  return [...items.filter((row) => row.id !== item.id), item].sort((a, b) => a.at.localeCompare(b.at));
}

export function pendingReminders(items: Reminder[]): Reminder[] {
  return items.filter((item) => !item.fired).sort((a, b) => a.at.localeCompare(b.at));
}

export function dueReminders(items: Reminder[], now: Date): Reminder[] {
  return pendingReminders(items).filter((item) => new Date(item.at).getTime() <= now.getTime());
}

export function markFired(items: Reminder[], ids: string[]): Reminder[] {
  const hit = new Set(ids);
  return items.map((item) => (hit.has(item.id) ? { ...item, fired: true } : item));
}

export function cancelReminders(items: Reminder[], query: string): { next: Reminder[]; removed: Reminder[] } {
  const pending = pendingReminders(items);
  const want = query.trim().toLowerCase();
  let removed: Reminder[] = [];
  if (want === "*") removed = pending;
  else if (want === "timer" || want === "reminder") {
    const kind = pending.filter((item) => item.kind === want);
    removed = kind.length <= 1 ? kind : kind.slice(0, 1);
  } else {
    removed = pending.filter((item) => item.text.toLowerCase().includes(want) || item.kind === want);
  }
  const ids = new Set(removed.map((item) => item.id));
  return { next: items.filter((item) => !ids.has(item.id)), removed };
}

export function describeReminders(items: Reminder[]): string {
  const pending = pendingReminders(items);
  if (!pending.length) return "You have no reminders or timers.";
  const lines = pending.slice(0, 8).map((item) => {
    const when = formatWhen(new Date(item.at));
    return item.kind === "timer" ? `a timer at ${when}${item.text && item.text !== "Timer" ? ` for ${item.text}` : ""}` : `${item.text} at ${when}`;
  });
  const extra = pending.length > 8 ? ` and ${pending.length - 8} more` : "";
  return `You have ${lines.join(", ")}${extra}.`;
}

export function reminderSpeech(item: Reminder): string {
  const when = formatWhen(new Date(item.at));
  if (item.kind === "timer") {
    return item.text && item.text !== "Timer" ? `Timer set for ${when}, ${item.text}.` : `Timer set for ${when}.`;
  }
  return `I'll remind you at ${when} to ${item.text}.`;
}
