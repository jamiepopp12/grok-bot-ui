import type { ScanConfig, ScanItem } from "../core/scan-types";
import type { EventDraft } from "./dedupe";
import type { Schedule } from "./schedule";
import type { ScanSecrets } from "./secrets";
import type { SourceState } from "./store";

export interface ScanContext {
  now: Date;
  reason: "startup" | "schedule" | "manual";
  config: ScanConfig;
  secrets: ScanSecrets;
  state: SourceState;
  fetch: typeof fetch;
  log: (line: string) => void;
  saveSecrets: (next: ScanSecrets) => void;
}

export interface ScanRunResult {
  ok: boolean;
  skipped?: "not_configured" | "stub";
  items: ScanItem[];
  events: EventDraft[];
  error?: string;
  notice?: string;
  apiCalls?: number;
  tokenExpiresAt?: string | null;
  cursor?: Record<string, unknown>;
  seenAdd?: string[];
  /** Ids in the document just fetched. These are kept even when the cap would drop them. */
  seenKeep?: string[];
}

export interface ScanModule {
  id: string;
  name: string;
  kind: "etsy" | "publix" | "ebay" | "http" | "health" | "weather" | "rates" | "canvas" | "imap" | "shopify";
  schedule(config: ScanConfig): Schedule;
  run(ctx: ScanContext): Promise<ScanRunResult>;
}
