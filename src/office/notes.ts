import type { NoteFile } from "./types";
import { OFFICE_TIME_ZONE, type OfficePrefs } from "./types";
import { formatDayTime, zonedParts } from "./time";

export function defaultNotesDir(home: string): string {
  return `${home.replace(/[\\/]+$/, "")}\\OneDrive\\Popp Bot Notes`.replace(/\\/g, "/");
}

export function resolveNotesDir(prefs: Pick<OfficePrefs, "notesDir">, home: string): string {
  const configured = prefs.notesDir.trim();
  if (configured) return configured;
  const root = home.trim() || ".";
  const sep = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${sep}OneDrive${sep}Popp Bot Notes`;
}

function slug(text: string): string {
  const words = text.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim().split(/\s+/).slice(0, 6).join("-");
  return words || "note";
}

export function noteDocument(text: string, now: Date): { fileName: string; body: string; title: string } {
  const parts = zonedParts(now);
  const stamp = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}-${String(parts.hour).padStart(2, "0")}${String(parts.minute).padStart(2, "0")}`;
  const title = text.replace(/\s+/g, " ").trim().slice(0, 80) || "Note";
  const fileName = `${stamp}-${slug(title)}.md`;
  const body = `# ${title}\n\n${formatDayTime(now, OFFICE_TIME_ZONE)}\n\n${text.trim()}\n`;
  return { fileName, body, title };
}

export function notePreview(body: string): NoteFile {
  const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || "Note";
  const preview = body.replace(/^#.+$/m, "").replace(/\s+/g, " ").trim().slice(0, 140);
  return { name: "", title, at: "", preview };
}
