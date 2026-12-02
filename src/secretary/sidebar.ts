export interface SidebarBot {
  id: string;
  name: string;
  aliases?: string[];
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Sidebar buttons are named after the bot, then a status suffix:
 * "PoppBot", "PoppBot, Working", "Comic Book Guy - Technology, Unread activity, Working".
 * Match the bot as a prefix, not as a substring later in the label.
 */
export function sidebarScore(buttonName: string, query: string): number {
  const label = normalize(buttonName);
  const want = normalize(query);
  if (!label || !want) return 0;
  if (label === want) return 1000 + want.length;
  const compactLabel = label.replace(/[^a-z0-9]/g, "");
  const compactWant = want.replace(/[^a-z0-9]/g, "");
  if (compactLabel && compactLabel === compactWant) return 900 + want.length;
  const separators = [`${want} `, `${want},`, `${want} -`, `${want}-`];
  if (separators.some((prefix) => label.startsWith(prefix))) return 800 + want.length;
  return 0;
}

export function bestSidebarButton(buttons: string[], queries: string[]): { name: string; score: number } | null {
  let best: { name: string; score: number } | null = null;
  for (const name of buttons) {
    let score = 0;
    for (const query of queries) score = Math.max(score, sidebarScore(name, query));
    if (score > 0 && (!best || score > best.score)) best = { name, score };
  }
  return best;
}

/** Names to look for on the Grok Bot sidebar. PoppBot is the default voice, with no space. */
export function sidebarQueries(bot: SidebarBot): string[] {
  const names = [bot.name, ...(bot.aliases ?? [])];
  if (bot.id === "popp-bot") names.unshift("PoppBot");
  const compact = bot.name.replace(/[^a-z0-9]/gi, "");
  if (compact) names.push(compact);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const name of names) {
    const key = normalize(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(name.trim());
  }
  return unique;
}
