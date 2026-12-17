/** How long a transfer ignores a still-live poll while Grok Bot is restored and the next call starts. */
export const HANDOFF_MS = 6_000;

/** Chromium drops its web tree while the window is minimized. Maximize before any click. */
export function grokNeedsMaximize(iconic: boolean, zoomed: boolean): boolean {
  return iconic || !zoomed;
}

/**
 * Call button in a maximized Grok Bot window.
 * At 120 DPI it sits 333px left of the client right and 48px above the client bottom.
 */
export function maximizedCallPoint(clientRight: number, clientBottom: number, dpi: number): { x: number; y: number } {
  const scale = Number.isFinite(dpi) && dpi > 0 ? dpi / 120 : 1;
  return {
    x: Math.round(clientRight - 333 * scale),
    y: Math.round(clientBottom - 48 * scale),
  };
}
