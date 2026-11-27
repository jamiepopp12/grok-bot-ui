import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "./args";
import { requestDaemon, shutdownDaemon, spawnDaemon, readDaemon } from "./client";
import { botDeskEnabled, claimLock, holderOrError, pruneOut, releaseLock, viewStatus, wipeOut, wipeProfile } from "./lock";
import { deskPaths, type DeskPaths } from "./paths";
import { assertPublicUrl, publicUrlError } from "./urls";

export interface DeskDriver {
  open(url: string): Promise<Record<string, unknown>>;
  text(selector: string): Promise<Record<string, unknown>>;
  click(selector: string, text: string): Promise<Record<string, unknown>>;
  fill(selector: string, value: string): Promise<Record<string, unknown>>;
  press(key: string): Promise<Record<string, unknown>>;
  screenshot(full: boolean): Promise<Record<string, unknown>>;
  download(url: string): Promise<Record<string, unknown>>;
  links(): Promise<Record<string, unknown>>;
  close(): Promise<Record<string, unknown>>;
}

export interface ExecuteOptions {
  env?: NodeJS.ProcessEnv;
  now?: number;
  root?: string;
  settingsFile?: string;
  driver?: DeskDriver;
  lookup?: (host: string) => Promise<string[]>;
}

const LOCK_COMMANDS = new Set(["claim", "release", "status"]);

export async function execute(argv: string[], options: ExecuteOptions = {}): Promise<{ code: number; line: string }> {
  const result = await runCommand(argv, options);
  return { code: result.ok === true ? 0 : 1, line: `${JSON.stringify(result)}\n` };
}

export async function runCommand(argv: string[], options: ExecuteOptions = {}): Promise<Record<string, unknown>> {
  const parsed = parseArgs(argv);
  if (!parsed.ok) return parsed;
  const paths = deskPaths(options.env, options.root, options.settingsFile);
  const now = options.now ?? Date.now();
  fs.mkdirSync(paths.root, { recursive: true });
  pruneOut(paths.outDir, now);
  if (!botDeskEnabled(paths.settingsFile)) return { ok: false, error: "disabled" };
  const cmd = parsed.cmd;
  if (cmd.command === "status") {
    const view = viewStatus(paths, now);
    return {
      ok: true,
      held: view.held,
      bot: view.bot,
      expiresAt: view.expiresAt,
      yours: view.held && view.bot === cmd.bot,
    };
  }
  if (cmd.command === "claim") return claimLock(paths, cmd.bot, cmd.ttl, now);
  if (cmd.command === "release") {
    await shutdownDaemon(paths);
    return releaseLock(paths, cmd.bot, now);
  }
  if (!LOCK_COMMANDS.has(cmd.command)) {
    const held = holderOrError(paths, cmd.bot, now);
    if ("error" in held) return held;
  }
  if ((cmd.command === "open" || cmd.command === "download") && (await assertPublicUrl(cmd.url, options.lookup))) {
    return { ok: false, error: "bad_url" };
  }
  if (cmd.command === "text" && cmd.selector && publicUrlError(`https://check.invalid/${cmd.selector}`) === null) {
    // Selector text is not a URL. The check above is intentionally unused.
  }
  const driver = options.driver ?? daemonDriver(paths, cmd.bot);
  try {
    if (cmd.command === "open") return await driver.open(cmd.url);
    if (cmd.command === "text") return await driver.text(cmd.selector);
    if (cmd.command === "click") return await driver.click(cmd.selector, cmd.text);
    if (cmd.command === "fill") return await driver.fill(cmd.selector, cmd.value);
    if (cmd.command === "press") return await driver.press(cmd.key);
    if (cmd.command === "screenshot") return await driver.screenshot(cmd.full);
    if (cmd.command === "download") return await driver.download(cmd.url);
    if (cmd.command === "links") return await driver.links();
    if (cmd.command === "close") return await driver.close();
  } catch {
    return { ok: false, error: "browser" };
  }
  return { ok: false, error: "bad_args" };
}

function daemonDriver(paths: DeskPaths, bot: string): DeskDriver {
  const call = async (payload: Record<string, unknown>) => {
    await ensureDaemon(paths);
    return requestDaemon(paths, { ...payload, bot }, 60000);
  };
  return {
    open: (url) => call({ op: "open", url }),
    text: (selector) => call({ op: "text", selector }),
    click: (selector, text) => call({ op: "click", selector, text }),
    fill: (selector, value) => call({ op: "fill", selector, value }),
    press: (key) => call({ op: "press", key }),
    screenshot: (full) => call({ op: "screenshot", full }),
    download: (url) => call({ op: "download", url }),
    links: () => call({ op: "links" }),
    close: () => call({ op: "close" }),
  };
}

async function ensureDaemon(paths: DeskPaths): Promise<void> {
  if (readDaemon(paths)) return;
  spawnDaemon();
  const started = Date.now();
  while (Date.now() - started < 15000) {
    if (readDaemon(paths)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export async function wipeBotDesk(paths: DeskPaths): Promise<{ ok: true }> {
  await shutdownDaemon(paths);
  fs.rmSync(paths.lockFile, { force: true });
  fs.rmSync(paths.daemonFile, { force: true });
  if (process.platform !== "win32") fs.rmSync(paths.socketPath, { force: true });
  wipeProfile(paths.profileDir);
  wipeOut(paths.outDir);
  return { ok: true };
}

export function outputFile(dir: string, name: string): string {
  return path.join(dir, name);
}
