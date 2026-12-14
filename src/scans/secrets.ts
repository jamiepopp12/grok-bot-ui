export interface EtsySecrets {
  keystring: string;
  sharedSecret: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string | null;
}

export interface ScanSecrets {
  etsy: EtsySecrets;
  ebay: { clientId: string; clientSecret: string; refreshToken: string };
  xaiKey: string;
  wakes: Record<string, { url: string; bearer: string }>;
}

export function emptySecrets(): ScanSecrets {
  return {
    etsy: { keystring: "", sharedSecret: "", accessToken: "", refreshToken: "", expiresAt: null },
    ebay: { clientId: "", clientSecret: "", refreshToken: "" },
    xaiKey: "",
    wakes: {},
  };
}

export function etsyConfigured(secrets: ScanSecrets): boolean {
  return Boolean(secrets.etsy.keystring.trim() && secrets.etsy.refreshToken.trim());
}

export function ebayConfigured(secrets: ScanSecrets): boolean {
  return Boolean(secrets.ebay.clientId.trim() && secrets.ebay.clientSecret.trim());
}

export function loadScanSecrets(raw: unknown): ScanSecrets {
  const base = emptySecrets();
  if (!raw || typeof raw !== "object") return base;
  const record = raw as Partial<ScanSecrets>;
  return {
    etsy: { ...base.etsy, ...(record.etsy ?? {}) },
    ebay: { ...base.ebay, ...(record.ebay ?? {}) },
    xaiKey: typeof record.xaiKey === "string" ? record.xaiKey : "",
    wakes: record.wakes && typeof record.wakes === "object" ? record.wakes : {},
  };
}
