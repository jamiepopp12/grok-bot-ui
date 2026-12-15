import { parseWhen } from "./time";
import type { OfficeCommand } from "./types";

export function normalizeOfficeLine(transcript: string): string {
  return transcript
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9: ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:hey |ok |okay |hi )?(?:popp bot|pop bot|popbot|grok bot) /, "");
}

function minutesOf(amount: number, unit: string): number {
  return /hour/.test(unit) ? amount * 60 : amount;
}

/** A finished office command, or null when the line belongs to the call secretary. */
export function parseOfficeIntent(transcript: string, now: Date): OfficeCommand | null {
  const line = normalizeOfficeLine(transcript);
  if (!line) return null;
  if (/^(whats on my (calendar|agenda|schedule)( today)?|what is on my (calendar|agenda|schedule)( today)?|todays agenda|what do i have today|read my agenda|show (me )?(my |the )?(calendar|agenda))$/.test(line)) {
    return { type: "agenda" };
  }
  if (/^(show (me )?(the |my )?(desk|dashboard)|desk dashboard|open (the |my )?(desk dashboard|dashboard|desk))$/.test(line)) {
    return { type: "dashboard" };
  }
  if (/^(whats the weather( like)?|hows the weather|whats it like outside)$/.test(line)) return { type: "dashboard" };
  if (/^(whats important( in my email)?|what is important in my email|read my (important )?email|check my email|email triage)$/.test(line)) {
    return { type: "email" };
  }
  const lead = line.match(/^(?:set )?(?:the )?(?:meeting )?(?:heads up|alert|lead)(?: to)? (\d+) minutes?$/);
  if (lead) {
    const minutes = Number(lead[1]);
    if (minutes >= 1 && minutes <= 120) return { type: "lead", minutes };
  }
  const timerFor = line.match(/^set (?:a |an )?timer for (\d+) (minute|minutes|min|mins|hour|hours)(?: for (.+))?$/);
  if (timerFor) {
    return { type: "timer", minutes: minutesOf(Number(timerFor[1]), timerFor[2] ?? "minutes"), label: (timerFor[3] ?? "Timer").trim() };
  }
  const timer = line.match(/^(?:set )?(?:a |an )?(\d+) (minute|minutes|min|mins|hour|hours) timer(?: for (.+))?$/);
  if (timer) {
    return { type: "timer", minutes: minutesOf(Number(timer[1]), timer[2] ?? "minutes"), label: (timer[3] ?? "Timer").trim() };
  }
  const remindIn = line.match(/^remind me in (\d+) (minute|minutes|min|mins|hour|hours) to (.+)$/);
  if (remindIn) {
    const when = parseWhen(`${remindIn[1]} ${remindIn[2]}`, now);
    if (when && remindIn[3]?.trim()) return { type: "reminder", at: when.toISOString(), text: remindIn[3].trim() };
  }
  const remindAt = line.match(/^remind me at (.+?) to (.+)$/);
  if (remindAt) {
    const when = parseWhen(remindAt[1] ?? "", now);
    if (when && remindAt[2]?.trim()) return { type: "reminder", at: when.toISOString(), text: remindAt[2].trim() };
  }
  const remindTo = line.match(/^remind me to (.+) at (.+)$/);
  if (remindTo) {
    const when = parseWhen(remindTo[2] ?? "", now);
    if (when && remindTo[1]?.trim()) return { type: "reminder", at: when.toISOString(), text: remindTo[1].trim() };
  }
  if (/^((what are|list|show) (my )?(reminders|timers)|do i have any (reminders|timers))$/.test(line)) return { type: "reminders-list" };
  if (/^cancel (all )?(the )?(my )?(reminders and timers|reminders|timers)$/.test(line)) {
    if (line.includes("reminder") && line.includes("timer")) return { type: "reminder-cancel", query: "*" };
    if (line.includes("timer") && !line.includes("reminder")) return { type: "reminder-cancel", query: "timer" };
    if (line.includes("reminder") && !line.includes("timer")) return { type: "reminder-cancel", query: "reminder" };
    return { type: "reminder-cancel", query: "*" };
  }
  const cancelNamed = line.match(/^cancel (?:the )?(?:timer|reminder) (.+)$/) ?? line.match(/^cancel (?:the )?(.+?) (?:timer|reminder)$/);
  if (cancelNamed?.[1]) return { type: "reminder-cancel", query: cancelNamed[1].trim() };
  if (/^(start|begin) dictation|dictation mode|start dictating|take a note$/.test(line)) return { type: "dictate-start" };
  if (/^(stop|end) dictation|stop dictating|save (the )?note$/.test(line)) return { type: "dictate-stop" };
  const note = line.match(/^(?:take a note(?: that)?|note that) (.+)$/);
  if (note?.[1]?.trim()) return { type: "note", text: note[1].trim() };
  if (/^(show|list|open) (my )?notes$/.test(line)) return { type: "notes-list" };
  if (/^(open )?accounts$|connect (google|microsoft|my calendar|my email)$/.test(line)) return { type: "accounts" };
  const open = line.match(/^(?:please )?open (?:my |the )?(.+)$/);
  if (open?.[1]) {
    const query = open[1].replace(/\b(folder|app|application|program)\b/g, " ").replace(/\s+/g, " ").trim();
    if (query && query !== "desk" && query !== "dashboard") return { type: "open", query };
  }
  return null;
}
