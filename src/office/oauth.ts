import { createHash, randomBytes } from "node:crypto";
import type { OfficeProvider, StoredAccount } from "./types";

export const OAUTH_PORT = 47332;
export const OAUTH_REDIRECT = "http://127.0.0.1:47332/oauth/callback";

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/gmail.readonly",
];

export const MICROSOFT_SCOPES = ["offline_access", "User.Read", "Calendars.Read", "Mail.Read"];

const TOKEN_URL: Record<OfficeProvider, string> = {
  google: "https://oauth2.googleapis.com/token",
  microsoft: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
};

export function createPkce(): { verifier: string; challenge: string; state: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("base64url");
  return { verifier, challenge, state };
}

export function authorizeUrl(provider: OfficeProvider, clientId: string, challenge: string, state: string): string {
  const url =
    provider === "google"
      ? new URL("https://accounts.google.com/o/oauth2/v2/auth")
      : new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  url.searchParams.set("client_id", clientId.trim());
  url.searchParams.set("redirect_uri", OAUTH_REDIRECT);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", (provider === "google" ? GOOGLE_SCOPES : MICROSOFT_SCOPES).join(" "));
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  if (provider === "google") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
  } else {
    url.searchParams.set("prompt", "select_account");
  }
  return url.toString();
}

export function parseOAuthCallback(search: string, expectedState: string): { ok: true; code: string } | { ok: false; message: string } {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (params.get("state") !== expectedState) return { ok: false, message: "Sign-in did not match this window. Nothing was saved." };
  const error = params.get("error");
  if (error) return { ok: false, message: "Sign-in was cancelled. Nothing was saved." };
  const code = params.get("code")?.trim() ?? "";
  if (!code) return { ok: false, message: "Sign-in did not return a code. Nothing was saved." };
  return { ok: true, code };
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

async function postToken(provider: OfficeProvider, body: URLSearchParams, fetchImpl: typeof fetch): Promise<TokenResponse> {
  const response = await fetchImpl(TOKEN_URL[provider], {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error("The sign-in service did not accept the request.");
  return (await response.json()) as TokenResponse;
}

export async function exchangeAuthCode(input: {
  provider: OfficeProvider;
  clientId: string;
  code: string;
  verifier: string;
  fetchImpl: typeof fetch;
  now: number;
}): Promise<StoredAccount> {
  const body = new URLSearchParams({
    client_id: input.clientId.trim(),
    code: input.code,
    code_verifier: input.verifier,
    grant_type: "authorization_code",
    redirect_uri: OAUTH_REDIRECT,
  });
  const token = await postToken(input.provider, body, input.fetchImpl);
  if (!token.access_token) throw new Error("Sign-in did not return an access token.");
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? "",
    expiresAt: input.now + (token.expires_in ?? 3600) * 1000,
    scope: token.scope ?? "",
    account: "",
  };
}

export async function refreshAccess(input: {
  provider: OfficeProvider;
  clientId: string;
  refreshToken: string;
  fetchImpl: typeof fetch;
  now: number;
  account: string;
}): Promise<StoredAccount> {
  const body = new URLSearchParams({
    client_id: input.clientId.trim(),
    refresh_token: input.refreshToken,
    grant_type: "refresh_token",
  });
  const token = await postToken(input.provider, body, input.fetchImpl);
  if (!token.access_token) throw new Error("The saved sign-in could not be refreshed.");
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token || input.refreshToken,
    expiresAt: input.now + (token.expires_in ?? 3600) * 1000,
    scope: token.scope ?? "",
    account: input.account,
  };
}

export function redactOfficeLog(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [redacted]")
    .replace(/((?:access|refresh|id)_token|code|code_verifier)(["']?\s*[:=]\s*["']?)[^\s"',}&]+/gi, "$1$2[redacted]");
}

export function scopesAreReadOnly(provider: OfficeProvider): boolean {
  const scopes = provider === "google" ? GOOGLE_SCOPES : MICROSOFT_SCOPES;
  return scopes.every((scope) => !/send|readwrite|write|mail\.send/i.test(scope));
}
