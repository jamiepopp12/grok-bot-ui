export const STACK = {
  llm: {
    provider: "xAI",
    endpoint: "https://api.x.ai/v1/chat/completions",
    model: "grok-4.7",
    reasoningEffort: "low",
    note: "OpenAI-compatible chat completions with a persona prompt. There is no public API for Grok Bot assistants, and this app does not log into grok.com.",
  },
  tts: {
    primary: "xAI POST /v1/tts",
    defaultVoiceId: "sirius",
    optional: "ElevenLabs",
    offline: "Windows Speech Synthesis with an original raised pitch and rate",
  },
  wake: {
    engine: "local-fuzzy-spotter",
    vad: "adaptive-energy",
    note: "The wake phrase lives in the character file. A speech gate plus a short local transcript and a strict fuzzy match keeps false wakes down without training a new model for every bot.",
  },
  stt: {
    preferred: "faster-whisper (CUDA when PyTorch can see the NVIDIA GPU, otherwise CPU)",
    fallback: "Whisper tiny.en running locally in the app (ONNX). Downloaded once, with a progress line.",
  },
} as const;
