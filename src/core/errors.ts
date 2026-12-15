export class DeskError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "DeskError";
  }
}

export class CancelledError extends DeskError {
  constructor() {
    super("Cancelled.", "cancelled");
    this.name = "CancelledError";
  }
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof CancelledError) return true;
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: string }).name === "AbortError"
  );
}

export function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

const SECRETISH = [
  "apiKey",
  "api_key",
  "xaiKey",
  "xai_key",
  "elevenKey",
  "elevenlabsKey",
  "eleven_labs_key",
  "XAI_API_KEY",
  "ELEVENLABS_API_KEY",
  "authorization",
  "Authorization",
];

export function stripSecretFields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of SECRETISH) delete copy[key];
  return copy;
}

export function redactSecrets(text: string): string {
  return text
    .replace(/\bxai-[A-Za-z0-9_-]{6,}\b/g, "xai-…")
    .replace(/\bsk_[A-Za-z0-9_-]{6,}\b/g, "sk_…")
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer …")
    .replace(/((?:access|refresh|id)_token|code)(["']?\s*[:=]\s*["']?)[^\s"',}&]+/gi, "$1$2[redacted]");
}
