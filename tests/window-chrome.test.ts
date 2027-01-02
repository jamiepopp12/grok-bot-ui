import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chromeMousePassthrough, muteSessionLevel, windowControlEffect } from "../src/core/window-chrome";
import { localIntent } from "../src/secretary/intent";

describe("window controls and mute", () => {
  it("keeps the title bar clickable and maps the three buttons", () => {
    expect(chromeMousePassthrough()).toBe(false);
    expect(windowControlEffect("minimize")).toBe("minimize");
    expect(windowControlEffect("maximize")).toBe("toggle-maximize");
    expect(windowControlEffect("close")).toBe("close");
  });

  it("mutes the call session to zero and restores the saved level", () => {
    expect(muteSessionLevel(true, 0.8)).toBe(0);
    expect(muteSessionLevel(false, 0.8)).toBe(0.8);
    expect(muteSessionLevel(false, 1.4)).toBe(1);
  });

  it("shows Grok Bot without bringing it in front of Popp Bot", () => {
    const host = readFileSync(new URL("../windows/uia-host.ps1", import.meta.url), "utf8");
    const start = host.indexOf("public static bool Focus()");
    const focus = host.slice(start, start + 420);
    expect(focus).toContain("ShowWindow(hwnd, 4)");
    expect(focus).not.toContain("SetForegroundWindow");
  });

  it("transfers back to Popp Bot and does not transfer a message", () => {
    expect(localIntent("transfer me back to Popp Bot")).toMatchObject({ type: "transfer", botId: "popp-bot" });
    expect(localIntent("transfer me to Homer")).toMatchObject({ type: "transfer", botId: "homer" });
    expect(localIntent("message Comic Book Guy and tell him")).toEqual({ type: "none" });
  });
});
