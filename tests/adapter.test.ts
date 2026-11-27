import { describe, expect, it } from "vitest";
import { CHAT_ADAPTER, probeScript, sendScript } from "../src/grok/adapter";
import { botForTranscript } from "../src/bots/map";
import { defaultSettings } from "../src/core/settings";

describe("chat adapter", () => {
  it("keeps the untested selectors in one place and never asks for a password", () => {
    expect(CHAT_ADAPTER.status).toBe("untested");
    const source = `${probeScript()}\n${sendScript("hello")}`;
    expect(source).toContain("textarea");
    expect(source.toLowerCase()).not.toContain("password");
    expect(source).toContain("Couldn't reach the chat");
  });

  it("maps wake phrases onto bots", () => {
    const settings = defaultSettings();
    expect(botForTranscript("supreme leeder", settings)?.id).toBe("supreme-leader");
    expect(botForTranscript("dream leader", settings)?.id).toBe("supreme-leader");
    expect(botForTranscript("hey homer what is the type", settings)).toBeNull();
    expect(botForTranscript("the supreme court is in session", settings)).toBeNull();
    expect(botForTranscript("leader", settings)).toBeNull();
  });
});
