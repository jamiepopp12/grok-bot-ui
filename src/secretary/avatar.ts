/**
 * Grok Bot's call window does not expose a stable avatar image through UI Automation.
 * The roster portrait shipped with Popp Bot is the source. A missing portrait uses Popp Bot.
 */
export function transferredAvatar(
  botId: string,
  portraits: Record<string, string>,
  fallback: string,
): { src: string; source: "roster" | "fallback" } {
  const src = portraits[botId];
  if (src) return { src, source: "roster" };
  return { src: fallback, source: "fallback" };
}
