/** SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE. Z-order only, so Jamie can still move, resize, minimize, and close. */
export const POPP_ZORDER_FLAGS = 0x0001 | 0x0002 | 0x0010;

export function poppCoverLeavesControl(flags: number): boolean {
  const showWindow = 0x0040;
  return (flags & 0x0001) !== 0 && (flags & 0x0002) !== 0 && (flags & 0x0010) !== 0 && (flags & showWindow) === 0;
}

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
