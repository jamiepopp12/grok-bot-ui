import { useEffect, useRef, useState } from "react";
import { loopSwapDelay } from "../../secretary/mouth";
import type { ResolvedClip } from "./manifest";
import { emoteElementVolume } from "./manifest";

const FADE_MS = 480;

/** Animated WebP keeps the alpha the VP9 encoder on this toolchain dropped. */
function WebpEmote({
  clip,
  label,
  onEnded,
}: {
  clip: ResolvedClip;
  label: string;
  onEnded?: () => void;
}) {
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  const shownRef = useRef(0);
  const startedRef = useRef(0);
  const playingMs = useRef(0);
  const liveSrc = useRef("");
  const [shown, setShown] = useState(0);
  const [sources, setSources] = useState<[string, string]>(["", ""]);
  const src = clip.src ?? "";
  useEffect(() => {
    if (!src) return;
    let cancelled = false;
    let endTimer = 0;
    const reveal = () => {
      if (cancelled || liveSrc.current === src) return;
      liveSrc.current = src;
      startedRef.current = performance.now();
      playingMs.current = clip.durationMs || 4000;
      setSources((existing) => {
        if (existing[shownRef.current] === src) return existing;
        const incoming = existing[0] === "" && existing[1] === "" ? 0 : shownRef.current === 0 ? 1 : 0;
        const next: [string, string] = [existing[0], existing[1]];
        next[incoming] = src;
        shownRef.current = incoming;
        queueMicrotask(() => setShown(incoming));
        return next;
      });
      if (!clip.loop) endTimer = window.setTimeout(() => endedRef.current?.(), clip.durationMs || 4000);
    };
    const delay = liveSrc.current && liveSrc.current !== src ? loopSwapDelay(performance.now() - startedRef.current, playingMs.current) : 0;
    const timer = window.setTimeout(reveal, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(endTimer);
    };
  }, [clip.durationMs, clip.loop, src]);
  return (
    <div className="emote-stage" data-emote="webp">
      {[0, 1].map((index) => (
        <img
          key={index}
          className="emote-video"
          data-visible={shown === index ? "true" : "false"}
          src={sources[index] || undefined}
          alt={index === shown ? label : ""}
        />
      ))}
    </div>
  );
}

/** Two hardware-decoded videos. The visible one fades in after its first frame, so the swap does not flash black. */
function VideoEmote({
  clip,
  label,
  volume = 1,
  onEnded,
}: {
  clip: ResolvedClip;
  label: string;
  volume?: number;
  onEnded?: () => void;
}) {
  const layerRef = useRef<Array<HTMLVideoElement | null>>([null, null]);
  const shownRef = useRef(0);
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  const [shown, setShown] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!clip.src) return;
    const incoming = shownRef.current === 0 ? 1 : 0;
    const video = layerRef.current[incoming];
    const current = layerRef.current[shownRef.current];
    if (!video) return;
    const already =
      current &&
      clip.loop &&
      !current.paused &&
      (current.currentSrc.endsWith(clip.src) || current.src.endsWith(clip.src));
    if (already) return;
    let cancelled = false;
    const reveal = () => {
      if (cancelled) return;
      shownRef.current = incoming;
      setShown(incoming);
      setFailed(false);
      window.setTimeout(() => {
        const outgoing = layerRef.current[incoming === 0 ? 1 : 0];
        if (outgoing && shownRef.current === incoming) outgoing.pause();
      }, FADE_MS);
    };
    const afterFrame = () => {
      if (cancelled) return;
      const withFrame = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
      if (withFrame.requestVideoFrameCallback) {
        withFrame.requestVideoFrameCallback(() => reveal());
        return;
      }
      reveal();
    };
    video.loop = clip.loop;
    video.muted = false;
    video.volume = emoteElementVolume(volume);
    video.preload = "auto";
    video.onended = () => {
      if (!clip.loop) endedRef.current?.();
    };
    const same = video.currentSrc.endsWith(clip.src) || video.src.endsWith(clip.src);
    if (!same) {
      video.src = clip.src;
      video.currentTime = 0;
    } else if (!clip.loop) {
      video.currentTime = 0;
    }
    const play = video.play();
    if (play) {
      play.then(afterFrame).catch(() => {
        video.muted = true;
        const retry = video.play();
        if (!retry) {
          afterFrame();
          return;
        }
        retry.then(afterFrame).catch(() => {
          if (!cancelled) setFailed(true);
        });
      });
    } else {
      afterFrame();
    }
    return () => {
      cancelled = true;
    };
  }, [clip.loop, clip.src, volume]);

  const still = !clip.src || failed;
  return (
    <div className="emote-stage" data-emote={still ? "still" : "clip"}>
      {[0, 1].map((index) => (
        <video
          key={index}
          ref={(node) => {
            layerRef.current[index] = node;
          }}
          className="emote-video"
          data-visible={shown === index && !still ? "true" : "false"}
          playsInline
          preload="auto"
          poster={clip.poster ?? undefined}
          aria-label={index === shown ? label : undefined}
        />
      ))}
      {still && clip.poster ? <img className="emote-still" src={clip.poster} alt={label} /> : null}
    </div>
  );
}

export function EmotePlayer(props: {
  clip: ResolvedClip;
  label: string;
  volume?: number;
  onEnded?: () => void;
}) {
  if (props.clip.src?.endsWith(".webp")) return <WebpEmote clip={props.clip} label={props.label} onEnded={props.onEnded} />;
  return <VideoEmote {...props} />;
}
