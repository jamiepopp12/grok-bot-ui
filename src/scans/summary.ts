import { XAI_CHAT_URL } from "../core/types";
import { redactText } from "./redact";
import { underCap, xaiCost } from "./xai-cost";

export const SUMMARY_MODEL = "grok-4.3";

export interface XaiChatResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  skipped?: "cap" | "key";
}

export async function xaiChat(input: {
  apiKey: string;
  system: string;
  user: string;
  fetchImpl: typeof fetch;
  spentUsd: number;
  capUsd: number;
}): Promise<XaiChatResult> {
  const key = input.apiKey.trim();
  if (!key) return { text: "", tokensIn: 0, tokensOut: 0, costUsd: 0, skipped: "key" };
  if (!underCap(input.spentUsd, input.capUsd)) return { text: "", tokensIn: 0, tokensOut: 0, costUsd: 0, skipped: "cap" };
  try {
    const response = await input.fetchImpl(XAI_CHAT_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: SUMMARY_MODEL,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.user },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { text: "", tokensIn: 0, tokensOut: 0, costUsd: 0 };
    const body = (await response.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const text = redactText(body.choices?.[0]?.message?.content?.trim() ?? "", [key]).slice(0, 600);
    const tokensIn = body.usage?.prompt_tokens ?? Math.ceil((input.system.length + input.user.length) / 4);
    const tokensOut = body.usage?.completion_tokens ?? Math.ceil(text.length / 4);
    return { text, tokensIn, tokensOut, costUsd: xaiCost(tokensIn, tokensOut) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes(key)) return { text: "", tokensIn: 0, tokensOut: 0, costUsd: 0 };
    return { text: "", tokensIn: 0, tokensOut: 0, costUsd: 0 };
  }
}

export async function summarizeScan(input: {
  apiKey: string;
  source: string;
  items: { title: string; reason: string; important: boolean }[];
  fetchImpl: typeof fetch;
  spentUsd?: number;
  capUsd?: number;
}): Promise<XaiChatResult> {
  const facts = input.items.slice(0, 20).map((item) => `${item.important ? "!" : "-"} ${item.title}: ${item.reason}`);
  return xaiChat({
    apiKey: input.apiKey,
    system: "Summarize these scan alerts in two short sentences. Use only the facts given.",
    user: `${input.source}\n${facts.join("\n")}`,
    fetchImpl: input.fetchImpl,
    spentUsd: input.spentUsd ?? 0,
    capUsd: input.capUsd ?? 1,
  });
}
