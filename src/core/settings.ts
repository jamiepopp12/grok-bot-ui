import { z } from "zod";
import { stripSecretFields } from "./errors";
import { DEFAULT_MODEL, type Settings, type WakeSensitivity } from "./types";

const settingsSchema = z.object({
  onboardingComplete: z.boolean().default(false),
  model: z.string().min(1).default(DEFAULT_MODEL),
  reasoningEffort: z.enum(["low", "medium", "high", "xhigh"]).default("low"),
  ttsProvider: z.enum(["auto", "xai", "elevenlabs", "offline"]).default("auto"),
  sttBackend: z.enum(["auto", "sidecar", "browser"]).default("auto"),
  wakeThreshold: z.number().min(0.6).max(0.99).nullable().default(null),
  wakeSensitivity: z.enum(["strict", "normal", "loose"]).default("loose" satisfies WakeSensitivity),
  micDeviceId: z.string().default(""),
  speakerDeviceId: z.string().default(""),
  launchAtStartup: z.boolean().default(false),
  updateFeedUrl: z.string().default(""),
  botChatUrls: z.record(z.string(), z.string()).default({}),
  polishTranscripts: z.boolean().default(true),
});

export function defaultSettings(): Settings {
  return settingsSchema.parse({});
}

export function parseSettings(raw: unknown): Settings {
  const cleaned = stripSecretFields(raw);
  const parsed = settingsSchema.safeParse(cleaned);
  if (!parsed.success) return defaultSettings();
  return parsed.data;
}
