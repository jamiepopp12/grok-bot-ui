import { defaultPhraseLists, findTransfer, type PhraseLists } from "../bots/calls";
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

export function matchRosterBot(label: string): DeskBot | null {
  const want = label.trim().toLowerCase();
  const folded = compact(label);
  if (!want || !folded) return null;
  for (const bot of BOTS) {
    const names = [bot.name, bot.wakePhrase, ...bot.aliases, bot.name.replace(/\s+/g, "")];
    if (names.some((name) => name.trim().toLowerCase() === want || compact(name) === folded)) return bot;
  }
  let best: DeskBot | null = null;
  let bestLength = 0;
  for (const bot of BOTS) {
    const names = [bot.name, bot.wakePhrase, ...bot.aliases];
    for (const name of names) {
      const foldedName = compact(name);
      if (foldedName.length < 3) continue;
      if (folded.startsWith(foldedName) || foldedName.startsWith(folded)) {
        if (foldedName.length > bestLength) {
          best = bot;
          bestLength = foldedName.length;
        }
      }
    }
  }
  return best;
}

const CLEAR_TRANSFER_PHRASES = [
  "transfer me back to",
  "transfer back to",
  "transfer me to",
  "transfer to",
  "let me talk to",
  "put me through to",
  "switch to",
  "get me",
  "send me to",
  "connect me to",
  "connect me with",
];

/** True only for an explicit hand-off. "message X" or "tell X" is not one. */
export function hasClearTransferPhrase(transcript: string): boolean {
  const line = transcript.toLowerCase().replace(/[’']/g, "");
  return CLEAR_TRANSFER_PHRASES.some((phrase) => line.includes(phrase));
}

/** A transfer phrase plus a roster name, or a whole-line hang-up. Anything else waits for the model. */
/** A transfer phrase that does not name a roster bot. The caller shows this instead of guessing. */
export function unresolvedTransfer(transcript: string, phrases: PhraseLists = defaultPhraseLists()): string | null {
  if (!hasClearTransferPhrase(transcript)) return null;
  if (findTransfer(transcript, phrases.transfer)) return null;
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
  const bot = findTransfer(transcript, phrases.transfer);
  if (!bot) return { type: "none" };
  return { type: "transfer", botId: bot.id, botName: bot.name };
}

export function intentMessages(transcript: string): IntentMessage[] {
  const roster = BOTS.map((bot) => bot.name).join("\n");
  return [
    {
      role: "system",
      content:
        'You classify one spoken line for a call secretary. Reply with JSON only: {"intent":"transfer"|"hangup"|"none","bot":""}. Transfer only for a clear hand-off: transfer me to, transfer me back to, let me talk to, put me through to, switch to, get me, send me to. "message X", "tell X", "ask X", or talking about X is none. Use hangup when they want this call ended. bot is the roster name, or empty.',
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

/**
 * A clear transfer or hang-up is decided locally and returned immediately.
 * The model runs only when the line does not already name a roster bot.
 */
export async function classifyIntent(
  transcript: string,
  complete: (messages: IntentMessage[]) => Promise<string>,
  phrases: PhraseLists = defaultPhraseLists(),
): Promise<Intent> {
  const local = localIntent(transcript, phrases);
  if (local.type === "transfer" || local.type === "hangup") return local;
  try {
    const parsed = parseModelIntent(await complete(intentMessages(transcript)));
    if (parsed.type === "transfer" && !hasClearTransferPhrase(transcript)) return { type: "none" };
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
