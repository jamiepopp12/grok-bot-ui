import type { Character } from "./types";

export const NEW_BOT_TEMPLATE: Character = {
  id: "new-bot",
  name: "New Bot",
  enabled: false,
  wakePhrase: "New Bot",
  wakeThreshold: 0.88,
  cooldownMs: 1600,
  tagline: "Disabled until you rewrite this file.",
  personaPrompt:
    "You are an original desk character for Jamie Popp. Be brief, useful, and kind. Never use slurs or real-world extremist references. Keep spoken replies to one to three sentences unless he asks for more. Rewrite this prompt before you enable the bot.",
  voice: {
    provider: "auto",
    xaiVoiceId: "rex",
    xaiSpeed: 1,
    useSpeechTags: false,
    elevenLabsVoiceId: "",
    elevenLabsModel: "eleven_flash_v2_5",
    offlinePitch: 1,
    offlineRate: 1,
    offlineVoiceHints: ["Microsoft David", "Microsoft Zira"],
    designNotes:
      "Pick a built-in xAI voice or paste an original voice you designed. Do not clone a real person or an existing character.",
  },
  accent: "#8d7cff",
  accentSecondary: "#e7b547",
  emblem: "crown-seal",
  maxSpokenSentences: 3,
};
