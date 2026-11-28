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

/**
 * First launch of 1.0.16. Any saved listen window that is not 60 is reset once.
 * After listenForced60 is set, a slider change is left alone.
 */
/** First launch of 1.0.17. Listening moves to Grok. The sidecar stays available but off. */
export function migrateSpeech1017(raw: { speechEngine1017?: unknown; sttBackend?: unknown }): {
  sttBackend: "xai";
  speechEngine1017: true;
  changed: boolean;
} {
  if (raw.speechEngine1017 === true) {
    return { sttBackend: "xai", speechEngine1017: true, changed: false };
  }
  return { sttBackend: "xai", speechEngine1017: true, changed: true };
}

/** First launch of 1.0.19. Speaking is xAI eve. A saved Windows voice name is cleared. */
export function migrateVoice1019(raw: { voiceLocked1019?: unknown }): {
  ttsProvider: "xai";
  poppVoice: "";
  voiceLocked1019: true;
  changed: boolean;
} {
  if (raw.voiceLocked1019 === true) {
    return { ttsProvider: "xai", poppVoice: "", voiceLocked1019: true, changed: false };
  }
  return { ttsProvider: "xai", poppVoice: "", voiceLocked1019: true, changed: true };
}

export function migrateRelease1016(raw: {
  listenSeconds?: unknown;
  listenForced60?: unknown;
}): { listenSeconds: number; listenForced60: true; changed: boolean } {
  if (raw.listenForced60 === true) {
    const kept = typeof raw.listenSeconds === "number" ? raw.listenSeconds : LISTEN_WINDOW_SEC;
    return { listenSeconds: kept, listenForced60: true, changed: false };
  }
  return { listenSeconds: LISTEN_WINDOW_SEC, listenForced60: true, changed: true };
}
