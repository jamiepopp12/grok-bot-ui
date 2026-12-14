/** View of a scan the window can show. No API keys, tokens, or webhook secrets. */

export interface ScanItem {
  id: string;
  shop?: string;
  type: string;
  title: string;
  at: string;
  important: boolean;
  reason: string;
}

export interface ScanEventLine {
  event_id: string;
  source: string;
  shop: string;
  type: string;
  title: string;
  detected_at: string;
  important: boolean;
  woke_bot: { bot: string; at: string; http_status: number } | null;
}

export interface ScanCounts {
  items: number;
  new: number;
  important: number;
}

export interface ScanShopView {
  name: string;
  shopId: string;
  enabled: boolean;
}

export type WatchModule = "http" | "health" | "weather" | "rates" | "canvas" | "imap" | "shopify";
export type XaiMode = "off" | "summary" | "us-famous";

export interface HttpWatchView {
  id: string;
  name: string;
  bot: string;
  url: string;
  jsonPath: string;
  keyword: string;
  everyMinutes: number;
  enabled: boolean;
  wakeBot: string;
  cron: string;
  crons: string[];
  xai: boolean;
  xaiMode: XaiMode;
  module: WatchModule;
}

export interface ScanSourceView {
  id: string;
  name: string;
  kind: "etsy" | "publix" | "ebay" | "http" | "health" | "weather" | "rates" | "canvas" | "imap" | "shopify";
  bot: string;
  watchId: string;
  xai: boolean;
  xaiMode: XaiMode;
  module: WatchModule | "";
  cron: string;
  crons: string[];
  enabled: boolean;
  everyMinutes: number | null;
  daily: string;
  thursday: string;
  saturday: string;
  saturdayRecheck: boolean;
  postalCodes: string[];
  favorites: string[];
  shops: ScanShopView[];
  phase: "ok" | "error" | "idle" | "disabled" | "not_configured" | "stub";
  lastRunAt: string | null;
  lastOkAt: string | null;
  nextRunAt: string | null;
  lastError: string | null;
  apiCallsToday: number;
  tokenExpiresAt: string | null;
  counts: ScanCounts;
  items: ScanItem[];
  events: ScanEventLine[];
  wakeBot: string;
  wakeSaved: boolean;
  notice: string;
  summary: string;
  url: string;
  jsonPath: string;
  keyword: string;
}

export interface ScanSnapshot {
  engineVersion: string;
  updatedAt: string | null;
  summaries: boolean;
  xaiSaved: boolean;
  etsy: {
    keySaved: boolean;
    secretSaved: boolean;
    accessSaved: boolean;
    refreshSaved: boolean;
  };
  ebay: {
    clientSaved: boolean;
    secretSaved: boolean;
    refreshSaved: boolean;
  };
  sources: ScanSourceView[];
  stays: { bot: string; name: string; reason: string }[];
  xaiCapUsd: number;
  xaiEstimateUsd: number;
  xaiEstimateMaxUsd: number;
  xaiUsage: { month: string; tokensIn: number; tokensOut: number; costUsd: number };
  canvasSaved: boolean;
  imapSaved: boolean;
}

export interface ScanConfig {
  summaries: boolean;
  etsy: {
    enabled: boolean;
    everyMinutes: number;
    wakeBot: string;
    shops: ScanShopView[];
    shopWakes: { bot: string; shop: string }[];
  };
  publix: {
    enabled: boolean;
    daily: string;
    thursday: string;
    saturday: string;
    saturdayRecheck: boolean;
    postalCodes: string[];
    favorites: string[];
    wakeBot: string;
  };
  ebay: {
    enabled: boolean;
    everyMinutes: number;
    wakeBot: string;
  };
  watches: HttpWatchView[];
  /** Monthly xAI ceiling in USD. A call is skipped once this month's cost reaches it. */
  xaiCapUsd: number;
}

export type ScanSecretPatch =
  | {
      kind: "etsy";
      keystring?: string;
      sharedSecret?: string;
      accessToken?: string;
      refreshToken?: string;
      clear?: ("keystring" | "sharedSecret" | "accessToken" | "refreshToken")[];
    }
  | { kind: "etsy-import"; text: string }
  | {
      kind: "ebay";
      clientId?: string;
      clientSecret?: string;
      refreshToken?: string;
      clear?: ("clientId" | "clientSecret" | "refreshToken")[];
    }
  | { kind: "xai"; key?: string; clear?: boolean }
  | { kind: "wake"; source: string; url?: string; bearer?: string; clear?: boolean }
  | { kind: "canvas"; token?: string; clear?: boolean }
  | { kind: "imap"; user?: string; password?: string; clear?: boolean };

export interface ScanCommandResult {
  ok: boolean;
  message: string;
}
