import { runsPerMonth } from "./cron";
import type { ScanConfig } from "../core/scan-types";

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

/** Assumed size of one short call. Real calls happen only for items not seen before. */
export const ESTIMATE_TOKENS_IN = 400;
export const ESTIMATE_TOKENS_OUT = 60;

/** New items a scan is expected to send per day. Faster polling does not multiply this. */
const EXPECTED_NEW_PER_DAY: Record<string, number> = {
  "reaper-deadline": 4,
  "reaper-variety": 2,
  "apu-snorerx": 0.2,
  hibbert: 0.1,
  "burns-brief": 0.4,
  "burns-alert": 0,
};

function expectedNewPerDay(watch: ScanConfig["watches"][number]): number {
  if (watch.id in EXPECTED_NEW_PER_DAY) return EXPECTED_NEW_PER_DAY[watch.id];
  if (watch.xaiMode === "us-famous") return 3;
  if (watch.module === "http") return 2;
  if (watch.module === "rates") return 0.4;
  if (watch.module === "health" || watch.module === "weather") return 0.1;
  return 0.2;
}

export function estimateMonthlyAi(config: ScanConfig): { expectedUsd: number; maxUsd: number } {
  let runs = 0;
  let items = 0;
  for (const watch of config.watches) {
    if (!watch.enabled || !watch.xai || watch.xaiMode === "off") continue;
    const expressions = [watch.cron, ...watch.crons].filter(Boolean);
    runs += runsPerMonth(expressions, watch.everyMinutes);
    items += expectedNewPerDay(watch) * 30;
  }
  return {
    expectedUsd: xaiCost(items * ESTIMATE_TOKENS_IN, items * ESTIMATE_TOKENS_OUT),
    maxUsd: xaiCost(runs * ESTIMATE_TOKENS_IN, runs * ESTIMATE_TOKENS_OUT),
  };
}
