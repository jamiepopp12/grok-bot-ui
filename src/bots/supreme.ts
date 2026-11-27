/** Supreme Leader, the only bot shipped in Grok Bot UI V1. */

export const SUPREME_LEADER_ID = "supreme-leader";
export const SUPREME_LEADER_NAME = "Supreme Leader";
export const SUPREME_AGENT_ID = "56454737-f1fe-4eeb-846f-de573520f8e8";

/** Opens the installed Grok Bot desktop app on this agent. */
export const SUPREME_APP_LINK = `grokbot://app/v1/agent?id=${SUPREME_AGENT_ID}`;

/**
 * Fills that agent's composer. The Grok Bot docs say this does not send,
 * and only if the composer is empty. Text is one line, 1000 characters max.
 */
export function supremePromptLink(text: string): string {
  const single = text.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 1000);
  return `grokbot://app/v1/prompt?id=${SUPREME_AGENT_ID}&text=${encodeURIComponent(single)}`;
}

/** Handed to the orchestrator when the request was placed and there is no reply to speak. */
export const SENT_TO_BOT = "\u2060";

export const CLEANUP_SYSTEM =
  "Rewrite the spoken words into one clear, concise request. Fix mishearings. Drop filler. Keep the intent and every specific name, number, and detail. Do not add anything the speaker did not say. Do not answer. Output only the rewritten request.";

/** Kept for the optional cleanup setting. The desk does not type this into Grok Bot. */
export function cleanupRequest(heard: string): { role: "system" | "user"; content: string }[] {
  return [
    { role: "system", content: CLEANUP_SYSTEM },
    { role: "user", content: heard },
  ];
}
