export const DEFAULT_CALL_NAMES = "Start voice chat, Call, Voice chat";
export const DEFAULT_HANGUP_NAMES = "Hang up, End call, End voice chat";

export interface LearnedButton {
  name: string;
  automationId: string;
  controlType: string;
  path: string[];
}

export interface UiaInvokeResult {
  ok: boolean;
  method: "invoke" | "click" | "fallback";
  via?: string;
  name?: string;
  error?: string;
}

export function splitButtonNames(value: string, fallback: string): string[] {
  const names = value
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length) return names;
  if (!fallback || fallback === value) return [];
  return splitButtonNames(fallback, "");
}

export function parseLearnedButton(raw: unknown): LearnedButton | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Partial<LearnedButton>;
  const path = Array.isArray(record.path) ? record.path.filter((part) => typeof part === "string") : [];
  return {
    name: typeof record.name === "string" ? record.name : "",
    automationId: typeof record.automationId === "string" ? record.automationId : "",
    controlType: typeof record.controlType === "string" ? record.controlType : "",
    path,
  };
}

/** Last JSON object in a helper transcript. Log lines are ignored. */
export function parseUiaPayload(raw: string): Record<string, unknown> | null {
  const line = raw
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter((item) => item.startsWith("{"))
    .at(-1);
  if (!line) return null;
  try {
    const parsed = JSON.parse(line) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function reportedMethod(value: unknown): "invoke" | "click" | "fallback" {
  if (value === "invoke" || value === "uia-invoke" || value === "uia-toggle" || value === "uia-default") return "invoke";
  if (value === "click" || value === "uia-rect-click" || value === "uia-click") return "click";
  return "fallback";
}

export function invokeResult(raw: string): UiaInvokeResult {
  const parsed = parseUiaPayload(raw);
  const method = reportedMethod(parsed?.method);
  return {
    ok: parsed?.ok === true && method !== "fallback",
    method,
    via: typeof parsed?.via === "string" ? parsed.via : undefined,
    name: typeof parsed?.name === "string" ? parsed.name : undefined,
    error: typeof parsed?.error === "string" ? parsed.error : undefined,
  };
}
