import { useEffect, useRef, useState } from "react";
import { MicLoop, playPcmBytes, speakBrowser } from "./audio/mic";
import { getBridge } from "./bridge";
import { resampleLinear } from "../audio/resample";
import { CancelledError } from "../core/errors";
import { Orchestrator } from "../core/orchestrator";
import { encodeInt16 } from "../core/pcm";
import { offlineDeskReply } from "../core/preview";
import { chooseSttBackend, chooseTtsProvider } from "../core/providers";
import { Session } from "../core/session";
import type { ApiMessage, Character, ChatLine, Phase, Settings, TextToSpeech } from "../core/types";
import { WhisperClient } from "./stt/whisperClient";

function bytesToBase64(pcm: Float32Array): string {
  const bytes = new Uint8Array(encodeInt16(pcm).buffer);
  let binary = "";
  const size = 8192;
  for (let i = 0; i < bytes.length; i += size) {
    binary += String.fromCharCode(...bytes.subarray(i, i + size));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function* queueTokens(
  start: (push: (token: string) => void, end: () => void, fail: (error: Error) => void) => void,
): AsyncGenerator<string> {
  const queue: string[] = [];
  let ended = false;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  const poke = () => {
    wake?.();
    wake = null;
  };
  start(
    (token) => {
      queue.push(token);
      poke();
    },
    () => {
      ended = true;
      poke();
    },
    (error) => {
      failure = error;
      ended = true;
      poke();
    },
  );
  while (!ended || queue.length) {
    if (!queue.length) await new Promise<void>((resolve) => {
      wake = resolve;
    });
    while (queue.length) yield queue.shift() ?? "";
  }
  if (failure) throw failure;
}

export function useDesk(character: Character, settings: Settings) {
  const bridge = getBridge();
  const levelRef = useRef(0);
  const settingsRef = useRef(settings);
  const characterRef = useRef(character);
  const acceptRef = useRef(true);
  const mutedRef = useRef(false);
  const sidecarRef = useRef(false);
  settingsRef.current = settings;
  characterRef.current = character;

  const [phase, setPhase] = useState<Phase>("idle");
  const [messages, setMessages] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [modelLabel, setModelLabel] = useState<string | null>("Preparing the speech model…");
  const [sttNote, setSttNote] = useState("Local Whisper");
  const [voiceNote, setVoiceNote] = useState("");
  const orchRef = useRef<Orchestrator | null>(null);
  const listenTimerRef = useRef(0);
  const hasKeyRef = useRef(false);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    const session = new Session();
    const whisper = new WhisperClient((ratio, label) => {
      setModelLabel(ratio >= 1 ? null : `Downloading ${label} · ${Math.round(ratio * 100)}%`);
    });
    const stt = {
      async transcribe(pcm: Float32Array, sampleRate: number) {
        const audio = sampleRate === 16000 ? pcm : resampleLinear(pcm, sampleRate, 16000);
        if (sidecarRef.current && settingsRef.current.sttBackend !== "browser") {
          const result = await bridge.transcribeSidecar(bytesToBase64(audio));
          if (result.ok) return result.text;
        }
        return whisper.transcribe(audio, 16000);
      },
    };
    const llm = {
      streamReply(apiMessages: ApiMessage[], signal?: AbortSignal) {
        const lastUser = [...apiMessages].reverse().find((message) => message.role === "user")?.content ?? "";
        if (!bridge.isDesktop || !hasKeyRef.current) {
          const text = offlineDeskReply(lastUser);
          return (async function* localReply() {
            yield text;
          })();
        }
        return queueTokens((push, end, fail) => {
          const abort = () => {
            bridge.cancelChat();
            fail(new CancelledError());
          };
          signal?.addEventListener("abort", abort);
          void bridge
            .streamChat(
              {
                messages: apiMessages,
                model: settingsRef.current.model,
                reasoningEffort: settingsRef.current.reasoningEffort,
              },
              push,
            )
            .then(() => {
              signal?.removeEventListener("abort", abort);
              if (signal?.aborted) fail(new CancelledError());
              else end();
            })
            .catch((error: unknown) => {
              signal?.removeEventListener("abort", abort);
              const message = error instanceof Error ? error.message : String(error);
              fail(message === "cancelled" ? new CancelledError() : error instanceof Error ? error : new Error(message));
            });
        });
      },
    };
    const tts: TextToSpeech = {
      provider: "offline",
      async speak(text, opts) {
        const current = characterRef.current;
        const preference = settingsRef.current.ttsProvider === "auto" ? current.voice.provider : settingsRef.current.ttsProvider;
        const abort = () => bridge.cancelSpeak();
        opts?.signal?.addEventListener("abort", abort);
        const result = await bridge.speak({ text, voice: { ...current.voice, provider: preference }, preference });
        opts?.signal?.removeEventListener("abort", abort);
        if (opts?.signal?.aborted) throw new CancelledError();
        if (result.error) throw new Error(result.error);
        const level = (value: number) => {
          levelRef.current = value;
          opts?.onAmplitude?.(value);
        };
        if (result.audioBase64) {
          await playPcmBytes(base64ToBytes(result.audioBase64), level, opts?.signal, settingsRef.current.speakerDeviceId);
          return;
        }
        await speakBrowser(text, current.voice.offlinePitch, current.voice.offlineRate, level, opts?.signal);
      },
    };
    const orch = new Orchestrator(
      character,
      session,
      stt,
      llm,
      tts,
      settings.wakeThreshold ?? character.wakeThreshold,
    );
    const stop = orch.on((event) => {
      if (event.type === "phase") {
        acceptRef.current =
          !mutedRef.current && (event.phase === "idle" || event.phase === "listening");
        setPhase(event.phase);
      } else if (event.type === "session") setMessages(event.messages);
      else if (event.type === "draft") setDraft(event.text);
      else if (event.type === "error") setError(event.message);
      else if (event.type === "amplitude") levelRef.current = event.level;
    });
    orchRef.current = orch;
    void bridge.secretStatus().then((status) => {
      hasKeyRef.current = status.xai;
      setHasKey(status.xai);
      setVoiceNote(
        chooseTtsProvider({
          preference: settingsRef.current.ttsProvider,
          hasXaiKey: status.xai,
          hasElevenKey: status.elevenlabs,
          hasElevenVoice: Boolean(character.voice.elevenLabsVoiceId),
        }).reason,
      );
    });
    void bridge.sttStatus().then((status) => {
      sidecarRef.current = status.sidecarReady && settingsRef.current.sttBackend !== "browser";
      setSttNote(
        chooseSttBackend({
          preference: settingsRef.current.sttBackend,
          sidecarReady: status.sidecarReady,
        }).reason,
      );
    });
    void whisper.load().then(
      () => setModelLabel(null),
      (loadError: unknown) => {
        setModelLabel(null);
        setError(loadError instanceof Error ? loadError.message : "The speech model did not load. You can still type.");
      },
    );
    return () => {
      stop();
      orch.cancel();
      orchRef.current = null;
    };
    // The desk session lives for the life of this character.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character.id]);

  useEffect(() => {
    orchRef.current?.setCharacter(character, settings.wakeThreshold ?? character.wakeThreshold);
    orchRef.current?.setThreshold(settings.wakeThreshold ?? character.wakeThreshold);
  }, [character, settings.wakeThreshold]);

  useEffect(() => {
    if (muted) {
      acceptRef.current = false;
      orchRef.current?.setMuted(true);
      return;
    }
    orchRef.current?.setMuted(false);
    acceptRef.current = true;
  }, [muted]);

  useEffect(() => {
    const mic = new MicLoop();
    let stopped = false;
    if (muted) {
      void mic.stop();
      levelRef.current = 0;
      return;
    }
    void mic
      .start(settings.micDeviceId, {
        onLevel: (level) => {
          if (orchRef.current?.phase === "speaking") return;
          levelRef.current = level;
        },
        onStart: () => {
          if (orchRef.current?.phase === "listening") window.clearTimeout(listenTimerRef.current);
        },
        onSegment: (pcm) => {
          const orch = orchRef.current;
          if (!orch || !acceptRef.current) return;
          const run = orch.phase === "listening" ? orch.onCommandSegment(pcm, 16000) : orch.onWakeSegment(pcm, 16000);
          void run.catch((segmentError: unknown) => {
            setError(segmentError instanceof Error ? segmentError.message : "The microphone hit a snag.");
          });
        },
      })
      .catch((micError: unknown) => {
        if (!stopped) {
          setError(
            micError instanceof Error
              ? `Microphone unavailable. ${micError.message}`
              : "Microphone unavailable. Check Windows privacy settings.",
          );
        }
      });
    return () => {
      stopped = true;
      void mic.stop();
    };
  }, [muted, settings.micDeviceId]);

  useEffect(() => {
    if (phase !== "listening") return;
    listenTimerRef.current = window.setTimeout(() => orchRef.current?.returnToIdle(), 8000);
    return () => window.clearTimeout(listenTimerRef.current);
  }, [phase]);

  return {
    phase,
    messages,
    draft,
    error,
    muted,
    hasKey,
    modelLabel,
    sttNote,
    voiceNote,
    levelRef,
    preview: !bridge.isDesktop,
    dismissError: () => setError(null),
    toggleMute: () => setMuted((value) => !value),
    stop: () => orchRef.current?.cancel(),
    clear: () => {
      orchRef.current?.session.clear();
      setMessages([]);
      setDraft("");
    },
    submit: (text: string) => {
      setError(null);
      void orchRef.current?.submitText(text);
    },
    refreshSecrets: async () => {
      const status = await bridge.secretStatus();
      hasKeyRef.current = status.xai;
      setHasKey(status.xai);
      setVoiceNote(
        chooseTtsProvider({
          preference: settings.ttsProvider,
          hasXaiKey: status.xai,
          hasElevenKey: status.elevenlabs,
          hasElevenVoice: Boolean(character.voice.elevenLabsVoiceId),
        }).reason,
      );
    },
  };
}
