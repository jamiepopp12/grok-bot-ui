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
 * The avatar follows a verified transfer/wake job, an explicit manual pick, the return to idle,
 * or a bot observed in Grok Bot's live UI (window title / active row / chat header).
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
 * A label that marks the live / active / selected row or the chat header of the call.
 * A timer ("3:07"), or one of the live-call words.
 */
const LIVE_MARKER =
  /\b\d+:\d{2}\b|\blive\b|voice chat|\bin call\b|\bactive\b|\bselected\b|\bcalling\b|\bconnected\b|return to the voice chat|chat header|header:/i;

/**
 * The bot named by Grok Bot's live UI. Several bot names at once are not a choice.
 *  1. A window title naming a single bot.
 *  2. A live-marked label (timer, live, voice chat, in call, active, selected, calling, connected,
 *     return to the voice chat, chat header, header:) naming exactly one bot across the marked labels.
 *  3. Fallback: only one bot appears in all labels (e.g. the chat header).
 * Informational only: do not feed this into nextAvatarBinding for a stale guess; callers decide.
 */
export function liveBotFromLabels(titles: string[], labels: string[]): string | null {
  const fromTitle = onlyBot(titles);
  if (fromTitle) return fromTitle;
  const marked = labels.filter((label) => typeof label === "string" && LIVE_MARKER.test(label));
  const fromMarked = onlyBot(marked);
  if (fromMarked) return fromMarked;
  return onlyBot(labels);
}
