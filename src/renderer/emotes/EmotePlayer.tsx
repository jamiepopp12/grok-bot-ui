import { useEffect, useRef, useState } from "react";
import { loopSwapDelay } from "../../secretary/mouth";
import type { ResolvedClip } from "./manifest";
import { emoteElementVolume } from "./manifest";

/** Keep in sync with --emote-fade in styles.css (.emote-stage). */
const FADE_MS = 480;
/** Give up on a clip that never becomes ready. */
const LOAD_TIMEOUT_MS = 12_000;
/** Reveal anyway if no frame callback arrives (hidden window, throttled timers, etc.). */
const FRAME_TIMEOUT_MS = 600;

export type SlotId = "A" | "B";
const SLOTS: readonly SlotId[] = ["A", "B"];

export interface SwapPlan {
  /** "keep" means the requested clip is already on the active slot, so do nothing. */
  action: "keep" | "swap";
  /** The slot that must show the next clip. Equals activeSlot when action is "keep". */
  incoming: SlotId;
  /** The slot that is paused after the crossfade. */
  outgoing: SlotId;
}

/**
 * Pure double-buffer planner.
 * Same clip id as the active one: keep. Otherwise load into the hidden slot and swap.
 * Clip ids are compared as plain strings, and null means nothing is loaded yet.
 */
export function planSwap(activeSlot: SlotId, activeClipId: string | null, nextClipId: string | null): SwapPlan {
  const other: SlotId = activeSlot === "A" ? "B" : "A";
  if (nextClipId === activeClipId) return { action: "keep", incoming: activeSlot, outgoing: other };
  return { action: "swap", incoming: other, outgoing: activeSlot };
}

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/** Animated WebP keeps the alpha the VP9 encoder on this toolchain dropped. Renders only the image layers; the parent owns the stage. */
function WebpLayer({
  clip,
  label,
  active,
  onEnded,
}: {
  clip: ResolvedClip;
  label: string;
  active: boolean;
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
  const src = active ? (clip.src ?? "") : "";
  useEffect(() => {
    if (!src) {
      liveSrc.current = "";
      return;
    }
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
    <>
      {[0, 1].map((index) => (
        <img
          key={index}
          className="emote-video"
          data-visible={active && shown === index ? "true" : "false"}
          src={sources[index] || undefined}
          alt={active && index === shown ? label : ""}
        />
      ))}
    </>
  );
}

/**
 * Two persistent <video> elements (A and B). They are never re-keyed or unmounted.
 * The next clip loads into the hidden one, starts playing, and is revealed on its first
 * rendered frame. The previous element is paused once the crossfade has finished.
 */
function DoubleBufferedEmote({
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
  const isWebp = Boolean(clip.src?.endsWith(".webp"));
  const videoSrc = isWebp ? null : clip.src;

  const videoRefs = useRef<Record<SlotId, HTMLVideoElement | null>>({ A: null, B: null });
  const activeSlotRef = useRef<SlotId>("A");
  const activeClipRef = useRef<string | null>(null);
  const pauseTimerRef = useRef(0);
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const durationRef = useRef(clip.durationMs);
  durationRef.current = clip.durationMs;

  const [shown, setShown] = useState<SlotId>("A");
  const [hasShown, setHasShown] = useState(false);
  const [failed, setFailed] = useState(false);
  const [webpMounted, setWebpMounted] = useState(isWebp);
  if (isWebp && !webpMounted) setWebpMounted(true);

  // Volume can change at any time without touching playback or the pending swap.
  useEffect(() => {
    const level = emoteElementVolume(volume);
    for (const slot of SLOTS) {
      const el = videoRefs.current[slot];
      if (!el) continue;
      el.muted = true;
      el.volume = level;
    }
  }, [volume]);

  useEffect(() => () => window.clearTimeout(pauseTimerRef.current), []);

  useEffect(() => {
    const refs = videoRefs.current;
    const src = videoSrc;

    if (!src) {
      window.clearTimeout(pauseTimerRef.current);
      refs.A?.pause();
      refs.B?.pause();
      activeClipRef.current = null;
      setFailed(false);
      return;
    }

    const plan = planSwap(activeSlotRef.current, activeClipRef.current, src);
    if (plan.action === "keep") {
      const current = refs[plan.incoming];
      if (current) current.loop = clip.loop;
      return;
    }

    const { incoming, outgoing } = plan;
    const video = refs[incoming];
    if (!video) return;

    window.clearTimeout(pauseTimerRef.current);

    let cancelled = false;
    const undos: Array<() => void> = [];
    const cancel = () => {
      cancelled = true;
      for (const undo of undos.splice(0)) undo();
      if (activeSlotRef.current !== incoming) video.pause();
    };
    const listen = (type: string, handler: () => void) => {
      video.addEventListener(type, handler);
      undos.push(() => video.removeEventListener(type, handler));
    };
    const after = (ms: number, handler: () => void) => {
      const timer = window.setTimeout(handler, ms);
      undos.push(() => window.clearTimeout(timer));
      return timer;
    };

    const fail = () => {
      if (cancelled) return;
      cancel();
      video.pause();
      refs[outgoing]?.pause();
      activeClipRef.current = null;
      setFailed(true);
      if (!clip.loop) after(durationRef.current || 4000, () => endedRef.current?.());
    };

    const reveal = () => {
      if (cancelled) return;
      activeSlotRef.current = incoming;
      activeClipRef.current = src;
      setShown(incoming);
      setHasShown(true);
      setFailed(false);
      pauseTimerRef.current = window.setTimeout(() => {
        if (activeSlotRef.current === incoming) refs[outgoing]?.pause();
      }, FADE_MS + 60);
    };

    const awaitFrame = () => {
      if (cancelled) return;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        reveal();
      };
      after(FRAME_TIMEOUT_MS, finish);
      const withFrame = video as FrameVideo;
      if (typeof withFrame.requestVideoFrameCallback === "function") {
        const handle = withFrame.requestVideoFrameCallback(() => finish());
        undos.push(() => withFrame.cancelVideoFrameCallback?.(handle));
      } else {
        let second = 0;
        const first = window.requestAnimationFrame(() => {
          second = window.requestAnimationFrame(finish);
        });
        undos.push(() => {
          window.cancelAnimationFrame(first);
          window.cancelAnimationFrame(second);
        });
      }
    };

    const begin = () => {
      if (cancelled) return;
      const attempt = video.play();
      if (!attempt) {
        awaitFrame();
        return;
      }
      attempt.then(awaitFrame).catch(() => {
        if (cancelled) return;
        video.muted = true;
        const retry = video.play();
        if (!retry) {
          awaitFrame();
          return;
        }
        retry.then(awaitFrame).catch(fail);
      });
    };

    // Prepare the hidden element.
    video.pause();
    video.loop = clip.loop;
    video.muted = true;
    video.volume = emoteElementVolume(volumeRef.current);
    video.preload = "auto";
    if (video.dataset.clipSrc !== src || video.error) {
      video.dataset.clipSrc = src;
      video.src = src;
      video.load();
    } else {
      try {
        video.currentTime = 0;
      } catch {
        // Not seekable yet. It will start from 0 anyway.
      }
    }

    // Wait for loadeddata or canplaythrough, then play.
    let started = false;
    const onReady = () => {
      if (started || cancelled) return;
      started = true;
      begin();
    };
    listen("error", fail);
    if (video.readyState >= 2) {
      onReady();
    } else {
      listen("loadeddata", onReady);
      listen("canplaythrough", onReady);
      after(LOAD_TIMEOUT_MS, () => {
        if (!started) fail();
      });
    }

    return cancel;
  }, [videoSrc, clip.loop]);

  const still = !isWebp && (!videoSrc || failed);

  const handleEnded = (slot: SlotId, el: HTMLVideoElement) => {
    if (slot === activeSlotRef.current && !el.loop) endedRef.current?.();
  };
  const handleError = (slot: SlotId) => {
    if (slot !== activeSlotRef.current || !activeClipRef.current) return;
    activeClipRef.current = null;
    setFailed(true);
  };

  return (
    <div className="emote-stage" data-emote={isWebp ? "webp" : still ? "still" : "clip"}>
      {SLOTS.map((slot) => (
        <video
          key={slot}
          ref={(node) => {
            videoRefs.current[slot] = node;
          }}
          className="emote-video"
          data-slot={slot}
          data-visible={hasShown && shown === slot && !still && !isWebp ? "true" : "false"}
          muted={true}
          playsInline
          disablePictureInPicture
          preload="auto"
          aria-label={shown === slot ? label : undefined}
          aria-hidden={shown === slot ? undefined : true}
          onEnded={(event) => handleEnded(slot, event.currentTarget)}
          onError={() => handleError(slot)}
        />
      ))}
      {webpMounted ? <WebpLayer clip={clip} label={label} active={isWebp} onEnded={onEnded} /> : null}
      {clip.poster ? (
        <img
          className="emote-still"
          data-visible={still || (!hasShown && !isWebp) ? "true" : "false"}
          src={clip.poster}
          alt={still ? label : ""}
        />
      ) : null}
    </div>
  );
}

export function EmotePlayer(props: {
  clip: ResolvedClip;
  label: string;
  volume?: number;
  onEnded?: () => void;
}) {
  return <DoubleBufferedEmote {...props} />;
}
