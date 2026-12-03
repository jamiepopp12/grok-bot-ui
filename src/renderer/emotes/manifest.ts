export interface EmoteClip {
  id: string;
  src: string;
  loop: boolean;
}

export interface EmoteManifest {
  poster: string;
  clips: EmoteClip[];
}

export interface ResolvedClip {
  src: string | null;
  loop: boolean;
  poster: string | null;
}

const ONE_SHOT = new Set(["wave", "laugh", "laughing", "thumb", "thumbsup", "thumbs-up", "thumbs_up", "salute"]);

const STATE_KEYS: Record<string, string[]> = {
  idle: ["idle", "rest"],
  listening: ["listening", "listen"],
  talking: ["talking", "talk", "speak", "speaking"],
  thinking: ["thinking", "think", "connecting", "connect"],
  wave: ["wave", "wake"],
  thumbsup: ["thumbsup", "thumbs-up", "thumbs_up", "thumb"],
  laugh: ["laugh", "laughing"],
  sleep: ["sleep", "asleep"],
};

function recordOf(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function textField(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function loopOf(id: string, row: Record<string, unknown>): boolean {
  if ("loop" in row) return row.loop !== false && row.loop !== "false";
  return !ONE_SHOT.has(id.toLowerCase());
}

function pushClip(clips: EmoteClip[], id: string, src: string, loop: boolean): void {
  const key = id.trim().toLowerCase();
  if (!key || !src) return;
  if (clips.some((clip) => clip.id === key)) return;
  clips.push({ id: key, src, loop });
}

/** Read the emote manifest whichever shape the asset drop used. */
export function parseEmoteManifest(raw: unknown): EmoteManifest {
  const record = recordOf(raw) ?? {};
  const poster = textField(record, ["poster", "avatar", "still", "image"]);
  const clips: EmoteClip[] = [];
  const bag = record.clips ?? record.emotes ?? record.states ?? record.animations;
  if (Array.isArray(bag)) {
    for (const item of bag) {
      const row = recordOf(item);
      if (!row) continue;
      const id = textField(row, ["id", "name", "state", "emote"]);
      pushClip(clips, id, textField(row, ["src", "file", "path", "url"]), loopOf(id, row));
    }
  } else {
    const table = recordOf(bag);
    if (table) {
      for (const [id, value] of Object.entries(table)) {
        if (typeof value === "string") {
          pushClip(clips, id, value, !ONE_SHOT.has(id.toLowerCase()));
          continue;
        }
        const row = recordOf(value);
        if (!row) continue;
        pushClip(clips, id, textField(row, ["src", "file", "path", "url"]), loopOf(id, row));
      }
    }
  }
  return { poster, clips };
}

export function indexClipUrls(entries: Record<string, string>): Map<string, string> {
  const index = new Map<string, string>();
  for (const [path, url] of Object.entries(entries)) {
    if (!url) continue;
    const norm = path.replace(/\\/g, "/");
    index.set(norm, url);
    const tail = norm.split("/assets/popbot/")[1];
    if (tail) index.set(tail, url);
    const base = norm.split("/").pop();
    if (base && !index.has(base)) index.set(base, url);
  }
  return index;
}

export function lookupClipUrl(index: Map<string, string>, src: string): string | null {
  const norm = src.replace(/\\/g, "/").replace(/^\.\//, "");
  return index.get(norm) ?? index.get(norm.split("/").pop() ?? "") ?? null;
}

/** The clip for this state, or the still poster when that clip is not in the manifest. */
export function resolveClip(manifest: EmoteManifest, state: string, urls: Map<string, string>): ResolvedClip {
  const poster = manifest.poster ? lookupClipUrl(urls, manifest.poster) : null;
  const keys = STATE_KEYS[state] ?? [state.toLowerCase()];
  for (const key of keys) {
    const clip = manifest.clips.find((item) => item.id === key);
    if (!clip) continue;
    const src = lookupClipUrl(urls, clip.src);
    if (src) return { src, loop: clip.loop, poster };
  }
  return { src: null, loop: false, poster };
}

export type CallEmote = "idle" | "listening" | "talking" | "thinking";

export function emoteForPose(pose: "idle" | "listening" | "talking" | "connecting"): CallEmote {
  if (pose === "talking") return "talking";
  if (pose === "listening") return "listening";
  if (pose === "connecting") return "thinking";
  return "idle";
}
