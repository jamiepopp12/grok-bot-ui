export const EMOTE_CATEGORIES = ["core", "gesture", "dance", "hero", "travel", "idle-fun"] as const;
export type EmoteCategory = (typeof EMOTE_CATEGORIES)[number];
export const FUN_EMOTE_MS = 180_000;

export interface EmoteClip {
  id: string;
  src: string;
  fallback: string;
  loop: boolean;
  category: EmoteCategory;
  durationMs: number;
}

export interface EmoteManifest {
  poster: string;
  clips: EmoteClip[];
}

export interface ResolvedClip {
  src: string | null;
  loop: boolean;
  poster: string | null;
  durationMs: number;
}

const ONE_SHOT = new Set(["wave", "laugh", "laughing", "thumb", "thumbsup", "thumbs-up", "thumbs_up", "salute", "get-up", "lie-down", "pickup-and-throw", "kick", "stroll-drink", "patrol-wave"]);

const STATE_KEYS: Record<string, string[]> = {
  idle: ["idle", "rest"],
  listening: ["listening", "listen"],
  talking: ["talking", "talk", "speak", "speaking"],
  thinking: ["thinking", "think", "connecting", "connect"],
  wave: ["wave", "wake"],
  thumbsup: ["thumbsup", "thumbs-up", "thumbs_up", "thumb"],
  laugh: ["laugh", "laughing"],
  sleep: ["sleep", "asleep"],
  happy: ["happy"],
  laughing: ["laughing", "laugh"],
  surprised: ["surprised"],
  confused: ["confused"],
  excited: ["excited"],
  waving: ["waving", "wave"],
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

function sourcesOf(row: Record<string, unknown>): { src: string; fallback: string } {
  const webm = textField(row, ["file_webm", "webm"]);
  const mp4 = textField(row, ["file_mp4", "mp4"]);
  const generic = textField(row, ["src", "file", "path", "url"]);
  const src = webm || generic || mp4;
  const fallback = mp4 && mp4 !== src ? mp4 : "";
  return { src, fallback };
}

const CORE_IDS = new Set(["idle", "listening", "talking", "thinking", "speak", "speaking"]);
const GESTURE_IDS = new Set(["wave", "thumbsup", "thumbs-up", "laugh", "sleep", "salute"]);

export function categoryOf(id: string, explicit = ""): EmoteCategory {
  const named = explicit.trim().toLowerCase();
  if ((EMOTE_CATEGORIES as readonly string[]).includes(named)) return named as EmoteCategory;
  if (CORE_IDS.has(id)) return "core";
  if (GESTURE_IDS.has(id)) return "gesture";
  return "gesture";
}

function pushClip(
  clips: EmoteClip[],
  id: string,
  src: string,
  fallback: string,
  loop: boolean,
  category: string,
  durationMs: number,
): void {
  const key = id.trim().toLowerCase();
  if (!key || !src) return;
  if (clips.some((clip) => clip.id === key)) return;
  clips.push({
    id: key,
    src,
    fallback,
    loop,
    category: categoryOf(key, category),
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 4000,
  });
}

function clipsFromRows(rows: unknown[]): EmoteClip[] {
  const clips: EmoteClip[] = [];
  for (const item of rows) {
    const row = recordOf(item);
    if (!row) continue;
    const id = textField(row, ["id", "name", "emote"]);
    const sources = sourcesOf(row);
    const duration = typeof row.durationMs === "number" ? row.durationMs : 4000;
    pushClip(clips, id, sources.src, sources.fallback, loopOf(id, row), textField(row, ["category"]), duration);
  }
  return clips;
}

/** Read the emote manifest whichever shape the asset drop used. */
export function parseEmoteManifest(raw: unknown): EmoteManifest {
  if (Array.isArray(raw)) return { poster: "poppbot-new.jpg", clips: clipsFromRows(raw) };
  const record = recordOf(raw) ?? {};
  const poster = textField(record, ["poster", "avatar", "still", "image"]) || "poppbot-new.jpg";
  const bag = record.clips ?? record.emotes ?? record.states ?? record.animations;
  if (Array.isArray(bag)) return { poster, clips: clipsFromRows(bag) };
  const clips: EmoteClip[] = [];
  const table = recordOf(bag);
  if (table) {
    for (const [id, value] of Object.entries(table)) {
      if (typeof value === "string") {
        pushClip(clips, id, value, "", !ONE_SHOT.has(id.toLowerCase()), "", 4000);
        continue;
      }
      const row = recordOf(value);
      if (!row) continue;
      const sources = sourcesOf(row);
      const duration = typeof row.durationMs === "number" ? row.durationMs : 4000;
      pushClip(clips, id, sources.src, sources.fallback, loopOf(id, row), textField(row, ["category"]), duration);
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
  let requested = state.toLowerCase();
  if (requested === "asleep") requested = "sleep";
  if (requested === "speaking" || requested === "speak") requested = "talking";
  const keys = STATE_KEYS[requested] ?? [requested];
  for (const key of keys) {
    const clip = manifest.clips.find((item) => item.id === key);
    if (!clip) continue;
    const src = lookupClipUrl(urls, clip.src) ?? (clip.fallback ? lookupClipUrl(urls, clip.fallback) : null);
    if (src) return { src, loop: clip.loop, poster, durationMs: clip.durationMs };
  }
  return { src: null, loop: false, poster, durationMs: 4000 };
}

export type CallEmote = "idle" | "listening" | "talking" | "thinking";

export function emoteForPose(pose: "idle" | "listening" | "talking" | "connecting"): CallEmote {
  if (pose === "talking") return "talking";
  if (pose === "listening") return "listening";
  if (pose === "connecting") return "thinking";
  return "idle";
}

export function resolveClipById(manifest: EmoteManifest, id: string, urls: Map<string, string>): ResolvedClip {
  const poster = manifest.poster ? lookupClipUrl(urls, manifest.poster) : null;
  const clip = manifest.clips.find((item) => item.id === id.toLowerCase());
  if (!clip) return { src: null, loop: false, poster, durationMs: 4000 };
  const src = lookupClipUrl(urls, clip.src) ?? (clip.fallback ? lookupClipUrl(urls, clip.fallback) : null);
  return { src, loop: false, poster, durationMs: clip.durationMs };
}

export function groupEmotes(clips: EmoteClip[]): { category: EmoteCategory; clips: EmoteClip[] }[] {
  return EMOTE_CATEGORIES.map((category) => ({
    category,
    clips: clips.filter((clip) => clip.category === category),
  })).filter((group) => group.clips.length > 0);
}

export function thumbFor(clip: EmoteClip, urls: Map<string, string>): string | null {
  return lookupClipUrl(urls, `thumbs/${clip.id}.jpg`);
}

// "travel" (run-left / run-right) is deliberately absent: those clips only play while the actor wanders.
// "idle-fun" is included because pet-cat used to fall back to "gesture" and must stay pickable.
const FUN_CATEGORIES = new Set<EmoteCategory>(["gesture", "dance", "hero", "idle-fun"]);

/** Gesture, dance, hero and idle-fun clips. Core call states and travel clips stay out of the idle surprise. */
export function pickFunEmote(
  clips: EmoteClip[],
  random: () => number = Math.random,
  recent: readonly string[] = [],
): EmoteClip | null {
  const pool = clips.filter((clip) => FUN_CATEGORIES.has(clip.category));
  if (!pool.length) return null;
  const recentSet = new Set(recent);
  const fresh = pool.filter((clip) => !recentSet.has(clip.id));
  const candidates = fresh.length > 0 ? fresh : pool;
  const index = Math.min(candidates.length - 1, Math.floor(Math.max(0, Math.min(0.999999, random())) * candidates.length));
  return candidates[index] ?? null;
}

/** HTML media volume is 0 to 1. Older settings used 0.5–3, so those are scaled into this range. */
export function emoteElementVolume(voiceVolume: number): number {
  if (!Number.isFinite(voiceVolume)) return 1;
  const level = voiceVolume > 1 ? voiceVolume / 3 : voiceVolume;
  return Math.min(1, Math.max(0, level));
}
