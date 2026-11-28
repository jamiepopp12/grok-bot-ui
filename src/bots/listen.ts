import { speechWords } from "../core/fuzzy";
import { shouldHangUp } from "./calls";

/** Popp Bot's own listen window. 0 means the timeout is off. The call hang-up uses silenceSeconds instead. */
/** Quiet seconds after the last speech or reply before Popp Bot waits for his name. */
export const LISTEN_DEFAULT_SEC = 60;
export const LISTEN_MIN_SEC = 10;
export const LISTEN_MAX_SEC = 600;

const ONES: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

export type ListenCommand =
  | { type: "keep" }
  | { type: "sleep" }
  | { type: "set"; seconds: number };

/** 0 is off. Anything else is clamped to 10 seconds through 10 minutes. */
export function normalizeListenSeconds(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(LISTEN_MAX_SEC, Math.max(LISTEN_MIN_SEC, Math.round(value)));
}

export function parseNumberWords(text: string): number | null {
  const digits = text.match(/\d+/);
  if (digits) return Number(digits[0]);
  const words = text.split(" ").filter(Boolean);
  if (!words.length) return null;
  if (words.length === 1) {
    if (words[0]! in ONES) return ONES[words[0]!] ?? null;
    if (words[0]! in TENS) return TENS[words[0]!] ?? null;
    return null;
  }
  const tens = TENS[words[0]!];
  const ones = ONES[words[1]!];
  if (tens !== undefined && ones !== undefined && ones < 10) return tens + ones;
  if (words[0]! in ONES && words.length === 1) return ONES[words[0]!] ?? null;
  return words[0]! in ONES ? ONES[words[0]!] ?? null : null;
}

function stripAddress(transcript: string): string {
  return speechWords(transcript)
    .join(" ")
    .replace(/^(?:hello |hey |hi |hiya |yo |ok |okay )?(?:popp bot|pop bot|popbot|grok bot bot|grok bot)\s+/, "")
    .trim();
}

/** Whole sentence, or the same sentence after Popp Bot's name. Not a fragment. */
export function parseListenCommand(transcript: string): ListenCommand | null {
  const line = stripAddress(transcript);
  if (!line) return null;
  if (line === "keep listening") return { type: "keep" };
  if (line === "stop listening" || line === "go to sleep") return { type: "sleep" };
  if (line === "no timeout" || line === "never" || line === "set timeout to never" || line === "set timeout to no timeout") {
    return { type: "set", seconds: 0 };
  }
  const set = line.match(/^(?:set|change)(?: the)? timeout to (.+)$/);
  if (!set) return null;
  const rest = set[1]!.trim();
  if (rest === "never" || rest === "no timeout") return { type: "set", seconds: 0 };
  const minutes = /minutes?$/.test(rest);
  const amountText = rest.replace(/\s*(seconds?|minutes?|secs?|mins?)$/, "").trim();
  const amount = parseNumberWords(amountText);
  if (amount === null) return null;
  return { type: "set", seconds: normalizeListenSeconds(minutes ? amount * 60 : amount) };
}

export function listenConfirm(command: ListenCommand): string {
  if (command.type === "keep") return "I'll keep listening.";
  if (command.type === "sleep") return "Going to sleep. Say Popp Bot when you need me.";
  if (command.seconds === 0) return "Listening timeout is off.";
  return `Timeout set to ${command.seconds} seconds.`;
}

/** Session-only keep-listening flag. A restart starts a new session with this false. */
export function sessionAfterRestart(): { keepListening: boolean } {
  return { keepListening: false };
}

/**
 * Popp Bot's listen window uses the same countdown as a call hang-up.
 * listenSeconds 0, or keep-listening for this session, never sleeps.
 * The call hang-up timer is silenceSeconds and is not read here.
 */
export function shouldSleepListen(
  lastVoiceAt: number,
  now: number,
  listenSeconds: number,
  poppSpeaking: boolean,
  keepListening: boolean,
): boolean {
  if (keepListening || listenSeconds <= 0) return false;
  return shouldHangUp(lastVoiceAt, now, listenSeconds, poppSpeaking);
}
