import { findGarbledLead, findTransferLead, resolveLeadTarget } from "./target-match";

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
  onUnresolved: (message: string, utteranceId?: string) => void;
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

type Verdict = { kind: "none" } | { kind: "lead"; bot: RosterEntry | null; nameLike: boolean };

/** Words that carry no name: a lead followed only by these ("transfer me", "get me back to") is not a miss. */
const TAIL_NOISE = new Set(["me", "it", "to", "into", "onto", "the", "my", "a", "an", "back", "over", "through", "with", "please", "now", "uh", "um", "er", "ah", "thanks", "bot"]);

export function createUtteranceDebouncer(options: UtteranceDebouncerOptions): UtteranceDebouncer {
  const silenceMs = options.silenceMs ?? DEFAULT_SILENCE_MS;

  /** Same loose verbs, garbled leads and fuzzy names as parseExplicitTransferCommand (target-match). */
  function evaluate(text: string): Verdict {
    const lead = findTransferLead(text, true) ?? findGarbledLead(text, options.roster);
    if (!lead) return { kind: "none" };
    const r = resolveLeadTarget(lead, options.roster);
    const bot = r.kind === "match" ? (options.roster.find((b) => b.id === r.botId) ?? null) : null;
    const nameLike = lead.tail.split(" ").some((w) => w.length >= 3 && !TAIL_NOISE.has(w));
    return { kind: "lead", bot, nameLike };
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
      if (verdict.bot) {
        commit(utteranceId, verdict.bot, entry.text);
        return "fired";
      }
      // A bare lead ("transfer me", "get me") has no name to miss: stay silent.
      if (!verdict.nameLike) return "none";
      options.onUnresolved(UNRESOLVED_MESSAGE, utteranceId);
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
