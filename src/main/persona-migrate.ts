/** True when a saved character file still tells the model it is Supreme Leader. */
export function shouldReplacePersona(jsonText: string): boolean {
  return /You are Supreme Leader/i.test(jsonText);
}

export function backupFileName(isoTimestamp: string, prefix: string): string {
  const safe = isoTimestamp.replace(/[:.]/g, "-");
  return `${prefix}-${safe}.json`;
}

/** Saved hang-up lines from 1.0.6, before "bye" was added. */
export function hangupPhrasesNeedBye(value: string): boolean {
  const lines = value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.join("\n") === "end call\nhang up\nend the call\ngoodbye\nthat's all";
}

export function withBye(value: string): string {
  return `${value.trim()}\nbye`;
}

/** The listen window shipped through 1.0.12. */
export const PREVIOUS_LISTEN_SEC = 30;
/** Inactivity before Popp Bot sleeps. Speech and replies reset it. */
export const LISTEN_WINDOW_SEC = 60;

/** Move a saved 30 second window to 60 once. A later choice of 30 is left alone. */
export function migrateListenWindow(raw: {
  listenSeconds?: unknown;
  listenWindowExtended?: unknown;
}): { listenSeconds?: number; listenWindowExtended?: boolean; changed: boolean } {
  if (raw.listenSeconds === PREVIOUS_LISTEN_SEC && raw.listenWindowExtended !== true) {
    return { listenSeconds: LISTEN_WINDOW_SEC, listenWindowExtended: true, changed: true };
  }
  return { changed: false };
}
