import { BOTS } from "../bots/map";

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

function onlyBot(labels: string[]): string | null {
  const hits = new Set<string>();
  for (const label of labels) {
    const text = label.toLowerCase();
    const matched = BOTS.filter((bot) => {
      if (bot.id === "popp-bot") return false;
      return [bot.name, bot.wakePhrase, ...bot.aliases].some((name) => name.length > 2 && text.includes(name.toLowerCase()));
    });
    if (matched.length === 1) hits.add(matched[0].id);
  }
  if (hits.size === 1) return [...hits][0];
  return null;
}

/** The bot named by the live Grok Bot window. Several sidebar names at once are not a choice. */
export function liveBotFromLabels(titles: string[], labels: string[]): string | null {
  return onlyBot(titles) ?? onlyBot(labels);
}
