import type { Quip } from "../renderer/figure-motion";

function soundsLikeJoke(text: string): boolean {
  return /\b(ha(ha)+|he(he)+|lol|lmao|rofl)\b|\[(laugh|laughs|laughing|chuckle|joke)\]|\b(just kidding|that(?:'s| is) a joke)\b/i.test(text);
}

const TAG = /\[\s*quip\s*:\s*(laugh|salute|shrug|thumb)\s*\]/i;

export function readQuip(text: string): { clean: string; quip: Quip } {
  const found = text.match(TAG);
  const quip = (found?.[1]?.toLowerCase() ?? "none") as Quip;
  const clean = text.replace(new RegExp(TAG.source, "gi"), " ").replace(/\s+/g, " ").trim();
  return { clean, quip };
}

/** What the figure should do after a turn. Tags win. Phrases cover the bits Jamie asked for. */
export function quipFromExchange(user: string, reply: string): Quip {
  const tagged = readQuip(reply).quip;
  if (tagged !== "none") return tagged;
  const heard = user.toLowerCase();
  const said = readQuip(reply).clean.toLowerCase();
  if (heard.includes("general knowledge") || said.includes("general knowledge")) return "salute";
  if (said.includes("that's what she said") || said.includes("thats what she said")) return "laugh";
  if (/\blegendary\b/.test(said)) return "salute";
  if (soundsLikeJoke(reply)) return "laugh";
  return "none";
}
