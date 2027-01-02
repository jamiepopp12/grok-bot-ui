import { describe, expect, it } from "vitest";
import type { DeskBot } from "../src/bots/map";
import { detectLiveBotFromSpeech } from "../src/secretary/live-identity";

const bot = (id: string, name: string, aliases: string[] = []): DeskBot =>
  ({ id, name, wakePhrase: name, aliases }) as unknown as DeskBot;

const ROSTER = [
  bot("bambu", "Bambu Assistant", ["bambu"]),
  bot("claude", "Claude"),
  bot("mr-smithers", "Mr. Smithers", ["smithers"]),
  bot("comic-book-guy", "Comic Book Guy"),
  bot("technology-teacher", "Technology Teacher", ["technology"]),
  bot("popp-bot", "Popp Bot"),
];
const detect = (text: string, stageBotId?: string) => detectLiveBotFromSpeech(text, ROSTER, { stageBotId });

describe("fix32 I1: follow who Grok Bot says is speaking", () => {
  it("hears the Bamboo Assistant intro as Bambu", () => {
    expect(detect("Hey Jamie, this is Bamboo Assistant.", "claude")).toMatchObject({ botId: "bambu", kind: "self-intro" });
    expect(detect("This is Bam Boo Assistant.", "claude")?.botId).toBe("bambu");
  });

  it("follows you're-through-to and sending-you transfers", () => {
    expect(detect("You're through to Claude now.", "popp-consulting")).toMatchObject({ botId: "claude", kind: "native-transfer" });
    expect(detect("I'm sending you over to Bambu Assistant.")?.botId).toBe("bambu");
    expect(detect("Routing you to Claude.")?.botId).toBe("claude");
  });

  it("follows a bare roster label only while a different bot is on stage", () => {
    expect(detect("Mr. Smithers, Personal Assistant", "popp-bot")).toMatchObject({ botId: "mr-smithers", kind: "label" });
    expect(detect("Mr. Smithers, Personal Assistant", "mr-smithers")).toBeNull();
    expect(detect("Mr. Smithers, Personal Assistant")).toBeNull();
    expect(detect("Mr. Smithers, can you be my personal assistant?", "popp-bot")).toBeNull();
  });

  it("follows I'm <Name> even when commas split the sentence", () => {
    expect(detect("Hey, I'm Claude, programmer and comic book guy.", "comic-book-guy")).toMatchObject({ botId: "claude", kind: "self-intro" });
    expect(detect("My name is Claude.")?.botId).toBe("claude");
  });

  it("never uses the previous bot (<name> filled me in) as the identity", () => {
    const heard = "Hey, I'm Claude, programmer and comic book guy. Technology filled me in.";
    expect(detect(heard, "comic-book-guy")).toMatchObject({ botId: "claude" });
    expect(detect("Technology filled me in.", "claude")).toBeNull();
  });

  it("does not treat conversation as an introduction", () => {
    const lines = ["I'm going to ask Claude.", "I'm not sure.", "I am Jamie.", "Ask Claude, programmer and comic book guy.", "Claude, can you help me?"];
    for (const text of lines) expect(detect(text, "popp-bot")).toBeNull();
  });
});
