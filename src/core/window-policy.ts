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

/** A live Grok Bot call belongs in the desktop app. Popp Bot belongs in this window. */
export function focusTarget(onCall: boolean): "grok" | "self" {
  return onCall ? "grok" : "self";
}

/** Call start, switch, hang-up, and silence do not move or resize either window. */
export function overlayEffect(gesture: CallGesture): OverlayEffect {
  if (gesture === "manual-minimize") {
    return { minimize: true, hide: false, focusOverlay: false, move: false, resize: false, alwaysOnTop: false, bringPeerForward: false };
  }
  if (gesture === "half-screen") {
    return { minimize: false, hide: false, focusOverlay: false, move: true, resize: true, alwaysOnTop: false, bringPeerForward: false };
  }
  return { minimize: false, hide: false, focusOverlay: false, move: false, resize: false, alwaysOnTop: true, bringPeerForward: true };
}
