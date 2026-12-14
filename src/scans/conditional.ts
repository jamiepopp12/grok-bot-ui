export interface HttpCache {
  etag?: string;
  lastModified?: string;
  /** Epoch ms. Do not request again before this. */
  expiresAt?: number;
}

export function cacheFresh(cache: HttpCache | undefined, now: number): boolean {
  return typeof cache?.expiresAt === "number" && cache.expiresAt > now;
}

export function conditionalHeaders(cache: HttpCache | undefined, extra: Record<string, string> = {}): Record<string, string> {
  const headers = { ...extra };
  if (cache?.etag) headers["if-none-match"] = cache.etag;
  if (cache?.lastModified) headers["if-modified-since"] = cache.lastModified;
  return headers;
}

export function cacheFromResponse(response: Response, now: number, previous?: HttpCache): HttpCache {
  const etag = response.headers.get("etag") || previous?.etag;
  const lastModified = response.headers.get("last-modified") || previous?.lastModified;
  const cacheControl = response.headers.get("cache-control") || "";
  const maxAge = /max-age=(\d+)/i.exec(cacheControl);
  let expiresAt = previous?.expiresAt;
  if (maxAge) expiresAt = now + Number(maxAge[1]) * 1000;
  else {
    const expires = response.headers.get("expires");
    const parsed = expires ? Date.parse(expires) : NaN;
    if (Number.isFinite(parsed)) expiresAt = parsed;
  }
  return { etag, lastModified, expiresAt };
}

export interface StoredHttp extends HttpCache {
  body?: string;
}

export function cacheBag(cursor: Record<string, unknown>): Record<string, StoredHttp> {
  const raw = cursor.httpCache;
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, StoredHttp> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const row = value as Record<string, unknown>;
    out[key] = {
      etag: typeof row.etag === "string" ? row.etag : undefined,
      lastModified: typeof row.lastModified === "string" ? row.lastModified : undefined,
      expiresAt: typeof row.expiresAt === "number" ? row.expiresAt : undefined,
      body: typeof row.body === "string" ? row.body : undefined,
    };
  }
  return out;
}

export interface ConditionalResult {
  status: number;
  text: string;
  cache: HttpCache;
  calls: number;
  notModified: boolean;
}

export async function conditionalGet(input: {
  url: string;
  headers: Record<string, string>;
  cache?: HttpCache;
  now: number;
  fetchImpl: typeof fetch;
}): Promise<ConditionalResult> {
  if (cacheFresh(input.cache, input.now)) {
    return { status: 304, text: "", cache: input.cache ?? {}, calls: 0, notModified: true };
  }
  const response = await input.fetchImpl(input.url, {
    headers: conditionalHeaders(input.cache, input.headers),
    signal: AbortSignal.timeout(20_000),
  });
  const cache = cacheFromResponse(response, input.now, input.cache);
  if (response.status === 304) return { status: 304, text: "", cache, calls: 1, notModified: true };
  const text = await response.text();
  return { status: response.status, text, cache, calls: 1, notModified: false };
}

export async function pullCached(input: {
  fetchImpl: typeof fetch;
  now: number;
  bag: Record<string, StoredHttp>;
  key: string;
  url: string;
  headers: Record<string, string>;
  keepBody?: boolean;
}): Promise<{ ok: boolean; notModified: boolean; text: string; json: unknown; error: string; calls: number }> {
  const previous = input.bag[input.key];
  try {
    const result = await conditionalGet({
      url: input.url,
      headers: input.headers,
      cache: previous,
      now: input.now,
      fetchImpl: input.fetchImpl,
    });
    if (result.notModified) {
      const text = input.keepBody ? previous?.body ?? "" : "";
      input.bag[input.key] = { ...result.cache, ...(text ? { body: text } : {}) };
      return { ok: true, notModified: true, text, json: text ? parseJson(text) : null, error: "", calls: result.calls };
    }
    if (result.status < 200 || result.status >= 300) {
      return { ok: false, notModified: false, text: "", json: null, error: `Feed returned ${result.status}`, calls: result.calls };
    }
    input.bag[input.key] = { ...result.cache, ...(input.keepBody ? { body: result.text } : {}) };
    return { ok: true, notModified: false, text: result.text, json: parseJson(result.text), error: "", calls: result.calls };
  } catch {
    return { ok: false, notModified: false, text: "", json: null, error: "Feed did not answer", calls: 1 };
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
