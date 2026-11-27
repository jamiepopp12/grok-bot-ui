import fs from "node:fs";
import path from "node:path";
import type { DeskPaths } from "./paths";
import { assertPublicUrl } from "./urls";

const LAUNCH_ARGS = [
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-sync",
  "--disable-extensions",
  "--disable-component-update",
  "--disable-save-password-bubble",
  "--password-store=basic",
  "--disable-features=PasswordManager,PasswordManagerOnboarding,AutofillServerCommunication,AutofillEnableAccountWalletStorage,PasswordLeakDetection",
];

type Context = {
  pages(): Array<{ url(): string; title(): Promise<string>; bringToFront(): Promise<void> }>;
  newPage(): Promise<Page>;
  close(): Promise<void>;
  route(pattern: string, handler: (route: Route) => Promise<void>): Promise<void>;
  request: { get(url: string, opts: { maxRedirects: number; timeout: number }): Promise<ResponseLike> };
};

type Page = {
  goto(url: string, opts: { waitUntil: "domcontentloaded"; timeout: number }): Promise<unknown>;
  title(): Promise<string>;
  url(): string;
  locator(selector: string): { innerText(opts: { timeout: number }): Promise<string>; click(opts: { timeout: number }): Promise<void>; fill(value: string, opts: { timeout: number }): Promise<void> };
  getByText(text: string): { first(): { click(opts: { timeout: number }): Promise<void> } };
  keyboard: { press(key: string): Promise<void> };
  screenshot(opts: { path: string; fullPage: boolean; type: "png" }): Promise<unknown>;
  $$eval(selector: string, fn: (nodes: Array<{ textContent: string | null; href: string }>) => Array<{ text: string; href: string }>): Promise<Array<{ text: string; href: string }>>;
};

type Route = { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> };
type ResponseLike = { status(): number; headers(): Record<string, string>; body(): Promise<Buffer> };

let context: Context | null = null;

function assertProfile(paths: DeskPaths): void {
  const profile = path.resolve(paths.profileDir);
  const root = path.resolve(paths.root);
  if (!profile.startsWith(root)) throw new Error("browser");
  const banned = /[\\/](edge|chrome|chromium)[\\/]user data/i;
  if (banned.test(profile)) throw new Error("browser");
}

async function launch(paths: DeskPaths): Promise<Context> {
  assertProfile(paths);
  if (context) return context;
  fs.mkdirSync(paths.profileDir, { recursive: true });
  const load = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<{
    chromium: { launchPersistentContext(dir: string, opts: Record<string, unknown>): Promise<Context> };
  }>;
  const imported = await load("playwright-core");
  const shared = {
    headless: false,
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
    ignoreHTTPSErrors: false,
    args: LAUNCH_ARGS,
  };
  let last: unknown;
  for (const channel of ["msedge", "chrome"] as const) {
    try {
      context = await imported.chromium.launchPersistentContext(paths.profileDir, { ...shared, channel });
      await context.route("**/*", async (route) => {
        const target = route.request().url();
        if (target.startsWith("data:") || target.startsWith("blob:") || target.startsWith("about:")) {
          await route.continue();
          return;
        }
        if (await assertPublicUrl(target)) {
          await route.abort();
          return;
        }
        await route.continue();
      });
      return context;
    } catch (error) {
      last = error;
      context = null;
    }
  }
  void last;
  throw new Error("browser_missing");
}

async function pageOf(paths: DeskPaths): Promise<Page> {
  const current = await launch(paths);
  const existing = current.pages()[0] as unknown as Page | undefined;
  if (existing) return existing;
  return current.newPage();
}

function stamp(prefix: string): string {
  return `${prefix}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
}

export async function browserOpen(paths: DeskPaths, url: string): Promise<Record<string, unknown>> {
  const blocked = await assertPublicUrl(url);
  if (blocked) return { ok: false, error: "bad_url" };
  const page = await pageOf(paths);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  return { ok: true, url: page.url(), title: await page.title() };
}

export async function browserText(paths: DeskPaths, selector: string): Promise<Record<string, unknown>> {
  const page = await pageOf(paths);
  const raw = await page.locator(selector || "body").innerText({ timeout: 10000 });
  const text = raw.slice(0, 20000);
  return { ok: true, text, truncated: raw.length > text.length };
}

export async function browserClick(paths: DeskPaths, selector: string, text: string): Promise<Record<string, unknown>> {
  const page = await pageOf(paths);
  if (selector) await page.locator(selector).click({ timeout: 10000 });
  else await page.getByText(text).first().click({ timeout: 10000 });
  return { ok: true };
}

export async function browserFill(paths: DeskPaths, selector: string, value: string): Promise<Record<string, unknown>> {
  const page = await pageOf(paths);
  await page.locator(selector).fill(value, { timeout: 10000 });
  return { ok: true };
}

export async function browserPress(paths: DeskPaths, key: string): Promise<Record<string, unknown>> {
  const page = await pageOf(paths);
  await page.keyboard.press(key);
  return { ok: true };
}

export async function browserScreenshot(paths: DeskPaths, full: boolean): Promise<Record<string, unknown>> {
  fs.mkdirSync(paths.outDir, { recursive: true });
  const file = path.join(paths.outDir, `${stamp("shot")}.png`);
  const page = await pageOf(paths);
  await page.screenshot({ path: file, fullPage: full, type: "png" });
  return { ok: true, path: file };
}

export async function browserDownload(paths: DeskPaths, url: string): Promise<Record<string, unknown>> {
  const current = await launch(paths);
  let next = url;
  let response: ResponseLike | null = null;
  for (let hop = 0; hop < 5; hop++) {
    const blocked = await assertPublicUrl(next);
    if (blocked) return { ok: false, error: "bad_url" };
    response = await current.request.get(next, { maxRedirects: 0, timeout: 60000 });
    const status = response.status();
    if (status >= 300 && status < 400) {
      const location = response.headers().location || response.headers().Location;
      if (!location) return { ok: false, error: "browser" };
      next = new URL(location, next).toString();
      continue;
    }
    if (status >= 400) return { ok: false, error: "browser" };
    break;
  }
  if (!response) return { ok: false, error: "browser" };
  const body = await response.body();
  if (body.byteLength > 200 * 1024 * 1024) return { ok: false, error: "too_large" };
  fs.mkdirSync(paths.outDir, { recursive: true });
  const base = path.basename(new URL(url).pathname).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "download.bin";
  const file = path.join(paths.outDir, `${stamp("dl")}-${base}`);
  fs.writeFileSync(file, body);
  return { ok: true, path: file };
}

export async function browserLinks(paths: DeskPaths): Promise<Record<string, unknown>> {
  const page = await pageOf(paths);
  const found = await page.$$eval("a[href]", (nodes) =>
    nodes.slice(0, 200).map((node) => ({ text: (node.textContent || "").trim().slice(0, 200), href: node.href })),
  );
  const links = [];
  for (const link of found) {
    if (!(await assertPublicUrl(link.href))) links.push(link);
  }
  return { ok: true, links };
}

export async function browserClose(): Promise<Record<string, unknown>> {
  if (context) await context.close();
  context = null;
  return { ok: true };
}

export function browserError(error: unknown): Record<string, unknown> {
  const message = error instanceof Error ? error.message : "";
  if (message === "browser_missing") return { ok: false, error: "browser_missing" };
  return { ok: false, error: "browser" };
}
