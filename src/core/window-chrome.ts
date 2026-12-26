/** The title bar always receives clicks. Roaming must not turn the window click-through. */
export function chromeMousePassthrough(): false {
  return false;
}

export type WindowControlEffect = "minimize" | "toggle-maximize" | "close" | "toggle-fullscreen" | "none";

/** What a title-bar button does. Close, minimize, and maximize are real window actions. */
export function windowControlEffect(action: string): WindowControlEffect {
  if (action === "minimize") return "minimize";
  if (action === "maximize") return "toggle-maximize";
  if (action === "close") return "close";
  if (action === "fullscreen") return "toggle-fullscreen";
  return "none";
}

/** Muted call audio is session level 0. Unmute restores the saved level, still capped at 1. */
export function muteSessionLevel(muted: boolean, saved: number): number {
  if (muted) return 0;
  if (!Number.isFinite(saved)) return 1;
  return Math.min(1, Math.max(0, saved));
}
