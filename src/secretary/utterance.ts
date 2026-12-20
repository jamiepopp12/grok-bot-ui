/** Minimal roster entry. A DeskBot from ../bots/map fits this shape. */
export interface RosterEntry {
  id: string;
  name: string;
  wakePhrase?: string;
  aliases?: readonly string[];
}

export interface UtteranceCommit {
  utteranceId: string;
  botId: string;
  botName: string;
  text: string;
}

/**
 * none:      no transfer lead, or a message-verb line. Nothing will fire.
 * hold:      transfer lead heard, waiting for a final or silence with a valid bot.
 * fired:     onCommit or onUnresolved was called by this call.
 * duplicate: this utteranceId already fired or finished.
 */
export type UtteranceStatus = "none" | "hold" | "fired" | "duplicate";

export interface UtteranceDebouncerOptions {
  silenceMs?: number;
  roster: readonly RosterEntry[];
  onCommit: (commit: UtteranceCommit) => void;
  onUnresolved: (message: string, utteranceId: string) => void;
}

export interface UtteranceDebouncer {
  onPartial(utteranceId: string, text: string, now: number): UtteranceStatus;
  onFinal(utteranceId: string, text: string, now: number): UtteranceStatus;
  /** Call on a timer. Returns the utterance ids that fired from silence. */
  tick(now: number): string[];
}

const DEFAULT_SILENCE_MS = 1200;
const PRUNE_AFTER_MS = 60_000;
const UNRESOLVED_MESSAGE = "I couldn't find that bot";

/** Same hand-off phrases as intent.ts, plus "into" forms. */
const LEADS = [
  "transfer me back to",
  "transfer me back into",
  "transfer back to",
  "transfer me into",
  "transfer me to",
  "transfer me",
  "transfer into",
  "transfer to",
  "let me talk to",
  "let me speak to",
  "put me through to",
  "switch to",
  "get me",
  "send me to",
  "connect me to",
  "connect me with",
];

const FILLER = new Set(["the", "my", "bot", "back", "to", "into", "over", "onto", "with", "through", "please", "on"]);

/** "Message X and tell him..." is a message, never a hand-off. */
const MESSAGE_VERB =
  /^(?:(?:hey|ok|okay|please|now|then|and|can you|could you|would you|will you)\s+)*(?:message|tell|ask|text|email|dm|notify|ping|remind|send a message|say)\b/;

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Text after the earliest (then longest) transfer lead, or null when there is no lead. */
function leadTail(line: string): string | null {
  let best: { at: number; len: number } | null = null;
  for (const lead of LEADS) {
    let from = 0;
    for (;;) {
      const at = line.indexOf(lead, from);
      if (at < 0) break;
      const end = at + lead.length;
      const startsWord = at === 0 || line[at - 1] === " ";
      const endsWord = end === line.length || line[end] === " ";
      if (startsWord && endsWord) {
        if (!best || at < best.at || (at === best.at && lead.length > best.len)) best = { at, len: lead.length };
        break;
      }
      from = at + 1;
    }
  }
  return best ? line.slice(best.at + best.len).trim() : null;
}

type Verdict = { kind: "none" } | { kind: "lead"; bot: RosterEntry | null };

export function createUtteranceDebouncer(options: UtteranceDebouncerOptions): UtteranceDebouncer {
  const silenceMs = options.silenceMs ?? DEFAULT_SILENCE_MS;
  const names: { norm: string; bot: RosterEntry }[] = [];
  for (const bot of options.roster) {
    const labels = [bot.name, bot.wakePhrase ?? "", ...(bot.aliases ?? [])];
    const seen = new Set<string>();
    for (const label of labels) {
      for (const norm of [normalize(label), normalize(label).replace(/ /g, "")]) {
        if (norm.replace(/ /g, "").length < 3 || seen.has(norm)) continue;
        seen.add(norm);
        names.push({ norm, bot });
      }
    }
  }

  /** The tail must start with a whole roster name. A half-spoken name never resolves. */
  function resolve(tail: string): RosterEntry | null {
    const words = tail.split(" ").filter(Boolean);
    while (words.length && FILLER.has(words[0])) words.shift();
    const rest = words.join(" ");
    if (!rest) return null;
    let best: { len: number; bot: RosterEntry } | null = null;
    for (const { norm, bot } of names) {
      if (rest === norm || rest.startsWith(`${norm} `)) {
        if (!best || norm.length > best.len) best = { len: norm.length, bot };
      }
    }
    return best ? best.bot : null;
  }

  function evaluate(text: string): Verdict {
    const line = normalize(text);
    if (!line || MESSAGE_VERB.test(line)) return { kind: "none" };
    const tail = leadTail(line);
    if (tail === null) return { kind: "none" };
    return { kind: "lead", bot: resolve(tail) };
  }

  interface Entry {
    text: string;
    changedAt: number;
    done: boolean;
  }
  const entries = new Map<string, Entry>();

  function entryFor(id: string, now: number): Entry {
    let entry = entries.get(id);
    if (!entry) {
      entry = { text: "", changedAt: now, done: false };
      entries.set(id, entry);
    }
    return entry;
  }

  function commit(id: string, bot: RosterEntry, text: string): void {
    options.onCommit({ utteranceId: id, botId: bot.id, botName: bot.name, text });
  }

  return {
    onPartial(utteranceId, text, now) {
      const entry = entryFor(utteranceId, now);
      if (entry.done) return "duplicate";
      if (text !== entry.text) {
        entry.text = text;
        entry.changedAt = now;
      }
      return evaluate(entry.text).kind === "lead" ? "hold" : "none";
    },

    onFinal(utteranceId, text, now) {
      const entry = entryFor(utteranceId, now);
      if (entry.done) return "duplicate";
      entry.done = true; // Set first: exactly one fire per utteranceId, even if a callback re-enters.
      entry.changedAt = now;
      if (text.trim()) entry.text = text;
      const verdict = evaluate(entry.text);
      if (verdict.kind === "none") return "none";
      if (verdict.bot) commit(utteranceId, verdict.bot, entry.text);
      else options.onUnresolved(UNRESOLVED_MESSAGE, utteranceId);
      return "fired";
    },

    tick(now) {
      const fired: string[] = [];
      for (const [id, entry] of entries) {
        if (entry.done) {
          if (now - entry.changedAt > PRUNE_AFTER_MS) entries.delete(id);
          continue;
        }
        if (now - entry.changedAt < silenceMs) continue;
        const verdict = evaluate(entry.text);
        // Silence alone never reports a miss. Only a resolved bot fires here.
        if (verdict.kind !== "lead" || !verdict.bot) continue;
        entry.done = true;
        entry.changedAt = now;
        commit(id, verdict.bot, entry.text);
        fired.push(id);
      }
      return fired;
    },
  };
}
