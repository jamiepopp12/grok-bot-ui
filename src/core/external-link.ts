/** User-clicked web links. Only https is allowed out of the app window. */
export function externalHttpsUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  return url.toString();
}

export const XAI_CONSOLE_URL = "https://console.x.ai/team/default/api-keys";

/** The click handler for an in-app link. It never lets the Electron window navigate. */
export function onExternalLinkClick(
  event: { preventDefault: () => void },
  href: string,
  openExternal: (url: string) => void,
): boolean {
  event.preventDefault();
  const url = externalHttpsUrl(href);
  if (!url) return false;
  openExternal(url);
  return true;
}
