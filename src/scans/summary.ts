import { XAI_CHAT_URL } from "../core/types";
import { redactText } from "./redact";

export const SUMMARY_MODEL = "grok-4.3";

export async function summarizeScan(input: {
  apiKey: string;
  source: string;
  items: { title: string; reason: string; important: boolean }[];
  fetchImpl: typeof fetch;
}): Promise<string | null> {
  const key = input.apiKey.trim();
  if (!key || !input.items.length) return null;
  const facts = input.items.slice(0, 20).map((item) => `${item.important ? "!" : "-"} ${item.title}: ${item.reason}`);
  try {
    const response = await input.fetchImpl(XAI_CHAT_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: SUMMARY_MODEL,
        messages: [
          { role: "system", content: "Summarize these scan alerts in two short sentences. Use only the facts given." },
          { role: "user", content: `${input.source}\n${facts.join("\n")}` },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const text = body.choices?.[0]?.message?.content?.trim() ?? "";
    return text ? redactText(text, [key]).slice(0, 600) : null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes(key)) return null;
    return null;
  }
}
