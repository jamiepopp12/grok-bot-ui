import { findGarbledLead, findTransferLead, resolveLeadTarget, resolveSplitTarget } from "./target-match";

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
  via?: "split-lead"; // the lead and the bot name arrived in two separate finals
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
  /** When set, called instead of onUnresolved for a lead naming nobody on the roster. Log only, never speak. */
  onUnknownTarget?: (tail: string, utteranceId?: string) => void;
  /** Diagnostic sink, e.g. "transfer Amazon commit (split lead)". */
  log?: (message: string) => void;
}

export interface FinalOptions {
  /** True for the bot's own speech: it never starts or completes a transfer. */
  fromBot?: boolean;
}

export interface UtteranceDebouncer {
  onPartial(utteranceId: string, text: string, now: number): UtteranceStatus;
  onFinal(utteranceId: string, text: string, now: number, opts?: FinalOptions): UtteranceStatus;
  /** Call on a timer. Returns the utterance ids that fired from silence. */
  tick(now: number): string[];
}

const DEFAULT_SILENCE_MS = 1200;
const PRUNE_AFTER_MS = 60_000;
const SPLIT_WINDOW_MS = 6000; // a bare transfer lead waits this long for its name
const UNRESOLVED_MESSAGE = "I couldn't find that bot";

type Verdict = { kind: "none" } | { kind: "lead"; bot: RosterEntry | null; nameLike: boolean; weak: boolean; tail: string };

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
    return { kind: "lead", bot, nameLike, weak: lead.weak, tail: lead.tail };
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

  /** Set when a transfer lead was heard with no name yet ("let's transfer to"): the name may arrive in the next final. */
  let pendingLeadAt: number | null = null;

  function commit(id: string, bot: RosterEntry, text: string, via?: "split-lead"): void {
    pendingLeadAt = null;
    if (via) options.log?.(`transfer ${bot.name} commit (split lead)`);
    options.onCommit({ utteranceId: id, botId: bot.id, botName: bot.name, text, ...(via ? { via } : {}) });
  }

  function unknownTarget(tail: string, id: string): void {
    if (options.onUnknownTarget) options.onUnknownTarget(tail, id);
    else options.onUnresolved(UNRESOLVED_MESSAGE, id);
  }

  /** A final with no lead of its own. If a bare lead was heard within SPLIT_WINDOW_MS it may be the name. */
  function splitName(id: string, text: string, now: number): UtteranceStatus {
    if (pendingLeadAt === null) return "none";
    if (now - pendingLeadAt > SPLIT_WINDOW_MS) {
      pendingLeadAt = null;
      return "none";
    }
    const r = resolveSplitTarget(text, options.roster);
    if (r.kind === "filler") return "none"; // "um": keep waiting
    pendingLeadAt = null;
    if (r.kind === "match") {
      const bot = options.roster.find((b) => b.id === r.botId);
      if (!bot) return "none";
      commit(id, bot, text, "split-lead");
      return "fired";
    }
    if (r.kind === "unknown") {
      unknownTarget(r.tail, id);
      return "fired";
    }
    if (r.kind === "tie") options.log?.(`transfer split lead ambiguous: ${r.candidates.map((c) => c.botName).join(", ")}`);
    return "none";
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

    onFinal(utteranceId, text, now, opts) {
      // The bot's own speech never starts or completes a transfer.
      if (opts?.fromBot) return "none";
      const entry = entryFor(utteranceId, now);
      if (entry.done) return "duplicate";
      entry.done = true; // Set first: exactly one fire per utteranceId, even if a callback re-enters.
      entry.changedAt = now;
      if (text.trim()) entry.text = text;
      const verdict = evaluate(entry.text);
      if (verdict.kind === "none") return splitName(utteranceId, entry.text, now);
      if (verdict.bot) {
        commit(utteranceId, verdict.bot, entry.text);
        return "fired";
      }
      // A bare strong lead ("let's transfer to", "transfer me") has no name yet: keep it for the next final.
      if (!verdict.nameLike) {
        pendingLeadAt = verdict.weak ? null : now;
        return "none";
      }
      pendingLeadAt = null;
      unknownTarget(verdict.tail, utteranceId);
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
