import type { EmailTriage, MailMessage, TriageItem } from "./types";

export const MAIL_HTTP_METHOD = "GET" as const;

const IMPORTANT = /urgent|asap|invoice|payment|overdue|past due|action required|deadline|contract|lawsuit|irs|\btax\b|wire|need you|please review|signature required|past-due/i;

export function gmailListUrl(): string {
  const url = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
  url.searchParams.set("q", "is:unread");
  url.searchParams.set("maxResults", "12");
  return url.toString();
}

export function gmailMessageUrl(id: string): string {
  const url = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}`);
  url.searchParams.set("format", "metadata");
  url.searchParams.append("metadataHeaders", "Subject");
  url.searchParams.append("metadataHeaders", "From");
  return url.toString();
}

export function gmailProfileUrl(): string {
  return "https://gmail.googleapis.com/gmail/v1/users/me/profile";
}

export function graphUnreadUrl(): string {
  const url = new URL("https://graph.microsoft.com/v1.0/me/messages");
  url.searchParams.set("$filter", "isRead eq false");
  url.searchParams.set("$top", "12");
  url.searchParams.set("$select", "id,subject,from,bodyPreview,receivedDateTime,importance,flag");
  return url.toString();
}

export function graphMeUrl(): string {
  return "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName";
}

export async function mailGet(url: string, accessToken: string, fetchImpl: typeof fetch): Promise<unknown> {
  const allowed = url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/") || url.startsWith("https://graph.microsoft.com/v1.0/me");
  if (!allowed || /\/send\b|\/trash\b|\/modify\b|\/delete\b/i.test(url)) throw new Error("Mail changes are not available.");
  const response = await fetchImpl(url, {
    method: MAIL_HTTP_METHOD,
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Mail returned ${response.status}`);
  return response.json();
}

function header(headers: { name?: string; value?: string }[] | undefined, name: string): string {
  return headers?.find((row) => row.name?.toLowerCase() === name.toLowerCase())?.value?.trim() ?? "";
}

export function parseGmailList(body: unknown): string[] {
  const rows = (body as { messages?: { id?: string }[] })?.messages ?? [];
  return rows.map((row) => String(row.id ?? "")).filter(Boolean);
}

export function parseGmailMessage(body: unknown): MailMessage | null {
  const row = body as { id?: string; snippet?: string; payload?: { headers?: { name?: string; value?: string }[] } };
  if (!row.id) return null;
  return {
    id: `g:${row.id}`,
    provider: "gmail",
    from: header(row.payload?.headers, "From"),
    subject: header(row.payload?.headers, "Subject") || "(no subject)",
    preview: String(row.snippet ?? "").slice(0, 240),
    at: "",
    flagged: false,
  };
}

export function parseGraphMessages(body: unknown): MailMessage[] {
  const rows = (body as { value?: Record<string, unknown>[] })?.value ?? [];
  return rows.map((row) => {
    const from = row.from as { emailAddress?: { name?: string; address?: string } } | undefined;
    const flag = row.flag as { flagStatus?: string } | undefined;
    const name = from?.emailAddress?.name || from?.emailAddress?.address || "";
    return {
      id: `m:${String(row.id ?? "")}`,
      provider: "outlook" as const,
      from: name,
      subject: String(row.subject || "(no subject)"),
      preview: String(row.bodyPreview ?? "").slice(0, 240),
      at: String(row.receivedDateTime ?? ""),
      flagged: row.importance === "high" || flag?.flagStatus === "flagged",
    };
  }).filter((row) => row.id !== "m:");
}

export function heuristicItem(mail: MailMessage): TriageItem {
  const blob = `${mail.subject} ${mail.preview} ${mail.from}`;
  const keyword = IMPORTANT.test(blob);
  const needs = mail.flagged || keyword;
  const reason = mail.flagged ? "Flagged or marked high importance" : keyword ? "It asks for a decision or a payment" : "Unread, nothing that needs you";
  return { id: mail.id, from: mail.from, subject: mail.subject, reason, needs };
}

export function triagePrompt(mails: MailMessage[]): { system: string; user: string } {
  const lines = mails.slice(0, 12).map((mail) => `${mail.id} | ${mail.from} | ${mail.subject} | ${mail.preview}`);
  return {
    system:
      'You rank unread email for Jamie Popp. Reply with JSON only: {"needs":[{"id":"","reason":""}]}. Include only mail that needs him today. Use only the ids given. Do not invent messages. Never suggest sending, replying, deleting, archiving, or marking read.',
    user: lines.join("\n"),
  };
}

export function parseTriage(raw: string, mails: MailMessage[]): TriageItem[] | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as { needs?: { id?: string; reason?: string }[] };
    if (!Array.isArray(parsed.needs)) return null;
    const byId = new Map(mails.map((mail) => [mail.id, mail]));
    const needs = new Set<string>();
    const reasons = new Map<string, string>();
    for (const row of parsed.needs) {
      const id = String(row.id ?? "");
      if (!byId.has(id)) continue;
      needs.add(id);
      reasons.set(id, String(row.reason || "Needs you").slice(0, 180));
    }
    return mails.map((mail) => ({
      id: mail.id,
      from: mail.from,
      subject: mail.subject,
      reason: reasons.get(mail.id) || "Left as unread",
      needs: needs.has(mail.id),
    }));
  } catch {
    return null;
  }
}

export function fallbackTriage(mails: MailMessage[]): TriageItem[] {
  return mails.map(heuristicItem);
}

export function emailSpeech(triage: EmailTriage): string {
  const needs = triage.items.filter((item) => item.needs);
  if (!triage.unread) return "No unread mail in the connected inboxes.";
  if (!needs.length) return `Nothing in ${triage.unread} unread message${triage.unread === 1 ? "" : "s"} needs you. I left them unread.`;
  const spoken = needs.slice(0, 5).map((item) => `From ${item.from || "someone"}, ${item.subject}. ${item.reason}`);
  const more = needs.length > 5 ? ` ${needs.length - 5} more also need you.` : "";
  return `${needs.length} message${needs.length === 1 ? "" : "s"} need you. ${spoken.join(" ")}${more}`;
}

export function triageView(items: TriageItem[], unread: number, judgedBy: EmailTriage["judgedBy"], note: string): EmailTriage {
  return { items, unread, judgedBy, note };
}
