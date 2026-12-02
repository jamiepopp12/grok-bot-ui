export type CallGesture = "switch" | "start" | "hangup" | "timeout" | "manual-minimize" | "half-screen";

export interface OverlayEffect {
  minimize: boolean;
  hide: boolean;
  focusOverlay: boolean;
  move: boolean;
  resize: boolean;
  alwaysOnTop: boolean;
  bringPeerForward: boolean;
}

/** The desk does not cover other windows. Grok Bot is focused only by an explicit ask. */
export function focusTarget(_onCall: boolean): "self" {
  return "self";
}

/** Call start, switch, hang-up, and silence do not move, resize, or pin the window. */
export function overlayEffect(gesture: CallGesture): OverlayEffect {
  if (gesture === "manual-minimize") {
    return { minimize: true, hide: false, focusOverlay: false, move: false, resize: false, alwaysOnTop: false, bringPeerForward: false };
  }
  if (gesture === "half-screen") {
    return { minimize: false, hide: false, focusOverlay: false, move: true, resize: true, alwaysOnTop: false, bringPeerForward: false };
  }
  return { minimize: false, hide: false, focusOverlay: false, move: false, resize: false, alwaysOnTop: false, bringPeerForward: false };
}
