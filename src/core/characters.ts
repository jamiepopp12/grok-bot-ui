import { z } from "zod";
import type { Character, EmblemId } from "./types";

const voiceSchema = z.object({
  provider: z.enum(["auto", "xai", "elevenlabs", "offline"]).default("auto"),
  xaiVoiceId: z.string().min(1).default("sirius"),
  xaiSpeed: z.number().min(0.7).max(1.5).default(1.15),
  useSpeechTags: z.boolean().default(true),
  elevenLabsVoiceId: z.string().default(""),
  elevenLabsModel: z.string().min(1).default("eleven_flash_v2_5"),
  offlinePitch: z.number().min(0.4).max(2).default(1.48),
  offlineRate: z.number().min(0.5).max(2).default(1.12),
  offlineVoiceHints: z
    .array(z.string())
    .default(["Microsoft Aria", "Microsoft Zira", "Microsoft David"]),
  designNotes: z.string().default(""),
});

const characterSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "use lowercase letters, numbers, and hyphens"),
  name: z.string().min(1).max(80),
  enabled: z.boolean(),
  wakePhrase: z.string().min(2).max(80),
  wakeThreshold: z.number().min(0.6).max(0.99).default(0.88),
  cooldownMs: z.number().int().min(0).max(10_000).default(1600),
  tagline: z.string().max(160).default(""),
  personaPrompt: z.string().min(40),
  voice: voiceSchema,
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "accent must be a #rrggbb color"),
  accentSecondary: z.string().regex(/^#[0-9a-fA-F]{6}$/, "accentSecondary must be a #rrggbb color"),
  emblem: z.string().min(1).default("crown-seal"),
  maxSpokenSentences: z.number().int().min(1).max(12).default(3),
});

export interface CharacterEntry {
  source: string;
  json: string;
}

export interface LoadError {
  source: string;
  message: string;
}

export interface Registry {
  characters: Character[];
  errors: LoadError[];
}

function zodMessage(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join("; ");
}

export function parseCharacter(data: unknown, source = "character"): Character {
  const parsed = characterSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`${source}: ${zodMessage(parsed.error)}`);
  }
  const emblem: EmblemId = parsed.data.emblem === "crown-seal" ? "crown-seal" : "crown-seal";
  return { ...parsed.data, emblem };
}

export function loadRegistry(entries: CharacterEntry[]): Registry {
  const characters: Character[] = [];
  const errors: LoadError[] = [];
  for (const entry of entries) {
    try {
      const data = JSON.parse(entry.json) as unknown;
      characters.push(parseCharacter(data, entry.source));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ source: entry.source, message });
    }
  }
  return { characters: mergeCharacters(characters), errors };
}

/** Later entries win, so a file in the personal folder can replace a built-in bot. */
export function mergeCharacters(characters: Character[]): Character[] {
  const map = new Map<string, Character>();
  for (const character of characters) map.set(character.id, character);
  return [...map.values()];
}

export function enabledCharacters(characters: Character[]): Character[] {
  return characters.filter((character) => character.enabled);
}

export function activeCharacter(
  characters: Character[],
  preferredId?: string | null,
): Character | null {
  const enabled = enabledCharacters(characters);
  if (!enabled.length) return null;
  if (preferredId) {
    const found = enabled.find((character) => character.id === preferredId);
    if (found) return found;
  }
  return enabled[0] ?? null;
}

export function collectJsonEntries(
  files: { source: string; name: string; json: string }[],
): CharacterEntry[] {
  return files
    .filter((file) => file.name.toLowerCase().endsWith(".json"))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((file) => ({ source: file.source, json: file.json }));
}
