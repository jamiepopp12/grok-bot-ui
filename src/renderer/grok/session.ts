import { avatarScript, probeScript, readReplyScript, sendScript, type PageResult } from "../../grok/adapter";
import type { DeskBot } from "../../bots/map";

type GrokView = HTMLElement & {
  executeJavaScript: (code: string) => Promise<PageResult>;
  loadURL: (url: string) => void;
  getURL: () => string;
};

let view: GrokView | null = null;

export function registerGrokView(node: GrokView | null): void {
  view = node;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function openBot(bot: DeskBot): Promise<void> {
  if (!view || !bot.chatUrl) return;
  const current = view.getURL();
  if (current === bot.chatUrl) return;
  view.loadURL(bot.chatUrl);
  await sleep(600);
}

export async function pullAvatar(bot: DeskBot): Promise<string | null> {
  if (!view || !bot.chatUrl) return null;
  try {
    const result = await view.executeJavaScript(avatarScript());
    if (result?.ok && result.avatarUrl && /^https?:/i.test(result.avatarUrl)) return result.avatarUrl;
  } catch {
    return null;
  }
  return null;
}

export async function sendToBot(bot: DeskBot, text: string, signal?: AbortSignal): Promise<string> {
  if (!view || !bot.chatUrl) {
    throw new Error("Couldn't reach the chat. Open Settings, paste this bot's chat address, and press Save.");
  }
  await openBot(bot);
  const before = await view.executeJavaScript(readReplyScript()).catch(() => ({ ok: true, text: "" }));
  const sent = await view.executeJavaScript(sendScript(text));
  if (!sent?.ok) throw new Error(sent?.error || "Couldn't reach the chat.");
  const started = Date.now();
  let previous = before.text ?? "";
  while (Date.now() - started < 45_000) {
    if (signal?.aborted) throw new Error("cancelled");
    await sleep(700);
    const now = await view.executeJavaScript(readReplyScript()).catch(() => null);
    const reply = now?.text?.trim() ?? "";
    if (reply && reply !== previous && reply !== text.trim()) return reply;
    previous = reply || previous;
  }
  throw new Error("Couldn't reach the chat. No reply showed up on the page.");
}

export async function checkComposer(): Promise<string> {
  if (!view) return "Couldn't reach the chat. The pane is not open yet.";
  try {
    const result = await view.executeJavaScript(probeScript());
    return result?.ok ? "Message box found on this page." : result?.error || "Couldn't reach the chat.";
  } catch {
    return "Couldn't reach the chat. The page blocked the check.";
  }
}
