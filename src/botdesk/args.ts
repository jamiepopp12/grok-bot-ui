const COMMANDS = new Set([
  "claim",
  "release",
  "status",
  "open",
  "text",
  "click",
  "fill",
  "press",
  "screenshot",
  "download",
  "links",
  "close",
]);

const BOT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u;

export interface ParsedCommand {
  command: string;
  bot: string;
  ttl: number;
  url: string;
  selector: string;
  text: string;
  value: string;
  key: string;
  full: boolean;
}

export function parseArgs(argv: string[]): { ok: true; cmd: ParsedCommand } | { ok: false; error: "bad_args"; message: string } {
  const positionals: string[] = [];
  let bot = "";
  let ttl: number | null = null;
  let selector = "";
  let text = "";
  let value = "";
  let full = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";
    if (token === "--bot" || token === "--ttl" || token === "--selector" || token === "--text" || token === "--value") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) return { ok: false, error: "bad_args", message: `missing value for ${token}` };
      i += 1;
      if (token === "--bot") bot = next;
      if (token === "--ttl") {
        if (!/^\d+$/.test(next)) return { ok: false, error: "bad_args", message: "ttl must be a whole number of seconds" };
        ttl = Number(next);
      }
      if (token === "--selector") selector = next;
      if (token === "--text") text = next;
      if (token === "--value") value = next;
      continue;
    }
    if (token === "--full") {
      full = true;
      continue;
    }
    if (token.startsWith("--")) return { ok: false, error: "bad_args", message: `unknown option ${token}` };
    positionals.push(token);
  }
  const command = positionals[0] ?? "";
  if (!COMMANDS.has(command)) return { ok: false, error: "bad_args", message: "usage: botdesk <command> --bot <name>" };
  if (!BOT_NAME.test(bot)) return { ok: false, error: "bad_args", message: "pass --bot with a short name" };
  if (ttl !== null && (command !== "claim" || ttl < 1 || ttl > 86_400)) {
    return { ok: false, error: "bad_args", message: "ttl belongs on claim and must be 1 to 86400 seconds" };
  }
  const extra = positionals.slice(1);
  const cmd: ParsedCommand = {
    command,
    bot,
    ttl: ttl ?? 600,
    url: "",
    selector,
    text,
    value,
    key: "",
    full,
  };
  if (command === "open" || command === "download") {
    if (extra.length !== 1) return { ok: false, error: "bad_args", message: `${command} needs one public http(s) url` };
    cmd.url = extra[0] ?? "";
  } else if (command === "press") {
    if (extra.length !== 1 || !/^[A-Za-z0-9+]{1,40}$/.test(extra[0] ?? "")) {
      return { ok: false, error: "bad_args", message: "press needs one key such as Enter or Control+A" };
    }
    cmd.key = extra[0] ?? "";
  } else if (extra.length) {
    return { ok: false, error: "bad_args", message: `unexpected argument ${extra[0]}` };
  }
  if (full && command !== "screenshot") return { ok: false, error: "bad_args", message: "--full belongs on screenshot" };
  if (selector && command !== "text" && command !== "click" && command !== "fill") {
    return { ok: false, error: "bad_args", message: "--selector is not used with this command" };
  }
  if (text && command !== "click") return { ok: false, error: "bad_args", message: "--text belongs on click" };
  if (value && command !== "fill") return { ok: false, error: "bad_args", message: "--value belongs on fill" };
  if (command === "click" && (!selector === !text)) return { ok: false, error: "bad_args", message: "click needs --selector or --text" };
  if (command === "fill" && (!selector || value === "")) return { ok: false, error: "bad_args", message: "fill needs --selector and --value" };
  return { ok: true, cmd };
}
