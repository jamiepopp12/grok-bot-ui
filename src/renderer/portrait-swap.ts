import { useEffect, useRef, useState } from "react";

/** Crossfade length when the displayed portrait changes. Keep <= 150 ms. */
export const PORTRAIT_FADE_MS = 150;
/** Safety: commit the swap anyway if decode never settles. */
const DECODE_TIMEOUT_MS = 1500;

export interface ShownPortrait { id: string; src: string }
export interface PortraitSwap { cur: ShownPortrait; prev: ShownPortrait | null; fading: boolean }

/**
 * Keeps the current portrait on screen until the target portrait is decoded, then swaps and
 * crossfades (<= PORTRAIT_FADE_MS). The src is never empty. Only the latest target wins.
 * `hold` freezes the displayed portrait (used while a transfer job is in flight).
 */
export function usePortraitSwap(id: string, src: string, hold = false): PortraitSwap {
  const [state, setState] = useState<PortraitSwap>({ cur: { id, src }, prev: null, fading: false });
  const curRef = useRef(state.cur);
  curRef.current = state.cur;
  const token = useRef(0);
  const fadeTimer = useRef<number | undefined>(undefined);
  const keep = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (hold) {
      token.current += 1; // cancel any pending swap, keep what is shown
      return;
    }
    if (curRef.current.id === id && curRef.current.src === src) {
      token.current += 1;
      return;
    }
    const mine = (token.current += 1);
    let settled = false;
    const commit = () => {
      if (settled || token.current !== mine) return;
      settled = true;
      window.clearTimeout(fadeTimer.current);
      const sameSrc = curRef.current.src === src;
      setState((s) => (sameSrc ? { cur: { id, src }, prev: null, fading: false } : { cur: { id, src }, prev: s.cur, fading: true }));
      if (!sameSrc) {
        fadeTimer.current = window.setTimeout(() => setState((s) => (s.fading ? { ...s, prev: null, fading: false } : s)), PORTRAIT_FADE_MS + 30);
      }
    };
    const img = new Image();
    keep.current = img; // keep the decoded image alive until the swap renders
    img.src = src;
    const timeout = window.setTimeout(commit, DECODE_TIMEOUT_MS);
    const done = () => { window.clearTimeout(timeout); commit(); };
    if (typeof img.decode === "function") img.decode().then(done, done);
    else { img.onload = done; img.onerror = done; }
    return () => window.clearTimeout(timeout);
  }, [id, src, hold]);

  useEffect(() => () => { token.current += 1; window.clearTimeout(fadeTimer.current); }, []);

  return state;
}
