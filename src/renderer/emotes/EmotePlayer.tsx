import { useEffect, useRef, useState } from "react";
import type { ResolvedClip } from "./manifest";

const FADE_MS = 280;

/** Two hardware-decoded videos. The visible one fades in; the other pauses after the fade. */
export function EmotePlayer({ clip, label, onEnded }: { clip: ResolvedClip; label: string; onEnded?: () => void }) {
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
    if (!video) return;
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
    video.loop = clip.loop;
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
      play.then(reveal).catch(() => {
        if (!cancelled) setFailed(true);
      });
    } else {
      reveal();
    }
    return () => {
      cancelled = true;
    };
  }, [clip.loop, clip.src]);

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
          muted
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
