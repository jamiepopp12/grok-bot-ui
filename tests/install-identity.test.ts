import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createEmoteRegistry, FIX20_EMOTE_IDS, stepIdleEmoteScheduler } from "../src/secretary/emote-registry";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("2.0.0 in-place upgrade", () => {
  it("keeps the 1.0.21 app id, product key, exe, and install directory", () => {
    const nsi = read("../installer/grok-ui.nsi");
    const builder = read("../electron-builder.yml");
    const main = read("../src/main/main.ts");
    const secrets = read("../src/main/secrets.ts");
    const workflow = read("../.github/workflows/test-installer.yml");
    const pkg = JSON.parse(read("../package.json")) as { version: string };

    expect(pkg.version).toBe("2.5.0");
    expect(builder).toMatch(/^appId: com\.jamiepopp\.grokui$/m);
    expect(builder).toMatch(/^productName: Popp Bot$/m);
    expect(builder).toMatch(/^executableName: GrokBotUI$/m);
    expect(nsi).toContain('!define APP_ID "com.jamiepopp.grokui"');
    expect(nsi).toContain('!define APPNAME "Popp Bot"');
    expect(nsi).toContain('!define EXE "GrokBotUI.exe"');
    expect(nsi).toContain('!define REGKEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\GrokUI"');
    expect(nsi).toContain('InstallDir "$LOCALAPPDATA\\Grok UI"');
    expect(nsi).toContain('InstallDirRegKey HKCU "${REGKEY}" "InstallLocation"');
    expect(nsi).not.toContain("MUI_PAGE_DIRECTORY");
    expect(main).toContain('app.setAppUserModelId("com.jamiepopp.grokui")');
    expect(main).toContain('path.join(app.getPath("appData"), "Grok UI")');
    expect(secrets).toContain('xai: "GrokUI/xai"');
    expect(workflow).toContain("name: GrokBotUI-Setup-2.5.0");
    expect(workflow).toContain("path: release/GrokBotUI-Setup-2.5.0.exe");
    expect(main).toContain("system-context-menu");
    expect(main).toContain('setAlwaysOnTop(true, "screen-saver")');
    expect(main).not.toContain("setAlwaysOnTop(Boolean(on))");
    expect(main).toContain("showInactive");
    const onboarding = read("../src/renderer/components/Onboarding.tsx");
    expect(onboarding).not.toContain("the desk is ready");
    expect(onboarding).not.toContain("microphone and speakers stay on the Windows defaults");
    expect(onboarding).toContain('id="onboard-xai"');
    expect(onboarding).toContain(">Popp Bot</h1>");
    const webm = readdirSync(new URL("../assets/popbot/emotes", import.meta.url)).filter((name) => name.endsWith(".webm"));
    const mp4 = readdirSync(new URL("../assets/popbot/emotes", import.meta.url)).filter((name) => name.endsWith(".mp4"));
    expect(webm).toHaveLength(33);
    expect(mp4).toHaveLength(33);
    expect(builder).toContain("dist/**/*");
    expect(read("../src/renderer/components/Emblem.tsx")).not.toContain("M34 72");
    expect(read("../src/renderer/components/Emblem.tsx")).toContain("poppbot-head.png");
    expect(read("../scripts/popbot-icons.mjs")).toContain("assets/popbot/poppbot-new.jpg");
    expect(nsi).toContain('!define MUI_ICON "..\\build\\icon.ico"');
    expect(builder).toContain("icon: build/icon.ico");
    expect(main).toContain("title: APP_VISIBLE_NAME");
    expect(main).toContain("setName(APP_VISIBLE_NAME)");
    expect(main).toContain("setToolTip(APP_VISIBLE_NAME)");
    expect(read("../src/secretary/chrome.ts")).toContain('APP_VISIBLE_NAME = "Popp Bot"');
  });
});

describe("fix20 new emotes", () => {
  const emoteFiles = readdirSync(new URL("../assets/popbot/emotes", import.meta.url));
  const manifest = read("../assets/popbot/manifest.json");
  const manifestIds = emoteFiles.filter((name) => name.endsWith(".webm")).map((name) => name.replace(/\.webm$/, ""));
  const registry = createEmoteRegistry();
  const now = 10_000;
  const rolls = [0, 0.001, 0.5, 0.999];
  const idle = { now, nextAt: 0, status: "idle" as "idle" | "live" | "muted", phase: "idle", sleeping: false, funEmotesEnabled: true, activeEmoteUntil: 0, manifestClipIds: new Set(manifestIds), registry };

  it("ships webm, mp4, and manifest entries for every fix20 emote", () => {
    expect(FIX20_EMOTE_IDS).toHaveLength(6);
    for (const id of FIX20_EMOTE_IDS) {
      expect(emoteFiles).toContain(`${id}.webm`);
      expect(emoteFiles).toContain(`${id}.mp4`);
      expect(manifest).toContain(`"${id}"`);
    }
  });

  it("registry resolves all fix20 emotes", () => {
    expect(registry.resolveAvailable(new Set(manifestIds)).map((s) => s.id)).toEqual(expect.arrayContaining([...FIX20_EMOTE_IDS]));
  });

  it("never fires during a call or while sleeping", () => {
    const blocked = [{ ...idle, status: "live" as const }, { ...idle, phase: "talking" }, { ...idle, sleeping: true }];
    for (const state of blocked) {
      for (const roll of rolls) {
        expect(stepIdleEmoteScheduler({ ...state, rng: () => roll }).play).toBeNull();
      }
    }
  });

  it("fires rarely when idle", () => {
    for (const roll of rolls) {
      expect(stepIdleEmoteScheduler({ ...idle, rng: () => roll }).nextAt).toBeGreaterThanOrEqual(now + 14000);
    }
  });
});
