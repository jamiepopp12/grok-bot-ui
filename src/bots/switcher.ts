/** Opens a bot chat. Official docs have no link that starts or ends a voice call. */
export function summonTarget(chatUrl: string): { ok: true; url: string } | { ok: false; error: "bad_link" } {
  let url: URL;
  try {
    url = new URL(chatUrl);
  } catch {
    return { ok: false, error: "bad_link" };
  }
  if (url.protocol !== "grokbot:" || url.hostname !== "app" || url.pathname !== "/v1/agent") {
    return { ok: false, error: "bad_link" };
  }
  const id = url.searchParams.get("id")?.trim() ?? "";
  if (!id || url.searchParams.has("text") || url.pathname.includes("prompt")) return { ok: false, error: "bad_link" };
  return { ok: true, url: `grokbot://app/v1/agent?id=${encodeURIComponent(id)}` };
}

export const CALL_START = "tap" as const;
export const CALL_END = "fallback" as const;
