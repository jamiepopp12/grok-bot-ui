import { indexClipUrls, parseEmoteManifest, type EmoteManifest } from "./manifest";

const clipFiles = import.meta.glob(
  ["../../../assets/popbot/emotes/*.{webm,mp4,webp}", "../../../assets/popbot/thumbs/*.{jpg,jpeg,png}", "../../../assets/popbot/poppbot-new.jpg"],
  { eager: true, query: "?url", import: "default" },
) as Record<string, string>;

const manifestFiles = import.meta.glob("../../../assets/popbot/manifest.json", { eager: true }) as Record<
  string,
  { default?: unknown }
>;

export function popbotLibrary(): { manifest: EmoteManifest; urls: Map<string, string> } {
  const raw = Object.values(manifestFiles)[0]?.default ?? {};
  return { manifest: parseEmoteManifest(raw), urls: indexClipUrls(clipFiles) };
}
