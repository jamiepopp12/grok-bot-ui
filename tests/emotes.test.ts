import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emoteElementVolume, emoteForPose, groupEmotes, indexClipUrls, parseEmoteManifest, pickFunEmote, resolveClip } from "../src/renderer/emotes/manifest";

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
    expect(listed.clips).toEqual([{ id: "laugh", src: "emotes/laugh.webm", fallback: "", loop: false, category: "gesture", durationMs: 4000 }]);
  });

  it("maps call states onto clips and falls back to the still when a clip is missing", () => {
    expect(emoteForPose("connecting")).toBe("thinking");
    expect(emoteForPose("talking")).toBe("talking");
    expect(resolveClip(manifest, "talking", urls)).toMatchObject({ src: "/assets/talking.webm", loop: true, poster: "/assets/poster.jpg" });
    expect(resolveClip(manifest, "listening", urls).src).toBe("/assets/listening.mp4");
    expect(resolveClip(manifest, "thinking", urls)).toEqual({ src: null, loop: false, poster: "/assets/poster.jpg", durationMs: 4000 });
    expect(resolveClip(manifest, "wave", urls)).toMatchObject({ src: "/assets/wave.webm", loop: false });
  });

  it("uses the shipped manifest: transparent webp first, speaking is talking, sleep is idle", () => {
    const shipped = parseEmoteManifest(JSON.parse(readFileSync(new URL("../assets/popbot/manifest.json", import.meta.url), "utf8")));
    expect(shipped.clips).toHaveLength(45);
    expect(shipped.poster).toBe("poppbot-new.jpg");
    expect(shipped.clips.find((clip) => clip.id === "idle")).toMatchObject({ src: "emotes/idle.webm", fallback: "emotes/idle.mp4", loop: true });
    expect(shipped.clips.find((clip) => clip.id === "talking")?.loop).toBe(true);
    expect(shipped.clips.find((clip) => clip.id === "listening")?.loop).toBe(false);
    expect(shipped.clips.filter((clip) => clip.loop).map((clip) => clip.id).sort()).toEqual([
      "dance-groove",
      "dance-robot",
      "dance-shuffle",
      "hero-hover",
      "idle",
      "sleep",
      "talking",
    ]);
    const urls = indexClipUrls({
      "/repo/assets/popbot/poppbot-new.jpg": "/poster.jpg",
      "/repo/assets/popbot/emotes/idle.webm": "/idle.webm",
      "/repo/assets/popbot/emotes/idle.mp4": "/idle.mp4",
      "/repo/assets/popbot/emotes/talking.webm": "/talking.webm",
      "/repo/assets/popbot/emotes/sleep.webm": "/sleep.webm",
    });
    expect(resolveClip(shipped, "sleep", urls)).toMatchObject({ src: "/sleep.webm", loop: true, poster: "/poster.jpg" });
    expect(resolveClip(shipped, "speaking", urls)).toMatchObject({ src: "/talking.webm", loop: true });
    expect(emoteForPose("connecting")).toBe("thinking");
    expect(shipped.clips.find((clip) => clip.id === "wave")?.category).toBe("gesture");
    expect(shipped.clips.find((clip) => clip.id === "idle")?.category).toBe("core");
    const fun = pickFunEmote(shipped.clips, () => 0);
    expect(fun?.category).not.toBe("core");
    expect(groupEmotes(shipped.clips).map((group) => group.category)).toEqual(["core", "gesture", "dance", "hero", "travel", "idle-fun"]);
    for (let step = 0; step < shipped.clips.length; step += 1) {
      const fun = pickFunEmote(shipped.clips, () => step / shipped.clips.length);
      expect(["gesture", "dance", "hero", "idle-fun"]).toContain(fun?.category);
    }
    const dance = parseEmoteManifest([{ name: "spin", file_webm: "emotes/spin.webm", category: "dance", loop: false }]);
    expect(groupEmotes(dance.clips).map((group) => group.category)).toEqual(["dance"]);
    expect(dance.clips[0]?.category).toBe("dance");
    expect(emoteElementVolume(3)).toBe(1);
    expect(emoteElementVolume(0)).toBe(0);
    expect(emoteElementVolume(Number.NaN)).toBe(1);
  });
});
