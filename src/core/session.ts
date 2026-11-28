import type { ApiMessage, ChatLine } from "./types";

export class Session {
  readonly messages: ChatLine[] = [];

  constructor(private readonly maxMessages = 40) {}

  add(role: ChatLine["role"], content: string, channel: ChatLine["channel"] = "typed"): void {
    const text = content.trim();
    if (!text) return;
    this.messages.push({ role, content: text, channel });
    if (this.messages.length > this.maxMessages) {
      this.messages.splice(0, this.messages.length - this.maxMessages);
    }
  }

  popLastUser(content: string): boolean {
    const last = this.messages[this.messages.length - 1];
    if (!last || last.role !== "user" || last.content !== content.trim()) return false;
    this.messages.pop();
    return true;
  }

  clear(): void {
    this.messages.splice(0, this.messages.length);
  }

  toApiMessages(systemPrompt: string): ApiMessage[] {
    return [
      { role: "system", content: systemPrompt },
      ...this.messages.map((line) => ({ role: line.role, content: line.content })),
    ];
  }
}
