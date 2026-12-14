/** grok-4.3 list price used only for the local spend cap. */
export const XAI_INPUT_USD_PER_MILLION = 1.25;
export const XAI_OUTPUT_USD_PER_MILLION = 2.5;

export interface XaiSpend {
  month: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
}

export function xaiCost(tokensIn: number, tokensOut: number): number {
  const cost = (tokensIn / 1_000_000) * XAI_INPUT_USD_PER_MILLION + (tokensOut / 1_000_000) * XAI_OUTPUT_USD_PER_MILLION;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export function monthKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value ?? "0000";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  return `${year}-${month}`;
}

export function freshSpend(month: string): XaiSpend {
  return { month, tokens_in: 0, tokens_out: 0, cost_usd: 0 };
}

export function addSpend(current: XaiSpend, tokensIn: number, tokensOut: number): XaiSpend {
  const cost = xaiCost(tokensIn, tokensOut);
  return {
    month: current.month,
    tokens_in: current.tokens_in + tokensIn,
    tokens_out: current.tokens_out + tokensOut,
    cost_usd: Math.round((current.cost_usd + cost) * 1_000_000) / 1_000_000,
  };
}

export function underCap(spent: number, cap: number): boolean {
  return cap > 0 && spent < cap;
}
