import puppeteer from "puppeteer-core";
import { copyFile, mkdir } from "node:fs/promises";

const browser = await puppeteer.launch({
  executablePath: "/usr/local/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await mkdir("/opt/cursor/artifacts", { recursive: true });
await copyFile("build/icon.png", "/opt/cursor/artifacts/grok-ui-icon.png");

async function shot(name) {
  await page.screenshot({ path: `/opt/cursor/artifacts/${name}.png` });
}

await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
for (const [name, query] of [
  ["grok-ui-idle", "idle"],
  ["grok-ui-listening", "listening"],
  ["grok-ui-talking", "talking"],
]) {
  await page.goto(`http://127.0.0.1:47331/?shot=${query}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("[data-testid=avatar-stage]");
  await new Promise((resolve) => setTimeout(resolve, 400));
  await shot(name);
}

await page.goto("http://127.0.0.1:47331/", { waitUntil: "domcontentloaded" });
await page.evaluate(() => {
  localStorage.setItem(
    "supreme-leader-desk-settings",
    JSON.stringify({ onboardingComplete: true, wakeSensitivity: "loose", polishTranscripts: true }),
  );
});

const viewports = [
  ["1920x1080", 1920, 1080],
  ["125-percent", 1536, 864],
  ["150-percent", 1280, 720],
];
const layout = [];
for (const [name, width, height] of viewports) {
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.goto("http://127.0.0.1:47331/", { waitUntil: "networkidle0" });
  await page.waitForSelector("[aria-label=Settings]");
  await page.click("[aria-label=Settings]");
  await page.waitForSelector("[data-testid=save-settings]");
  const box = await page.evaluate(() => {
    const dialog = document.querySelector("[role=dialog]");
    const save = document.querySelector("[data-testid=save-settings]");
    const footer = document.querySelector("[data-testid=dialog-footer]");
    const scroll = document.querySelector("[data-testid=dialog-scroll]");
    const rect = dialog.getBoundingClientRect();
    const saveRect = save.getBoundingClientRect();
    return {
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollable: scroll.scrollHeight > scroll.clientHeight,
      saveInFooter: footer.contains(save),
      saveTop: saveRect.top,
      saveBottom: saveRect.bottom,
      saveVisible:
        saveRect.top >= 0 &&
        saveRect.left >= 0 &&
        saveRect.bottom <= window.innerHeight &&
        saveRect.right <= window.innerWidth &&
        saveRect.height > 20,
    };
  });
  const inside =
    box.top >= -1 && box.left >= -1 && box.right <= box.innerWidth + 1 && box.bottom <= box.innerHeight + 1;
  await page.click("[data-testid=save-settings]");
  await page.waitForFunction(() => document.body.innerText.includes("Settings saved."));
  layout.push({ name, inside, saveVisible: box.saveVisible, saveInFooter: box.saveInFooter, box });
  await shot(`grok-bot-ui-settings-${name}`);
  if (!box.saveVisible || !box.saveInFooter || !inside) {
    throw new Error(`Save is not fixed in view at ${name}`);
  }
}

console.log(JSON.stringify({ errors, layout }, null, 2));
await browser.close();
