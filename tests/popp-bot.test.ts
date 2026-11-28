import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fastPathFor, hearDesk } from "../src/bots/calls";
import { maySpeakConfirmation, parseDictate, queueOrSend, speakRepliesEnabled } from "../src/bots/dictate";
import { botForTranscript } from "../src/bots/map";
import { SUPREME_AGENT_ID } from "../src/bots/supreme";
import { defaultSettings } from "../src/core/settings";
import {
  POPP_LIMIT,
  POPP_PITCH,
  POPP_RATE,
  POPP_ROBOT_DEFAULT,
  POPP_TEST_LINE,
  POPP_VOICE_CHAIN,
  applyRoboticEffect,
  selectPoppVoice,
  type InstalledVoice,
} from "../src/core/popp-voice";
import { UPDATE_CHECK_MS, mayInstallUpdate } from "../src/core/update-gate";

const settings = defaultSettings();
const POPP = "56454737-f1fe-4eeb-846f-de573520f8e8";

describe("Popp bot wake", () => {
  it("sends Popp bot lines only to the default agent and leaves bare Popp alone", () => {
    expect(SUPREME_AGENT_ID).toBe(POPP);
    for (const line of ["Popp bot", "pop bot", "Pop bot", "Popbot", "poppbot", "Grok bot", "Grok bot bot", "Supreme Leader"]) {
      const bot = botForTranscript(line, settings);
      expect(bot?.id, line).toBe("supreme-leader");
      expect(bot?.chatUrl, line).toContain(POPP);
      expect(hearDesk(line).type, line).toBe("wake");
    }
    expect(botForTranscript("Popp", settings)).toBeNull();
    expect(hearDesk("Popp").type).toBe("none");
    expect(botForTranscript("Popp Consulting", settings)?.id).toBe("popp-consulting");
    expect(botForTranscript("Popp Industries", settings)?.id).toBe("popp-industries");
    expect(botForTranscript("Popp Custom Creations", settings)?.id).toBe("popp-custom");
    expect(hearDesk("Popp bot consulting").bot && hearDesk("Popp bot consulting").type).toBe("wake");
    if (hearDesk("Popp bot consulting").type === "wake") {
      expect(hearDesk("Popp bot consulting").type === "wake" && hearDesk("transfer to Popp Consulting").type).toBe("wake");
    }
    expect(hearDesk("transfer to Popp Consulting")).toMatchObject({ type: "wake", bot: { id: "popp-consulting" } });
    expect(hearDesk("transfer to Popp").type).toBe("none");
  });

  it("uses the new portrait and not the app icon", () => {
    const jpg = readFileSync(new URL("../assets/characters/supreme-leader/avatar.jpg", import.meta.url));
    expect(jpg[0]).toBe(0xff);
    expect(jpg[1]).toBe(0xd8);
    expect(jpg.length).toBeGreaterThan(20000);
    const portraits = readFileSync(new URL("../src/renderer/portraits.ts", import.meta.url), "utf8");
    expect(portraits).toContain("supreme-leader/avatar.jpg");
    const station = readFileSync(new URL("../src/renderer/components/Station.tsx", import.meta.url), "utf8");
    expect(station).toContain("supreme-leader/avatar.jpg");
    const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    expect(main).toContain('path.join(app.getAppPath(), "build", "icon.png")');
  });
});

describe("Groundskeeper Willie false wake", () => {
  it("does not treat greetings or will/well as Willie", () => {
    for (const line of ["", "okay", "hello", "we'll", "will", "well", "Willie", "Willy", "Will"]) {
      expect(botForTranscript(line, settings), line).toBeNull();
      const heard = hearDesk(line);
      expect(heard.type === "wake" && heard.bot.id === "willie", line).toBe(false);
    }
    const greeting = hearDesk("Well, hello there");
    expect(greeting.type).toBe("none");
    const named = hearDesk("Well, hello. Supreme Leader here.");
    expect(named.type === "wake" && named.type === "wake" && named.bot.id === "willie").toBe(false);
    expect(botForTranscript("Groundskeeper", settings)?.id).toBe("willie");
    expect(botForTranscript("Groundskeeper Willie", settings)?.id).toBe("willie");
    expect(botForTranscript("Groundskeeper Willy", settings)?.id).toBe("willie");
    expect(botForTranscript("Willie", settings)).toBeNull();
  });
});

describe("fast transfer path", () => {
  it("hangs up as soon as a transfer is recognized and only arms on a prefix", () => {
    expect(fastPathFor("transfer me to Homer")).toMatchObject({ action: "commit", hangup: true, botId: "homer" });
    expect(fastPathFor("transfer to")).toMatchObject({ action: "commit", hangup: true, botId: "" });
    expect(fastPathFor("transfer")).toMatchObject({ action: "arm", hangup: false });
    expect(fastPathFor("hello")).toMatchObject({ action: "none" });
    expect(fastPathFor("")).toMatchObject({ action: "none" });
    expect(fastPathFor("end call")).toMatchObject({ action: "commit", hangup: true, botId: "" });
  });
});

describe("dictation", () => {
  it("parses message and tell, and queues while a call is up", () => {
    const homer = parseDictate("message Homer turn on the lamp");
    expect(homer?.bot.id).toBe("homer");
    expect(homer?.body).toBe("turn on the lamp");
    expect(parseDictate("tell Homer the door is open")?.bot.id).toBe("homer");
    expect(parseDictate("message Popp bot status please")?.bot.id).toBe("supreme-leader");
    expect(parseDictate("message Popp the invoice")).toBeNull();
    const item = { botId: "homer", botName: "Homer", chatUrl: "grokbot://app/v1/agent?id=x", text: "hi" };
    expect(queueOrSend(true, item, []).send).toBeNull();
    expect(queueOrSend(false, item, []).send?.text).toBe("hi");
    expect(maySpeakConfirmation(true, true)).toBe(false);
    expect(maySpeakConfirmation(false, true)).toBe(true);
    expect(speakRepliesEnabled()).toBe(false);
  });
});

describe("silent updates", () => {
  it("never installs during a call", () => {
    expect(UPDATE_CHECK_MS).toBe(2 * 60 * 60 * 1000);
    const downloaded = { downloaded: true, idle: true, quitting: false, callActive: false };
    expect(mayInstallUpdate(downloaded)).toBe(true);
    expect(mayInstallUpdate({ ...downloaded, callActive: true })).toBe(false);
    expect(mayInstallUpdate({ ...downloaded, callActive: true, quitting: true })).toBe(false);
    expect(mayInstallUpdate({ ...downloaded, idle: false, quitting: true })).toBe(true);
    expect(mayInstallUpdate({ ...downloaded, idle: false })).toBe(false);
    expect(mayInstallUpdate({ ...downloaded, downloaded: false })).toBe(false);
  });
});

describe("Popp bot voice", () => {
  const ryan: InstalledVoice = {
    name: "Microsoft Ryan Online (Natural) - English (United Kingdom)",
    culture: "en-GB",
    engine: "winrt",
  };
  const thomas: InstalledVoice = {
    name: "Microsoft Thomas Online (Natural) - English (United Kingdom)",
    culture: "en-GB",
    engine: "winrt",
  };
  const george: InstalledVoice = { name: "Microsoft George - English (United Kingdom)", culture: "en-GB", engine: "sapi" };
  const hazel: InstalledVoice = { name: "Microsoft Hazel", culture: "en-GB", engine: "sapi" };
  const david: InstalledVoice = { name: "Microsoft David", culture: "en-US", engine: "sapi" };
  const susan: InstalledVoice = { name: "Microsoft Susan - English (United Kingdom)", culture: "en-GB", engine: "sapi" };

  it("walks the preference list, then any en-GB voice, then the default", () => {
    expect(POPP_VOICE_CHAIN[0]).toMatch(/Ryan/);
    expect(POPP_RATE).toBe(1.05);
    expect(POPP_PITCH).toBe(0.9);
    expect(POPP_ROBOT_DEFAULT).toBeGreaterThanOrEqual(0.1);
    expect(POPP_ROBOT_DEFAULT).toBeLessThanOrEqual(0.15);
    expect(POPP_TEST_LINE).toContain("Good morning, Jamie");
    expect(selectPoppVoice([david, ryan]).name).toBe(ryan.name);
    expect(selectPoppVoice([thomas]).matched).toBe("Microsoft Thomas Online (Natural)");
    expect(selectPoppVoice([george, david]).name).toBe(george.name);
    expect(selectPoppVoice([hazel, david]).name).toBe(hazel.name);
    expect(selectPoppVoice([susan, david])).toMatchObject({ via: "en-gb", name: susan.name });
    expect(selectPoppVoice([david])).toMatchObject({ via: "default", name: "" });
    expect(selectPoppVoice([], "Microsoft Hazel")).toMatchObject({ via: "default" });
    expect(selectPoppVoice([hazel, ryan], hazel.name)).toMatchObject({ via: "pinned", name: hazel.name });
    expect(selectPoppVoice([ryan], "missing voice").name).toBe(ryan.name);
  });

  it("keeps the robotic chain under -1 dBFS", () => {
    const input = new Float32Array(16000);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin((2 * Math.PI * 180 * i) / 16000) * 1.4;
    const dry = applyRoboticEffect(input, 16000, 0);
    expect(dry).toBe(input);
    const wet = applyRoboticEffect(input, 16000, POPP_ROBOT_DEFAULT);
    let peak = 0;
    for (const sample of wet) peak = Math.max(peak, Math.abs(sample));
    expect(peak).toBeLessThanOrEqual(POPP_LIMIT + 1e-4);
    expect(peak).toBeGreaterThan(0.05);
  });
});
