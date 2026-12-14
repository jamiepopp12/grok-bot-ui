import { createHash } from "node:crypto";

export interface FeedEntry {
  id: string;
  title: string;
}

export function parseJsonItems(body: string): FeedEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  const rows = findRows(parsed);
  const entries: FeedEntry[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const title = String(record.Title || record.title || record.name || record.ProductName || "").trim();
    const id = String(record.RecallID || record.RecallNumber || record.id || record.guid || title).trim();
    if (!title || !id) continue;
    entries.push({ id, title });
  }
  return entries;
}

function findRows(node: unknown): unknown[] {
  if (Array.isArray(node)) return node;
  if (!node || typeof node !== "object") return [];
  for (const value of Object.values(node)) {
    if (Array.isArray(value) && value.some((row) => row && typeof row === "object")) return value;
  }
  return [];
}

export function looksLikeFeed(body: string): boolean {
  const head = body.slice(0, 500).toLowerCase();
  return head.includes("<rss") || head.includes("<feed") || head.includes("<rdf:rdf");
}

export function parseFeed(xml: string): FeedEntry[] {
  const chunks = xml.split(/<(?:item|entry)\b/i).slice(1);
  const entries: FeedEntry[] = [];
  for (const chunk of chunks) {
    const title = decodeXml(tagText(chunk, "title"));
    const guid = decodeXml(tagText(chunk, "guid") || tagText(chunk, "id") || tagText(chunk, "link"));
    if (!guid && !title) continue;
    entries.push({ id: guid || title, title: title || guid });
  }
  return entries;
}

function tagText(chunk: string, tag: string): string {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(chunk);
  if (!match) return "";
  return (match[1] ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function readJsonPath(value: unknown, path: string): unknown {
  if (!path.trim()) return value;
  let current = value;
  for (const part of path.split(".")) {
    if (current == null) return undefined;
    if (Array.isArray(current) && /^\d+$/.test(part)) current = current[Number(part)];
    else if (typeof current === "object") current = (current as Record<string, unknown>)[part];
    else return undefined;
  }
  return current;
}

export function digest(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return createHash("sha256").update(text ?? "").digest("hex");
}
