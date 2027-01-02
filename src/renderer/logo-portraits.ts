// Logo-style portraits (fix32 E2): which roster bots show a free-floating logo instead of
// a framed character GIF, and how to center the VISIBLE logo inside its image.
import { useEffect, useState } from "react";
import type { CSSProperties } from "react";

/**
 * Roster ids whose portrait is a logo, not a character. An id listed here gets the frameless,
 * centered, free-floating treatment from logo-stage.css. Everything else keeps the framed card.
 */
export const LOGO_BOT_IDS: ReadonlySet<string> = new Set([
  "claude",
  "gemini",
  "upwork",
  "bambu",
  "bj",
  "bogo",
  "cad-crowd",
  "disney",
  "fiverr",
  "freelancer",
  "linkedin",
  "park-scout",
  "popp-consulting",
  "popp-custom",
  "popp-industries",
  "amazon",
  "home-assistant",
  "ring",
]);

export interface LogoOffset {
  /** Shift as a fraction of the square logo box (positive = right / down). */
  dx: number;
  dy: number;
}

/**
 * Offsets measured at build time (fix32 E2) from each bundled grok-avatar with the same rule as contentBounds,
 * so centering does not depend on a canvas read (which can be blocked for file:// assets).
 */
export const LOGO_OFFSETS: Record<string, LogoOffset> = {
  "claude": { dx: -0.0, dy: -0.0 },
  "gemini": { dx: -0.0, dy: -0.0 },
  "upwork": { dx: -0.0, dy: 0.0005 },
  "bambu": { dx: -0.0, dy: -0.0 },
  "bj": { dx: -0.0, dy: -0.0 },
  "bogo": { dx: -0.02, dy: -0.042 },
  "cad-crowd": { dx: -0.0, dy: -0.0 },
  "disney": { dx: -0.0, dy: 0.001 },
  "fiverr": { dx: -0.0, dy: 0.0005 },
  "freelancer": { dx: 0.001, dy: 0.0024 },
  "linkedin": { dx: -0.0, dy: 0.0024 },
  "park-scout": { dx: -0.0005, dy: 0.0005 },
  "popp-consulting": { dx: -0.0078, dy: 0.0322 },
  "popp-custom": { dx: 0.001, dy: 0.0342 },
  "popp-industries": { dx: -0.0005, dy: 0.0269 },
  "amazon": { dx: 0, dy: 0 },
  "home-assistant": { dx: 0, dy: 0 },
  "ring": { dx: 0, dy: 0 },
};

const ZERO: LogoOffset = { dx: 0, dy: 0 };

export function isLogoBot(botId: string): boolean {
  return LOGO_BOT_IDS.has(botId);
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const ALPHA_PARTIAL = 250; // any pixel below this means the image uses transparency
const ALPHA_VISIBLE = 24; // alpha at or above this counts as logo
const COLOR_DIFF = 40; // opaque images: distance from the corner background color

/** Bounding box of the visible logo in RGBA pixel data, or null when nothing is visible. */
export function contentBounds(data: ArrayLike<number>, w: number, h: number): Bounds | null {
  if (w <= 0 || h <= 0 || data.length < w * h * 4) return null;
  let hasAlpha = false;
  for (let i = 3; i < w * h * 4; i += 4) {
    if (data[i] < ALPHA_PARTIAL) {
      hasAlpha = true;
      break;
    }
  }
  let br = 0;
  let bg = 0;
  let bb = 0;
  if (!hasAlpha) {
    for (const [cx, cy] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
      const i = (cy * w + cx) * 4;
      br += data[i] / 4;
      bg += data[i + 1] / 4;
      bb += data[i + 2] / 4;
    }
  }
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const visible = hasAlpha
        ? data[i + 3] >= ALPHA_VISIBLE
        : Math.max(Math.abs(data[i] - br), Math.abs(data[i + 1] - bg), Math.abs(data[i + 2] - bb)) > COLOR_DIFF;
      if (!visible) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

/**
 * Offset that puts the visible logo at the center of a square box that shows the image with
 * object-fit: contain. cx/cy are the logo center as image fractions; w/side and h/side the fitted size.
 */
export function logoOffsetFromBounds(b: Bounds, w: number, h: number): LogoOffset {
  const cx = (b.minX + b.maxX + 1) / 2 / w;
  const cy = (b.minY + b.maxY + 1) / 2 / h;
  const side = Math.max(w, h);
  return { dx: -(cx - 0.5) * (w / side), dy: -(cy - 0.5) * (h / side) };
}

const MEASURE_MAX = 256;
const measured = new Map<string, Promise<LogoOffset>>();

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("portrait failed to load"));
    img.src = src;
  });
}

/** Measures the visible logo in an image. Returns zero offsets when the canvas is unreadable. */
export function measureLogoOffset(src: string): Promise<LogoOffset> {
  let pending = measured.get(src);
  if (!pending) {
    pending = (async () => {
      try {
        const img = await loadImage(src);
        const scale = Math.min(1, MEASURE_MAX / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return ZERO;
        ctx.drawImage(img, 0, 0, w, h);
        const bounds = contentBounds(ctx.getImageData(0, 0, w, h).data, w, h);
        return bounds ? logoOffsetFromBounds(bounds, w, h) : ZERO;
      } catch {
        return ZERO; // tainted canvas (file://) or load error: LOGO_OFFSETS is the fallback
      }
    })();
    measured.set(src, pending);
  }
  return pending;
}

/** Dev helper: run in the dev server console to get values for LOGO_OFFSETS. */
export async function measureAllLogoOffsets(portraits: Record<string, string>): Promise<Record<string, LogoOffset>> {
  const out: Record<string, LogoOffset> = {};
  for (const id of LOGO_BOT_IDS) {
    if (portraits[id]) out[id] = await measureLogoOffset(portraits[id]);
  }
  return out;
}

export interface LogoStageProps {
  "data-portrait-kind": "logo" | "character";
  style?: CSSProperties;
}

/** Spread the result onto <div className="popbot-gif-stage">. */
export function useLogoPortrait(botId: string, src: string): { isLogo: boolean; stageProps: LogoStageProps } {
  const isLogo = isLogoBot(botId);
  const fixed = LOGO_OFFSETS[botId];
  const [offset, setOffset] = useState<LogoOffset>(ZERO);
  useEffect(() => {
    if (!isLogo || fixed) {
      setOffset(ZERO);
      return undefined;
    }
    let live = true;
    void measureLogoOffset(src).then((o) => {
      if (live) setOffset(o);
    });
    return () => {
      live = false;
    };
  }, [isLogo, fixed, src]);
  if (!isLogo) return { isLogo, stageProps: { "data-portrait-kind": "character" } };
  const { dx, dy } = fixed ?? offset;
  const style = { "--logo-dx": String(+dx.toFixed(4)), "--logo-dy": String(+dy.toFixed(4)) } as CSSProperties;
  return { isLogo, stageProps: { "data-portrait-kind": "logo", style } };
}
