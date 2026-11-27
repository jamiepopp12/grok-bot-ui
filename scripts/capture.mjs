import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const browser = await puppeteer.launch({
  executablePath: "/usr/local/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});

const page = await browser.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});

await mkdir("/opt/cursor/artifacts", { recursive: true });

async function shot(name) {
  await page.screenshot({ path: `/opt/cursor/artifacts/${name}.png` });
}

await page.goto("http://127.0.0.1:47331/?shot=idle", { waitUntil: "networkidle0" });
await page.waitForSelector("[data-phase=idle]");
await new Promise((resolve) => setTimeout(resolve, 400));
await shot("jarvis-idle");

await page.goto("http://127.0.0.1:47331/?shot=listening", { waitUntil: "networkidle0" });
await page.waitForSelector("[data-phase=listening]");
await new Promise((resolve) => setTimeout(resolve, 400));
await shot("jarvis-listening");

await page.goto("http://127.0.0.1:47331/?shot=talking", { waitUntil: "networkidle0" });
await page.waitForSelector("[data-phase=speaking]");
await new Promise((resolve) => setTimeout(resolve, 500));
await shot("jarvis-talking");

await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
await page.goto("http://127.0.0.1:47331/?shot=talking", { waitUntil: "networkidle0" });
await new Promise((resolve) => setTimeout(resolve, 300));
await shot("jarvis-talking-phone");
await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });

async function clickText(label) {
  await page.waitForFunction(
    (text) => [...document.querySelectorAll("button")].some((button) => button.textContent?.includes(text)),
    {},
    label,
  );
  await page.evaluate((text) => {
    const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes(text));
    button?.click();
  }, label);
}

await page.goto("http://127.0.0.1:47331/", { waitUntil: "networkidle0" });
await clickText("Begin");
await page.waitForFunction(() => document.body.innerText.includes("Connect Grok"));
await clickText("Set the key up later");
await page.waitForFunction(() => document.body.innerText.includes("Microphone and speaker"));
await clickText("Continue");
await page.waitForFunction(() => document.body.innerText.includes("Test the wake phrase"));
await clickText("Skip for now");
await page.waitForFunction(() => document.body.innerText.includes("Enter the desk"));
await clickText("Enter the desk");
await page.waitForSelector("[data-testid=composer]");
await page.type("[data-testid=composer]", "hello there");
await page.click("[data-testid=send]");
await page.waitForFunction(() => document.body.innerText.includes("the desk hears you") || document.body.innerText.includes("Save the xAI key"));
await page.click("[data-testid=mute]");
await page.waitForSelector("text/Room muted");
await shot("jarvis-flow-muted");

const status = await page.$eval("[data-testid=status]", (node) => node.textContent);
const transcript = await page.$eval("[data-testid=transcript]", (node) => node.textContent);
console.log(JSON.stringify({ status, transcript: transcript?.slice(0, 400), errors }, null, 2));
await browser.close();
