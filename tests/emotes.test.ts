import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emoteForPose, indexClipUrls, parseEmoteManifest, resolveClip } from "../src/renderer/emotes/manifest";

describe("emote clips", () => {
  const manifest = parseEmoteManifest({
    poster: "poppbot-new.jpg",
    clips: {
      idle: { file: "emotes/idle.webm", loop: true },
      listening: "emotes/listening.mp4",
      talking: { src: "emotes/talking.webm", loop: true },
      thinking: { path: "emotes/thinking.webm" },
      wave: { file: "emotes/wave.webm", loop: false },
    },
  });

  const urls = indexClipUrls({
    "/repo/assets/popbot/poppbot-new.jpg": "/assets/poster.jpg",
    "/repo/assets/popbot/emotes/idle.webm": "/assets/idle.webm",
    "/repo/assets/popbot/emotes/listening.mp4": "/assets/listening.mp4",
    "/repo/assets/popbot/emotes/talking.webm": "/assets/talking.webm",
    "/repo/assets/popbot/emotes/wave.webm": "/assets/wave.webm",
  });

  it("reads object and array manifests and keeps loop flags", () => {
    expect(manifest.poster).toBe("poppbot-new.jpg");
    expect(manifest.clips.find((clip) => clip.id === "idle")?.loop).toBe(true);
    expect(manifest.clips.find((clip) => clip.id === "wave")?.loop).toBe(false);
    const listed = parseEmoteManifest({
      avatar: "still.jpg",
      emotes: [{ name: "Laugh", file: "emotes/laugh.webm", loop: false }],
    });
    expect(listed.clips).toEqual([{ id: "laugh", src: "emotes/laugh.webm", fallback: "", loop: false }]);
  });

  it("maps call states onto clips and falls back to the still when a clip is missing", () => {
    expect(emoteForPose("connecting")).toBe("thinking");
    expect(emoteForPose("talking")).toBe("talking");
    expect(resolveClip(manifest, "talking", urls)).toMatchObject({ src: "/assets/talking.webm", loop: true, poster: "/assets/poster.jpg" });
    expect(resolveClip(manifest, "listening", urls).src).toBe("/assets/listening.mp4");
    expect(resolveClip(manifest, "thinking", urls)).toEqual({ src: null, loop: false, poster: "/assets/poster.jpg" });
    expect(resolveClip(manifest, "wave", urls)).toMatchObject({ src: "/assets/wave.webm", loop: false });
  });

  it("uses the shipped manifest: webm first, speaking is talking, sleep is idle", () => {
    const shipped = parseEmoteManifest(JSON.parse(readFileSync(new URL("../assets/popbot/manifest.json", import.meta.url), "utf8")));
    expect(shipped.clips).toHaveLength(8);
    expect(shipped.poster).toBe("poppbot-new.jpg");
    expect(shipped.clips.find((clip) => clip.id === "idle")).toMatchObject({ src: "emotes/idle.webm", fallback: "emotes/idle.mp4", loop: true });
    expect(shipped.clips.find((clip) => clip.id === "talking")?.loop).toBe(true);
    expect(shipped.clips.find((clip) => clip.id === "listening")?.loop).toBe(false);
    const urls = indexClipUrls({
      "/repo/assets/popbot/poppbot-new.jpg": "/poster.jpg",
      "/repo/assets/popbot/emotes/idle.webm": "/idle.webm",
      "/repo/assets/popbot/emotes/idle.mp4": "/idle.mp4",
      "/repo/assets/popbot/emotes/talking.webm": "/talking.webm",
      "/repo/assets/popbot/emotes/sleep.webm": "/sleep.webm",
    });
    expect(resolveClip(shipped, "sleep", urls)).toMatchObject({ src: "/idle.webm", loop: true, poster: "/poster.jpg" });
    expect(resolveClip(shipped, "speaking", urls)).toMatchObject({ src: "/talking.webm", loop: true });
    expect(emoteForPose("connecting")).toBe("thinking");
  });
});
