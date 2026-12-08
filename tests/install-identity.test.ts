import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("2.0.0 in-place upgrade", () => {
  it("keeps the 1.0.21 app id, product key, exe, and install directory", () => {
    const nsi = read("../installer/grok-ui.nsi");
    const builder = read("../electron-builder.yml");
    const main = read("../src/main/main.ts");
    const secrets = read("../src/main/secrets.ts");
    const workflow = read("../.github/workflows/test-installer.yml");
    const pkg = JSON.parse(read("../package.json")) as { version: string };

    expect(pkg.version).toBe("2.3.5");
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
    expect(workflow).toContain("name: GrokBotUI-Setup-2.3.5");
    expect(workflow).toContain("path: release/GrokBotUI-Setup-2.3.5.exe");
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
    expect(webm).toHaveLength(23);
    expect(mp4).toHaveLength(23);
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
