import { redactSecrets } from "../core/errors";

const SECRET_KEY = /token|secret|keystring|authorization|bearer|password|api[_-]?key|webhook|shared/i;

function isSecretKey(key: string): boolean {
  if (/expires|event_id|detected_at|http_status|tokens_in|tokens_out|cost_usd|cap_usd/i.test(key)) return false;
  return SECRET_KEY.test(key);
}
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T/;

export function secretStrings(value: unknown, skipKeys = new Set<string>(["expiresAt"])): string[] {
  const found: string[] = [];
  const walk = (node: unknown, key: string) => {
    if (skipKeys.has(key)) return;
    if (typeof node === "string") {
      const trimmed = node.trim();
      if (trimmed.length >= 8 && !ISO_TIME.test(trimmed)) found.push(trimmed);
      return;
    }
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry, key);
      return;
    }
    if (node && typeof node === "object") {
      for (const [childKey, child] of Object.entries(node)) walk(child, childKey);
    }
  };
  walk(value, "");
  return found;
}

export function redactText(text: string, secrets: string[]): string {
  let out = redactSecrets(text);
  const sorted = [...secrets].filter((secret) => secret.length >= 8).sort((a, b) => b.length - a.length);
  for (const secret of sorted) out = out.split(secret).join("…");
  return out.replace(/https?:\/\/[^\s]+/gi, (url) => {
    try {
      const parsed = new URL(url);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return "https://redacted";
    }
  });
}

export function scrubValue(value: unknown, secrets: string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets);
  if (typeof value === "number" || typeof value === "boolean" || value == null) return value;
  if (Array.isArray(value)) return value.map((entry) => scrubValue(entry, secrets));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (isSecretKey(key)) continue;
      out[key] = scrubValue(entry, secrets);
    }
    return out;
  }
  return null;
}
