/** True when the foreground window is Grok Bot, not this app. */
export function foregroundIsGrok(processName: string): boolean {
  const name = processName.trim().toLowerCase().replace(/\.exe$/, "");
  if (!name || name.includes("grokbotui") || name.includes("grok ui")) return false;
  return name === "grok bot" || name.includes("grok bot");
}

/** Above Grok Bot at all times when the setting is on. Not only during a live call. */
export function coverLevel(stayAboveGrok: boolean): "screen-saver" | "off" {
  return stayAboveGrok ? "screen-saver" : "off";
}
