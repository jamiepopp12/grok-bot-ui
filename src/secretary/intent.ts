import { defaultPhraseLists, type PhraseLists } from "../bots/calls";
import { BOTS, type DeskBot } from "../bots/map";
import { isStandaloneHangup } from "../bots/phrases";

export type Intent =
  | { type: "none" }
  | { type: "hangup" }
  | { type: "transfer"; botId: string; botName: string };

export interface IntentMessage {
  role: "system" | "user";
  content: string;
}

function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Lowercase, apostrophes dropped, everything else that is not a letter or digit becomes one space. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function botNames(bot: DeskBot): string[] {
  return [bot.name, bot.wakePhrase, ...bot.aliases].filter(
    (name): name is string => typeof name === "string" && name.trim().length > 0,
  );
}

/** Exact roster match only (name, wake phrase, aliases), ignoring case, spaces and punctuation. No prefix matching. */
export function matchRosterBot(label: string): DeskBot | null {
  const folded = compact(label);
  if (!folded) return null;
  for (const bot of BOTS) {
    if (botNames(bot).some((name) => compact(name) === folded)) return bot;
  }
  return null;
}

/* ---------- message-verb guard ---------- */

const GUARD_FILLER = new Set([
  "please", "hey", "hi", "ok", "okay", "so", "now", "and", "then", "also", "can", "could", "would", "will",
  "you", "go", "ahead", "just", "i", "want", "need", "to", "wanna", "id", "like", "lets", "let", "us",
  "popp", "bot",
]);
const MESSAGE_VERBS = new Set(["message", "messages", "text", "texts", "email", "emails", "dm", "tell", "ask", "notify", "remind"]);

/**
 * "Message X ...", "text X ...", "email X ...", "tell X ...", "send X a message ..." are messages, never transfers.
 * "send me to X" is still a transfer.
 */
export function isMessageCommand(text: string): boolean {
  const words = normalize(text).split(" ").filter(Boolean);
  let i = 0;
  while (i < words.length && GUARD_FILLER.has(words[i])) i += 1;
  const verb = words[i];
  if (!verb) return false;
  if (MESSAGE_VERBS.has(verb)) return true;
  if (verb === "send") {
    if (words[i + 1] !== "me") return true;
    const rest = words[i + 2];
    return !(rest === "to" || rest === "back" || rest === "over" || rest === "through");
  }
  return false;
}

/* ---------- transfer lead and tail ---------- */

const TRANSFER_LEADS = [
  "transfer me back to",
  "transfer me back",
  "transfer me over to",
  "transfer me into",
  "transfer me to",
  "transfer me",
  "transfer back to",
  "transfer over to",
  "transfer into",
  "transfer to",
  "switch me back to",
  "switch me over to",
  "switch me into",
  "switch me to",
  "switch back to",
  "switch over to",
  "switch to",
  "let me talk to",
  "let me talk with",
  "let me speak to",
  "let me speak with",
  "put me through to",
  "patch me through to",
  "send me back to",
  "send me over to",
  "send me to",
  "connect me back to",
  "connect me to",
  "connect me with",
  "get me",
];

/** Words that may sit between the lead and the bot name ("transfer me to the Comic Book Guy"). */
const TAIL_FILLER = new Set(["to", "into", "back", "over", "the", "with", "my", "our"]);
/** "put me on hold", "put it on" are not hand-offs. */
const PUT_SKIP = new Set(["me", "it", "this", "that", "them", "us", "him", "her", "you", "your", "my", "a", "an", "hold"]);

function extraLeads(phrases: PhraseLists): string[] {
  const raw: unknown = (phrases as { transfer?: unknown }).transfer;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => normalize(item))
    .filter(Boolean);
}

function findLead(line: string, extra: readonly string[]): string | null {
  const padded = ` ${line} `;
  let bestIndex = -1;
  let bestLength = 0;
  let bestTail = "";
  for (const lead of [...TRANSFER_LEADS, ...extra]) {
    const needle = ` ${lead} `;
    const index = padded.indexOf(needle);
    if (index < 0) continue;
    if (bestIndex < 0 || index < bestIndex || (index === bestIndex && lead.length > bestLength)) {
      bestIndex = index;
      bestLength = lead.length;
      bestTail = padded.slice(index + needle.length).trim();
    }
  }
  if (bestIndex >= 0) return bestTail;
  const put = / put (.+?) on /.exec(padded);
  if (put) {
    const who = put[1].trim();
    const first = who.split(" ")[0];
    if (who && !PUT_SKIP.has(first)) return who;
  }
  return null;
}

/**
 * The words after a transfer lead, normalized. "" means the lead was heard but nothing follows yet.
 * null means no transfer lead, or the line is a message command.
 */
export function parseTransferTail(text: string, extra: readonly string[] = []): string | null {
  if (isMessageCommand(text)) return null;
  const line = normalize(text);
  if (!line) return null;
  return findLead(line, extra);
}

/** True when the line holds a transfer lead, even if the bot name has not arrived yet. The debouncer waits on this. */
export function hasTransferLead(text: string, extra: readonly string[] = []): boolean {
  return parseTransferTail(text, extra) !== null;
}

/** Kept for existing callers. Same as hasTransferLead. */
export function hasClearTransferPhrase(transcript: string): boolean {
  return hasTransferLead(transcript);
}

function matchHead(words: string[]): DeskBot | null {
  let best = 0;
  let hits = new Set<DeskBot>();
  const limit = Math.min(words.length, 8);
  for (const bot of BOTS) {
    for (const name of botNames(bot)) {
      const folded = compact(name);
      if (folded.length < 2) continue;
      for (let k = 1; k <= limit; k += 1) {
        if (words.slice(0, k).join("") !== folded) continue;
        if (folded.length > best) {
          best = folded.length;
          hits = new Set([bot]);
        } else if (folded.length === best) {
          hits.add(bot);
        }
      }
    }
  }
  return hits.size === 1 ? [...hits][0] : null;
}

/**
 * The tail must START with a whole roster name or alias. "Ho" never matches "Homer".
 * Extra words after the name are allowed. Two bots with the same best match are ambiguous and return null.
 */
export function resolveTransferTail(tail: string): DeskBot | null {
  const words = normalize(tail).split(" ").filter(Boolean);
  if (!words.length) return null;
  for (let skip = 0; skip < words.length; skip += 1) {
    if (skip > 0 && !TAIL_FILLER.has(words[skip - 1])) break;
    const hit = matchHead(words.slice(skip));
    if (hit) return hit;
  }
  return null;
}

/** A transfer phrase that does not name a roster bot. The caller shows this instead of guessing. */
export function unresolvedTransfer(transcript: string, phrases: PhraseLists = defaultPhraseLists()): string | null {
  if (!hasTransferLead(transcript, extraLeads(phrases))) return null;
  if (localIntent(transcript, phrases).type === "transfer") return null;
  return "I couldn't find that bot";
}

export const TRANSFER_SETTLE_MS = 1200;

/**
 * A partial line never decides that the bot is missing. "transfer me to..." can still become Homer.
 * A final line, or 1.2s with no new speech, can.
 */
export function transferMissReady(kind: "partial" | "final", quietMs: number): boolean {
  if (kind === "final") return true;
  return quietMs >= TRANSFER_SETTLE_MS;
}

export function localIntent(transcript: string, phrases: PhraseLists = defaultPhraseLists()): Intent {
  if (isStandaloneHangup(transcript, phrases.hangup)) return { type: "hangup" };
  const tail = parseTransferTail(transcript, extraLeads(phrases));
  if (!tail) return { type: "none" };
  const bot = resolveTransferTail(tail);
  if (!bot) return { type: "none" };
  return { type: "transfer", botId: bot.id, botName: bot.name };
}

export function intentMessages(transcript: string): IntentMessage[] {
  const roster = BOTS.map((bot) => bot.name).join("\n");
  return [
    {
      role: "system",
      content:
        'You classify one spoken line for a call secretary. Reply with JSON only: {"intent":"transfer"|"hangup"|"none","bot":""}. Transfer only for a clear hand-off: transfer me to, transfer me back to, switch me to, let me talk to, put me through to, put X on, get me, send me to. "message X", "text X", "email X", "send X a message", "tell X", "ask X", or talking about X is none. Use hangup when they want this call ended. bot is the roster name, or empty.',
    },
    {
      role: "user",
      content: `Roster:\n${roster}\n\nLine: ${transcript}`,
    },
  ];
}

export function parseModelIntent(raw: string): Intent {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return { type: "none" };
  try {
    const parsed = JSON.parse(match[0]) as { intent?: unknown; bot?: unknown };
    if (parsed.intent === "hangup") return { type: "hangup" };
    if (parsed.intent === "transfer") {
      const bot = matchRosterBot(typeof parsed.bot === "string" ? parsed.bot : "");
      if (!bot) return { type: "none" };
      return { type: "transfer", botId: bot.id, botName: bot.name };
    }
  } catch {
    return { type: "none" };
  }
  return { type: "none" };
}

/** A tail that is only the start of a bot's name ("hom", "comic book") is a partial, not a choice. */
function isNamePrefix(tail: string, bot: DeskBot): boolean {
  const folded = compact(tail);
  if (!folded) return true;
  return botNames(bot).some((name) => {
    const full = compact(name);
    return full.length > folded.length && full.startsWith(folded);
  });
}

/**
 * A clear transfer or hang-up is decided locally and returned immediately.
 * A message command ("text X ...") never reaches the model and never becomes a transfer.
 * The model runs only when the line does not already name a roster bot.
 */
export async function classifyIntent(
  transcript: string,
  complete: (messages: IntentMessage[]) => Promise<string>,
  phrases: PhraseLists = defaultPhraseLists(),
): Promise<Intent> {
  const local = localIntent(transcript, phrases);
  if (local.type === "transfer" || local.type === "hangup") return local;
  if (isMessageCommand(transcript)) return { type: "none" };
  try {
    const parsed = parseModelIntent(await complete(intentMessages(transcript)));
    if (parsed.type === "transfer") {
      const tail = parseTransferTail(transcript, extraLeads(phrases));
      const bot = BOTS.find((candidate) => candidate.id === parsed.botId);
      if (!tail || !bot || isNamePrefix(tail, bot)) return { type: "none" };
      return parsed;
    }
    if (parsed.type !== "none") return parsed;
  } catch {
    return local;
  }
  return local;
}

/** Milliseconds from the recognized phrase to the hang-up decision. The local path does not wait on the network. */
export function hangupDecisionMs(phraseAt: number, decidedAt: number): number {
  return Math.max(0, decidedAt - phraseAt);
}

export function intentLog(kind: "partial" | "final", transcript: string, intent: Intent, via: "matcher" | "model"): string {
  const text = transcript.replace(/\s+/g, " ").trim().slice(0, 120);
  const result = intent.type === "transfer" ? `transfer:${intent.botName}` : intent.type;
  return `heard ${kind} ${text} result=${result} via=${via}`;
}
