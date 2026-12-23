import { BOTS } from "../bots/map";

export interface AvatarBinding {
  confirmedBotId: string;
}

export function initialAvatarBinding(defaultBotId = "popp-bot"): AvatarBinding {
  return { confirmedBotId: defaultBotId };
}

export type AvatarEvent =
  | { type: "job-verified"; botId: string }
  | { type: "status-idle"; defaultBotId?: string }
  | { type: "manual-select"; botId: string }
  | { type: "live-observed"; botId: string };

/**
 * The avatar follows a verified transfer/wake job, an explicit manual pick, or the return to idle.
 * Nothing else changes it, so a live window label can never pull a transferred call back to Popp Bot.
 */
export function nextAvatarBinding(current: AvatarBinding, event: AvatarEvent): AvatarBinding {
  if (event.type === "live-observed") {
    const botId = event.botId || "popp-bot";
    return botId === current.confirmedBotId ? current : { confirmedBotId: botId };
  }
  let target: string;
  if (event.type === "status-idle") target = event.defaultBotId || "popp-bot";
  else target = event.botId;
  if (!target || target === current.confirmedBotId) return current;
  return { confirmedBotId: target };
}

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

/**
 * The bot named by the live Grok Bot window. Several sidebar names at once are not a choice.
 * Informational only: do not feed this into nextAvatarBinding.
 */
export function liveBotFromLabels(titles: string[], labels: string[]): string | null {
  return onlyBot(titles) ?? onlyBot(labels);
}
