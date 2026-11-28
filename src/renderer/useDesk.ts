import { useEffect, useRef, useState } from "react";
import { MicLoop, playPcmBytes, speakBrowser } from "./audio/mic";
import { getBridge } from "./bridge";
import { resampleLinear } from "../audio/resample";
import { CancelledError } from "../core/errors";
import { Orchestrator } from "../core/orchestrator";
import { encodeInt16 } from "../core/pcm";
import { chooseSttBackend, chooseTtsProvider } from "../core/providers";
import { Session } from "../core/session";
import type { ApiMessage, Character, ChatLine, Phase, Settings, TextToSpeech } from "../core/types";
import { hangupCountdown, hearDesk, shouldHangUp, botSpeechDetectable, defaultPhraseLists, fastPathFor, inCallGuard } from "../bots/calls";
import { phraseLines } from "../bots/phrases";
import { cleanupRequest } from "../bots/supreme";
import { BOTS, type DeskBot } from "../bots/map";
import { maySpeakConfirmation, parseDictate, queueOrSend, speakRepliesEnabled, type OutboundMessage } from "../bots/dictate";
import { POPP_PITCH, POPP_RATE, POPP_TEST_LINE, poppVoiceHints } from "../core/popp-voice";
import { playHangupChime } from "./audio/chime";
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
  const activeBotRef = useRef<DeskBot>(BOTS[0]!);
  const [activeBot, setActiveBot] = useState<DeskBot>(BOTS[0]!);
  const [onCall, setOnCall] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [hangupIn, setHangupIn] = useState<number | null>(null);
  const onCallRef = useRef(false);
  const actionsRef = useRef<{ switchTo: (bot: DeskBot) => void; hangUp: () => void }>({
    switchTo: () => undefined,
    hangUp: () => undefined,
  });
  const lastVoiceRef = useRef(0);
  const [exchange, setExchange] = useState<{ raw: string; cleaned: string } | null>(null);
  const guardUntilRef = useRef(0);
  const armedMuteRef = useRef(false);
  const fastHandledRef = useRef(false);
  const transcribeRef = useRef<(pcm: Float32Array) => Promise<string>>(async () => "");
  const partialRef = useRef<(pcm: Float32Array) => void>(() => undefined);
  const queueRef = useRef<OutboundMessage[]>([]);
  const dictateGen = useRef(0);
  const pttRef = useRef(false);
  const pendingDictateRef = useRef<{ bot: DeskBot; body: string } | null>(null);
  const [pendingMessage, setPendingMessage] = useState<{ botName: string; text: string; cleaning: boolean } | null>(null);
  const [pttArmed, setPttArmed] = useState(false);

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
    transcribeRef.current = (pcm) => stt.transcribe(pcm, 16000);
    const llm = {
      streamReply(_apiMessages: ApiMessage[], _signal?: AbortSignal) {
        return (async function* botReply() {
          throw new Error("This desk switches live calls. It does not type into Grok Bot.");
        })();
      },
    };
    const tts: TextToSpeech = {
      provider: "offline",
      async speak(text, opts) {
        const current = characterRef.current;
        const botVoice = activeBotRef.current.voice;
        const popp = activeBotRef.current.id === "supreme-leader";
        const preference = popp ? "offline" : settingsRef.current.ttsProvider === "auto" ? current.voice.provider : settingsRef.current.ttsProvider;
        const abort = () => bridge.cancelSpeak();
        opts?.signal?.addEventListener("abort", abort);
        const result = await bridge.speak({
          text,
          voice: {
            ...current.voice,
            provider: preference,
            xaiVoiceId: botVoice.xaiVoiceId,
            xaiSpeed: botVoice.xaiSpeed,
            useSpeechTags: botVoice.useSpeechTags,
            offlinePitch: popp ? POPP_PITCH : botVoice.offlinePitch,
            offlineRate: popp ? POPP_RATE : botVoice.offlineRate,
            offlineVoiceHints: popp ? poppVoiceHints(settingsRef.current.poppVoice) : botVoice.offlineVoiceHints,
          },
          preference,
          voiceMode: popp ? "popp" : "legacy",
          pinnedVoice: popp ? settingsRef.current.poppVoice : "",
        });
        opts?.signal?.removeEventListener("abort", abort);
        if (opts?.signal?.aborted) throw new CancelledError();
        if (result.error) throw new Error(result.error);
        const level = (value: number) => {
          levelRef.current = value;
          opts?.onAmplitude?.(value);
        };
        if (result.audioBase64) {
          const robot = popp && result.provider === "offline" ? settingsRef.current.roboticEffect : 0;
          await playPcmBytes(base64ToBytes(result.audioBase64), level, opts?.signal, settingsRef.current.speakerDeviceId, robot);
          return;
        }
        await speakBrowser(text, botVoice.offlinePitch, botVoice.offlineRate, level, opts?.signal);
      },
    };
    const switchTo = async (bot: DeskBot, transcript: string) => {
      if (armedMuteRef.current) {
        armedMuteRef.current = false;
        void bridge.muteGrok(false);
      }
      let missed = "";
      if (onCallRef.current) {
        const ended = await bridge.hangupCall();
        if (!ended.ok) missed = "Tap Hang up in Grok Bot. ";
      }
      activeBotRef.current = bot;
      setActiveBot(bot);
      onCallRef.current = true;
      setOnCall(true);
      lastVoiceRef.current = Date.now();
      setHangupIn(null);
      const opened = await bridge.summonBot(bot.chatUrl);
      guardUntilRef.current = Date.now() + 2500;
      setHint(opened.started ? `On call with ${bot.name}.` : `${missed}${opened.message || "Tap Call in Grok Bot."}`);
      if (settingsRef.current.polishTranscripts && hasKeyRef.current && bridge.isDesktop) {
        void bridge
          .streamChat(
            { messages: cleanupRequest(transcript), model: settingsRef.current.model, reasoningEffort: "low" },
            () => undefined,
          )
          .catch(() => undefined);
      }
    };
    const finishCall = async (reason: "command" | "silence") => {
      if (!onCallRef.current && reason === "silence") return;
      const wasOn = onCallRef.current;
      onCallRef.current = false;
      setOnCall(false);
      setHangupIn(null);
      if (wasOn) void playHangupChime();
      guardUntilRef.current = Date.now() + 1500;
      const ended = await bridge.hangupCall();
      setHint(ended.ok ? "Call ended." : "Tap Hang up in Grok Bot.");
      const next = queueRef.current.shift();
      if (next && !onCallRef.current) void offerDictate(next);
    };
    actionsRef.current = {
      switchTo: (bot) => void switchTo(bot, bot.wakePhrase),
      hangUp: () => void finishCall("command"),
    };
    partialRef.current = (pcm) => {
      if (Date.now() < guardUntilRef.current) return;
      const lists = defaultPhraseLists();
      void transcribeRef.current(pcm)
        .then(async (text) => {
          const plan = fastPathFor(text, settingsRef.current.wakeSensitivity, {
            transfer: phraseLines(settingsRef.current.transferPhrases, lists.transfer),
            hangup: phraseLines(settingsRef.current.hangupPhrases, lists.hangup),
          });
          if (plan.action === "arm" && !armedMuteRef.current) {
            armedMuteRef.current = true;
            await bridge.muteGrok(true);
            return;
          }
          if (plan.action !== "commit") return;
          if (armedMuteRef.current) {
            armedMuteRef.current = false;
            await bridge.muteGrok(false);
          }
          if (plan.botId) {
            if (fastHandledRef.current) return;
            fastHandledRef.current = true;
            const bot = BOTS.find((item) => item.id === plan.botId);
            if (bot) await switchTo(bot, text);
            return;
          }
          if (plan.hangup && onCallRef.current && !fastHandledRef.current) {
            fastHandledRef.current = true;
            await finishCall("command");
          }
        })
        .catch(() => undefined);
    };
    const orch = new Orchestrator(
      character,
      session,
      stt,
      llm,
      tts,
      settings.wakeThreshold ?? character.wakeThreshold,
    );
    const heardNow = (transcript: string) => {
      const lists = defaultPhraseLists();
      return hearDesk(transcript, settingsRef.current.wakeSensitivity, {
        transfer: phraseLines(settingsRef.current.transferPhrases, lists.transfer),
        hangup: phraseLines(settingsRef.current.hangupPhrases, lists.hangup),
      });
    };
    const offerDictate = (item: OutboundMessage) => {
      const routed = queueOrSend(onCallRef.current, item, queueRef.current);
      queueRef.current = routed.queued;
      if (!routed.send) {
        setHint(`Queued for ${item.botName} until this call ends.`);
        return;
      }
      const gen = ++dictateGen.current;
      setPendingMessage({ botName: item.botName, text: item.text, cleaning: true });
      void (async () => {
        let text = item.text;
        if (hasKeyRef.current && bridge.isDesktop) {
          try {
            let cleaned = "";
            await bridge.streamChat(
              { messages: cleanupRequest(item.text), model: settingsRef.current.model, reasoningEffort: "low" },
              (token) => {
                cleaned += token;
              },
            );
            text = cleaned.trim() || item.text;
          } catch {
            text = item.text;
          }
        }
        if (gen !== dictateGen.current) return;
        if (onCallRef.current) {
          queueRef.current.push({ ...item, text });
          setPendingMessage(null);
          setHint(`Queued for ${item.botName} until this call ends.`);
          return;
        }
        setPendingMessage({ botName: item.botName, text, cleaning: false });
        window.setTimeout(() => {
          if (gen !== dictateGen.current) return;
          void sendDictation({ ...item, text });
        }, 3000);
      })();
    };
    const sendDictation = async (item: OutboundMessage) => {
      setPendingMessage(null);
      if (onCallRef.current) {
        queueRef.current.push(item);
        setHint(`Queued for ${item.botName} until this call ends.`);
        return;
      }
      if (maySpeakConfirmation(onCallRef.current, settingsRef.current.speakConfirmations) && speakRepliesEnabled() === false) {
        guardUntilRef.current = Date.now() + 4000;
        const spoken = await bridge.speak({
          text: `Sending to ${item.botName}. ${item.text}`,
          voice: {
            ...characterRef.current.voice,
            offlinePitch: POPP_PITCH,
            offlineRate: POPP_RATE,
            offlineVoiceHints: poppVoiceHints(settingsRef.current.poppVoice),
          },
          preference: "offline",
          voiceMode: "popp",
          pinnedVoice: settingsRef.current.poppVoice,
        });
        if (spoken.audioBase64) {
          await playPcmBytes(base64ToBytes(spoken.audioBase64), () => undefined, undefined, settingsRef.current.speakerDeviceId, settingsRef.current.roboticEffect);
        }
      }
      const result = await bridge.deliverMessage(item.chatUrl, item.text);
      setHint(result.sent ? `Sent to ${item.botName}.` : result.message);
      const next = queueRef.current.shift();
      if (next) offerDictate(next);
    };
    orch.setSpotter((transcript) => {
      if (inCallGuard(Math.max(0, guardUntilRef.current - 2500), Date.now())) {
        return onCallRef.current ? "speech" : "nomatch";
      }
      if (pttRef.current) {
        pttRef.current = false;
        setPttArmed(false);
        const parsed = parseDictate(transcript);
        const body = parsed?.body || transcript.trim();
        const bot = parsed?.bot ?? activeBotRef.current;
        if (body) {
          pendingDictateRef.current = { bot, body };
          return "dictate";
        }
      }
      const dictated = parseDictate(transcript);
      if (dictated) {
        pendingDictateRef.current = dictated;
        return "dictate";
      }
      if (fastHandledRef.current) {
        fastHandledRef.current = false;
        if (armedMuteRef.current) {
          armedMuteRef.current = false;
          void bridge.muteGrok(false);
        }
        return onCallRef.current ? "speech" : "nomatch";
      }
      const heard = heardNow(transcript);
      if (heard.type === "none" && armedMuteRef.current) {
        armedMuteRef.current = false;
        void bridge.muteGrok(false);
      }
      if (heard.type === "end") return "end";
      if (heard.type === "wake") return "wake";
      return onCallRef.current ? "speech" : "nomatch";
    });
    const stop = orch.on((event) => {
      if (event.type === "wake") {
        const heard = heardNow(event.transcript);
        if (heard.type === "wake") void switchTo(heard.bot, event.transcript);
      } else if (event.type === "dictate") {
        const pending = pendingDictateRef.current;
        pendingDictateRef.current = null;
        if (pending) {
          offerDictate({ botId: pending.bot.id, botName: pending.bot.name, chatUrl: pending.bot.chatUrl, text: pending.body });
        }
      } else if (event.type === "end") {
        if (onCallRef.current) void finishCall("command");
      } else if (event.type === "speech") {
        lastVoiceRef.current = Date.now();
      } else if (event.type === "phase") {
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
    orchRef.current?.setSensitivity(settings.wakeSensitivity);
  }, [character, settings.wakeThreshold, settings.wakeSensitivity]);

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
          if (onCallRef.current && level > 0.12) lastVoiceRef.current = Date.now();
        },
        onStart: () => {
          if (orchRef.current?.phase === "listening") window.clearTimeout(listenTimerRef.current);
        },
        onPartial: (pcm) => partialRef.current(pcm),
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
    if (!onCall) {
      setHangupIn(null);
      return;
    }
    const timer = window.setInterval(() => {
      const timeout = settingsRef.current.silenceSeconds;
      const speaking = botSpeechDetectable();
      if (shouldHangUp(lastVoiceRef.current, Date.now(), timeout, speaking)) {
        onCallRef.current = false;
        setOnCall(false);
        setHangupIn(null);
        void playHangupChime();
        void bridge.hangupCall().then((ended) => {
          setHint(ended.ok ? "Call ended." : "Tap Hang up in Grok Bot.");
        });
        return;
      }
      setHangupIn(hangupCountdown(lastVoiceRef.current, Date.now(), timeout, speaking));
    }, 250);
    return () => window.clearInterval(timer);
  }, [onCall, bridge]);

  useEffect(() => {
    const idle = phase === "idle" || phase === "listening" || phase === "muted";
    void bridge.reportActivity({ callActive: onCall, idle });
  }, [phase, onCall, bridge]);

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
    activeBot,
    onCall,
    hint,
    hangupIn,
    callLabel: onCall ? `On call with ${activeBot.name}` : "Idle — say a name",
    switchToBot: (bot: DeskBot) => actionsRef.current.switchTo(bot),
    hangUp: () => actionsRef.current.hangUp(),
    pendingMessage,
    pttArmed,
    armMessage: () => {
      pttRef.current = true;
      setPttArmed(true);
      setHint("Listening. The next phrase is a message.");
    },
    cancelMessage: () => {
      dictateGen.current += 1;
      setPendingMessage(null);
      setHint("Message cancelled.");
    },
    testVoice: (preview?: { poppVoice: string; roboticEffect: number }) => {
      const pin = preview?.poppVoice ?? settingsRef.current.poppVoice;
      const robot = preview?.roboticEffect ?? settingsRef.current.roboticEffect;
      void (async () => {
        const spoken = await bridge.speak({
          text: POPP_TEST_LINE,
          voice: {
            ...characterRef.current.voice,
            offlinePitch: POPP_PITCH,
            offlineRate: POPP_RATE,
            offlineVoiceHints: poppVoiceHints(pin),
          },
          preference: "offline",
          voiceMode: "popp",
          pinnedVoice: pin,
        });
        if (spoken.audioBase64) {
          await playPcmBytes(
            base64ToBytes(spoken.audioBase64),
            (level) => {
              levelRef.current = level;
            },
            undefined,
            settingsRef.current.speakerDeviceId,
            robot,
          );
        }
      })();
    },
    exchange,
    preview: !bridge.isDesktop,
    dismissError: () => setError(null),
    toggleMute: () => setMuted((value) => !value),
    stop: () => orchRef.current?.cancel(),
    clear: () => {
      orchRef.current?.session.clear();
      setMessages([]);
      setDraft("");
      setExchange(null);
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
