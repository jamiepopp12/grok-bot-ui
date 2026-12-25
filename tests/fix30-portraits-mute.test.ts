import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PORTRAITS } from "../src/renderer/portraits";
import { selfMuteCommand } from "../src/secretary/mute";

type Bot = { id: string; name: string; wakePhrase: string; aliases: string[] };

const wakeMap = JSON.parse(readFileSync(resolve(process.cwd(), "bots/wake-map.json"), "utf8")) as { bots: Bot[] };

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Local utterance lookup: longest whole-word match of wakePhrase, name or alias. */
function resolveBot(utterance: string): string | null {
  const text = ` ${norm(utterance)} `;
  let best: { id: string; len: number } | null = null;
  for (const bot of wakeMap.bots) {
    for (const phrase of [bot.wakePhrase, bot.name, ...(bot.aliases ?? [])]) {
      const p = norm(phrase);
      if (p && text.includes(` ${p} `) && (!best || p.length > best.len)) best = { id: bot.id, len: p.length };
    }
  }
  return best ? best.id : null;
}

describe("fix30 transfer portraits", () => {
  it("has claude and gemini in wake-map.json with the right agent ids", () => {
    const claude = wakeMap.bots.find((b) => b.id === "claude");
    const gemini = wakeMap.bots.find((b) => b.id === "gemini");
    expect(claude?.name).toBe("Claude - Programmer");
    expect(claude?.wakePhrase).toBe("Claude");
    expect(claude?.aliases).toEqual([
      "Claude - Programmer",
      "Claude Programmer",
      "Claude-Programmer",
      "the programmer",
      "Claude - Consultant",
      "Claude Consultant",
    ]);
    expect(JSON.stringify(claude)).toContain("08808fd6-90a4-4403-a19a-5b07d95581d9");
    expect(gemini?.name).toBe("Gemini - Consultant");
    expect(gemini?.wakePhrase).toBe("Gemini");
    expect(gemini?.aliases).toEqual(["Gemini - Consultant", "Gemini Consultant"]);
    expect(JSON.stringify(gemini)).toContain("9e47fcc5-2eb5-42fa-8eb0-936d95eeafba");
  });

  it("has unique bot ids", () => {
    const ids = wakeMap.bots.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("resolves utterances to claude and gemini", () => {
    expect(resolveBot("Claude")).toBe("claude");
    expect(resolveBot("Claude - Consultant")).toBe("claude");
    expect(resolveBot("hey Claude Consultant")).toBe("claude");
    expect(resolveBot("Gemini")).toBe("gemini");
    expect(resolveBot("Gemini - Consultant")).toBe("gemini");
    expect(resolveBot("Gemini Consultant")).toBe("gemini");
  });

  it("has portrait entries for claude, gemini and marge", () => {
    for (const id of ["claude", "gemini", "marge"]) {
      expect(PORTRAITS[id], id).toBeTruthy();
      expect(wakeMap.bots.some((b) => b.id === id), id).toBe(true);
    }
  });

  it("has the claude and gemini avatar PNGs on disk", () => {
    expect(existsSync(resolve(process.cwd(), "assets/characters/claude/avatar.png"))).toBe(true);
    expect(existsSync(resolve(process.cwd(), "assets/characters/gemini/avatar.png"))).toBe(true);
  });

  it('resolves "Marge - Printer" to marge', () => {
    expect(resolveBot("Marge - Printer")).toBe("marge");
    expect(resolveBot("Marge")).toBe("marge");
    expect(PORTRAITS["marge"]).toBeTruthy();
  });
});

describe("fix30 verbal mute", () => {
  const mutes = [
    "mute",
    "Mute.",
    "Popp Bot mute",
    "popp bot, mute",
    "hey popp mute yourself",
    "popp mute",
    "okay popp bot mute please",
    "please mute",
    "hey mute",
    "pop bot mute",
    "bob bot mute",
    "please mute popp bot",
    "mute popp bot",
    "mute yourself please",
    "can you mute",
    "could you please mute yourself",
    "go ahead and mute",
    "just mute",
    "hey popp can you just mute yourself please",
    "mute the mic",
  ];
  for (const phrase of mutes) {
    it(`mute: "${phrase}"`, () => {
      expect(selfMuteCommand(phrase)).toBe("mute");
    });
  }

  const unmutes = [
    "unmute",
    "Unmute.",
    "un-mute",
    "hey popp unmute",
    "popp bot unmute yourself",
    "please unmute",
    "okay popp bot unmute please",
    "unmute popp bot",
    "can you unmute",
    "go ahead and unmute",
    "just unmute",
  ];
  for (const phrase of unmutes) {
    it(`unmute: "${phrase}"`, () => {
      expect(selfMuteCommand(phrase)).toBe("unmute");
    });
  }

  const ignored = [
    "don't unmute",
    "dont unmute",
    "please don't mute",
    "muted audio",
    "unmuted",
    "mute the music",
    "i will unmute later",
    "popp bot",
    "hey popp",
    "",
  ];
  for (const phrase of ignored) {
    it(`ignored: "${phrase}"`, () => {
      expect(selfMuteCommand(phrase)).toBeNull();
    });
  }

  it('never returns "mute" for any unmute phrase', () => {
    for (const phrase of unmutes) expect(selfMuteCommand(phrase)).not.toBe("mute");
  });
});
