import type { EtsySecrets } from "../secrets";
import { redactText } from "../redact";
import { formatEtIso } from "../time";

export const ETSY_TOKEN_URL = "https://api.etsy.com/v3/public/oauth/token";

export interface EtsyToken {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

export function receiptsUrl(shopId: string, offset: number): string {
  const url = new URL(`https://openapi.etsy.com/v3/application/shops/${encodeURIComponent(shopId)}/receipts`);
  url.searchParams.set("was_shipped", "false");
  url.searchParams.set("limit", "100");
  url.searchParams.set("offset", String(offset));
  return url.toString();
}

export function reviewsUrl(shopId: string, minCreated: number, offset: number): string {
  const url = new URL(`https://openapi.etsy.com/v3/application/shops/${encodeURIComponent(shopId)}/reviews`);
  url.searchParams.set("limit", "100");
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("min_created", String(minCreated));
  return url.toString();
}

export function listingsUrl(shopId: string, state: "inactive" | "sold_out", offset: number): string {
  const url = new URL(`https://openapi.etsy.com/v3/application/shops/${encodeURIComponent(shopId)}/listings`);
  url.searchParams.set("state", state);
  url.searchParams.set("limit", "100");
  url.searchParams.set("offset", String(offset));
  return url.toString();
}

export function etsyHeaders(keystring: string, accessToken: string, sharedSecret = ""): Record<string, string> {
  const key = sharedSecret ? `${keystring}:${sharedSecret}` : keystring;
  return {
    "x-api-key": key,
    authorization: `Bearer ${accessToken}`,
    accept: "application/json",
  };
}

export async function refreshEtsyToken(input: {
  secrets: EtsySecrets;
  now: Date;
  fetchImpl: typeof fetch;
}): Promise<EtsyToken> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: input.secrets.keystring,
    refresh_token: input.secrets.refreshToken,
  });
  let response: Response;
  try {
    response = await input.fetchImpl(ETSY_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Etsy token refresh failed";
    throw new Error(redactText(message, [input.secrets.keystring, input.secrets.refreshToken, input.secrets.sharedSecret, input.secrets.accessToken]));
  }
  const text = await response.text();
  if (!response.ok) {
    throw new Error(redactText(`Etsy token refresh returned ${response.status}`, [input.secrets.keystring, input.secrets.refreshToken, text]));
  }
  let parsed: { access_token?: string; refresh_token?: string; expires_in?: number };
  try {
    parsed = JSON.parse(text) as { access_token?: string; refresh_token?: string; expires_in?: number };
  } catch {
    throw new Error("Etsy token refresh returned an unreadable body");
  }
  if (!parsed.access_token) throw new Error("Etsy token refresh did not return an access token");
  const expiresIn = parsed.expires_in && parsed.expires_in > 0 ? parsed.expires_in : 3600;
  return {
    accessToken: parsed.access_token,
    refreshToken: parsed.refresh_token || input.secrets.refreshToken,
    expiresAt: formatEtIso(new Date(input.now.getTime() + expiresIn * 1000)),
  };
}

export function tokenDue(expiresAt: string | null, now: Date): boolean {
  if (!expiresAt) return true;
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return true;
  return ms - now.getTime() < 5 * 60_000;
}

export async function etsyGet<T>(url: string, headers: Record<string, string>, fetchImpl: typeof fetch, secrets: string[]): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Etsy request failed";
    throw new Error(redactText(message, secrets));
  }
  const text = await response.text();
  if (!response.ok) throw new Error(redactText(`Etsy returned ${response.status}`, [...secrets, text]));
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("Etsy returned an unreadable body");
  }
}
