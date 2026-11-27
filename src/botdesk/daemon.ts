import fs from "node:fs";
import net from "node:net";
import { browserClick, browserClose, browserDownload, browserError, browserFill, browserLinks, browserOpen, browserPress, browserScreenshot, browserText } from "./browser";
import { newToken, pidAlive } from "./client";
import { holderOrError, readLock } from "./lock";
import { deskPaths } from "./paths";

export async function serve(): Promise<void> {
  const paths = deskPaths();
  fs.mkdirSync(paths.root, { recursive: true });
  if (process.platform !== "win32") fs.rmSync(paths.socketPath, { force: true });
  const token = newToken();
  const server = net.createServer((socket) => {
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      const line = buffer.slice(0, end);
      buffer = "";
      void handle(line)
        .then((result) => {
          socket.write(`${JSON.stringify(result)}\n`);
          if ((JSON.parse(line) as { op?: string }).op === "shutdown") {
            socket.end();
            server.close();
            process.exit(0);
          }
        })
        .catch(() => {
          socket.write(`${JSON.stringify({ ok: false, error: "browser" })}\n`);
        });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(paths.socketPath, () => resolve());
  });
  if (process.platform !== "win32") fs.chmodSync(paths.socketPath, 0o600);
  fs.writeFileSync(paths.daemonFile, JSON.stringify({ pid: process.pid, token }));
  const timer = setInterval(() => {
    if (!readLock(paths, Date.now())) {
      clearInterval(timer);
      void browserClose().finally(() => process.exit(0));
    }
  }, 2000);
  timer.unref();

  async function handle(line: string): Promise<Record<string, unknown>> {
    const message = JSON.parse(line) as { token?: string; op?: string; bot?: string; url?: string; selector?: string; text?: string; value?: string; key?: string; full?: boolean };
    if (message.token !== token) return { ok: false, error: "browser" };
    if (message.op === "shutdown") {
      await browserClose();
      fs.rmSync(paths.daemonFile, { force: true });
      return { ok: true };
    }
    const bot = message.bot ?? "";
    const held = holderOrError(paths, bot, Date.now());
    if ("error" in held) return held;
    try {
      if (message.op === "open") return await browserOpen(paths, message.url ?? "");
      if (message.op === "text") return await browserText(paths, message.selector ?? "");
      if (message.op === "click") return await browserClick(paths, message.selector ?? "", message.text ?? "");
      if (message.op === "fill") return await browserFill(paths, message.selector ?? "", message.value ?? "");
      if (message.op === "press") return await browserPress(paths, message.key ?? "");
      if (message.op === "screenshot") return await browserScreenshot(paths, Boolean(message.full));
      if (message.op === "download") return await browserDownload(paths, message.url ?? "");
      if (message.op === "links") return await browserLinks(paths);
      if (message.op === "close") return await browserClose();
      return { ok: false, error: "bad_args" };
    } catch (error) {
      return browserError(error);
    }
  }
  void pidAlive;
}
