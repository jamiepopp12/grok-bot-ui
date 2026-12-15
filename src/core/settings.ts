import { z } from "zod";
import { stripSecretFields } from "./errors";
import { DEFAULT_HANGUP_PHRASES, DEFAULT_TRANSFER_PHRASES } from "../bots/phrases";
import { DEFAULT_CALL_NAMES, DEFAULT_HANGUP_NAMES } from "./uia";
import { POPP_ROBOT_DEFAULT, migrateVoiceVolume, VOICE_VOLUME_DEFAULT, VOICE_VOLUME_MAX, VOICE_VOLUME_MIN } from "./popp-voice";
import { CALL_VOLUME_DEFAULT } from "../secretary/call-volume";
import { REACTION_COOLDOWN_DEFAULT_SEC } from "../secretary/call-emote";
import { DOZE_AFTER_SEC_DEFAULT } from "../secretary/doze";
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
  /** Window stays above other programs only when Jamie turns this on. */
  alwaysOnTop: z.boolean().default(false),
  stayAboveGrok: z.boolean().default(true),
  /** Every few minutes, play a gesture, dance, or hero clip while the desk is idle. */
  funEmotes: z.boolean().default(false),
  updateFeedUrl: z.string().default(""),
  botChatUrls: z.record(z.string(), z.string()).default({}),
  polishTranscripts: z.boolean().default(false),
  botDeskEnabled: z.boolean().default(true),
  mirrorChat: z.boolean().default(false),
  compactMode: z.boolean().default(false),
  halfSide: z.enum(["left", "right", "off"]).default("off"),
  silenceSeconds: z.number().int().min(10).max(120).default(60),
  /** True after the one-time move from the old 30 second hang-up to 60. */
  silenceDefault60: z.boolean().default(false),
  listenSeconds: z.number().int().min(0).max(600).default(60),
  /** Set when a saved 30 second window was moved to the 60 second default. */
  listenWindowExtended: z.boolean().default(false),
  listenForced60: z.boolean().default(false),
  showVoiceTranscript: z.boolean().default(false),
  personalityEnabled: z.boolean().default(true),
  personalityIntensity: z.enum(["low", "medium", "high"]).default("medium"),
  turnGapMs: z.number().int().min(700).max(900).default(800),
  callButtonNames: z.string().default(DEFAULT_CALL_NAMES),
  hangupButtonNames: z.string().default(DEFAULT_HANGUP_NAMES),
  transferPhrases: z.string().default(DEFAULT_TRANSFER_PHRASES.join("\n")),
  hangupPhrases: z.string().default(DEFAULT_HANGUP_PHRASES.join("\n")),
  chatOpen: z.boolean().default(true),
  learnedCall: z
    .object({
      name: z.string().default(""),
      automationId: z.string().default(""),
      controlType: z.string().default(""),
      path: z.array(z.string()).default([]),
    })
    .nullable()
    .default(null),
  learnedHangup: z
    .object({
      name: z.string().default(""),
      automationId: z.string().default(""),
      controlType: z.string().default(""),
      path: z.array(z.string()).default([]),
    })
    .nullable()
    .default(null),
  poppVoice: z.string().default(""),
  roboticEffect: z.number().min(0).max(0.3).default(POPP_ROBOT_DEFAULT),
  voiceVolume: z.number().min(VOICE_VOLUME_MIN).max(VOICE_VOLUME_MAX).default(VOICE_VOLUME_DEFAULT),
  callVolume: z.number().min(0).max(1).default(CALL_VOLUME_DEFAULT),
  reactionCooldownSec: z.number().int().min(15).max(20).default(REACTION_COOLDOWN_DEFAULT_SEC),
  roamAvatar: z.boolean().default(true),
  roamPinned: z.boolean().default(false),
  dozeAfterSec: z.number().int().min(0).max(900).default(DOZE_AFTER_SEC_DEFAULT),
  callerQuietSec: z.number().int().min(0).max(300).default(30),
  speakConfirmations: z.boolean().default(true),
  learnedComposer: z
    .object({
      name: z.string().default(""),
      automationId: z.string().default(""),
      controlType: z.string().default(""),
      path: z.array(z.string()).default([]),
    })
    .nullable()
    .default(null),
  learnedSend: z
    .object({
      name: z.string().default(""),
      automationId: z.string().default(""),
      controlType: z.string().default(""),
      path: z.array(z.string()).default([]),
    })
    .nullable()
    .default(null),
  messageBoxNames: z.string().default("Message, Type a message, Chat"),
  sendButtonNames: z.string().default("Send, Send message"),
  meetingLeadMin: z.number().int().min(1).max(120).default(10),
  weatherLabel: z.string().default("ChampionsGate / Celebration"),
  weatherLat: z.number().min(-90).max(90).default(28.29),
  weatherLon: z.number().min(-180).max(180).default(-81.58),
  notesDir: z.string().default(""),
  googleClientId: z.string().default(""),
  microsoftClientId: z.string().default(""),
  launchers: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        kind: z.enum(["app", "folder"]),
        target: z.string(),
      }),
    )
    .default([]),
});

export function defaultSettings(): Settings {
  return settingsSchema.parse({});
}

export function parseSettings(raw: unknown): Settings {
  const cleaned = stripSecretFields(raw);
  const record = cleaned && typeof cleaned === "object" ? { ...(cleaned as Record<string, unknown>) } : cleaned;
  if (record && typeof record === "object" && "voiceVolume" in record) {
    (record as Record<string, unknown>).voiceVolume = migrateVoiceVolume((record as Record<string, unknown>).voiceVolume);
  }
  const parsed = settingsSchema.safeParse(record);
  if (!parsed.success) return defaultSettings();
  return parsed.data;
}
