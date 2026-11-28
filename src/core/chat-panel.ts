import type { ChatLine } from "./types";

/** Voice lines stay out of the chat unless the setting is on. Typed lines always show. */
export function panelMessages(messages: ChatLine[], showVoiceTranscript: boolean): ChatLine[] {
  if (showVoiceTranscript) return messages;
  return messages.filter((message) => message.channel !== "voice");
}

export function showStreamingDraft(input: {
  channel: "voice" | "typed" | null;
  showVoiceTranscript: boolean;
  draft: string;
  thinking: boolean;
}): boolean {
  if (input.channel === "voice" && !input.showVoiceTranscript) return false;
  return Boolean(input.draft) || input.thinking;
}
