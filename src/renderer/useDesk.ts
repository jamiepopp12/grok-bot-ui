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
import { hangupCountdown, hearDesk, planCallChange, shouldHangUp, botSpeechDetectable, defaultPhraseLists, fastPathFor, inCallGuard } from "../bots/calls";
import { handoffSteps, POPP_BOT_ID, poppAddress, shouldAskPopp } from "../bots/handoff";
import { NEAR_MISS_MS, NEAR_SCORE, addressesAsleep, isSilenceHallucination, keepWhisperSegment, segmentIsQuiet, segmentRms } from "../bots/popp-wake";
import { stepCallWatch, type CallWatch } from "../bots/call-watch";
import { listenConfirm, parseListenCommand, shouldSleepListen, type ListenCommand } from "../bots/listen";
import { phraseLines, isStandaloneHangup } from "../bots/phrases";
import { addPhrase, freshPhraseBook, notePhraseUse, parsePhraseCommand, phraseConfirm, removeLatestPhrase, removePhrase, type PhraseBook, type PhraseCommand } from "../bots/personality";
import { composePersona } from "../bots/personality";
import { TRAINING_PHRASES, audioQuality, tuneWakeFromTakes } from "../bots/speaker";
import { panelMessages } from "../core/chat-panel";
import { audioHash, formatTurnTiming, type TurnMarks } from "../core/turn-timing";
import { bargeBeforeAudio, endsMidClause, mergeTranscripts, type TurnPiece } from "../audio/turn";
import { wakeStatsLine, type WakeTune } from "../bots/popp-wake";
import { cleanupRequest } from "../bots/supreme";
import { decideTransfer, botById, wantsGrokForward } from "../bots/desk-route";
import { BOTS, type DeskBot } from "../bots/map";
import { maySpeakConfirmation, parseDictate, queueOrSend, speakRepliesEnabled, type OutboundMessage } from "../bots/dictate";
import { POPP_PITCH, POPP_RATE, POPP_TEST_LINE, POPP_XAI_SPEED, POPP_XAI_VOICE, playbackSink, poppTtsPreference, poppVoiceHints } from "../core/popp-voice";
import { CHEER_MS, LAUGH_MS, replyIsJoke } from "./avatar-pose";
import { quipFromExchange } from "../bots/quips";
import type { Quip } from "./figure-motion";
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

export function useDesk(character: Character, settings: Settings, _onSettings?: (settings: Settings) => void) {
  const bridge = getBridge();
  const levelRef = useRef(0);
  const settingsRef = useRef(settings);
  const characterRef = useRef(character);
  const acceptRef = useRef(true);
  const mutedRef = useRef(false);
  const sidecarRef = useRef(false);
  const wakeTuneRef = useRef<WakeTune>({});
  const phraseBookRef = useRef<PhraseBook>(freshPhraseBook());
  const voiceChannelRef = useRef(false);
  const replyStartedRef = useRef(false);
  const turnPiecesRef = useRef<TurnPiece[]>([]);
  const turnTimerRef = useRef(0);
  const wakeStatsRef = useRef({ heard: 0, hit: 0, miss: 0 });
  const marksRef = useRef<Partial<TurnMarks>>({});
  const trainingRef = useRef<{ index: number; takes: string[] } | null>(null);
  const pendingPhraseRef = useRef<PhraseCommand | null>(null);
  const lastSpeakerRef = useRef<"jamie" | "stranger" | "open">("open");
  const speakLineRef = useRef<(text: string) => Promise<void>>(async () => undefined);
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
  const [lineSpeaking, setLineSpeaking] = useState(false);
  const [laughing, setLaughing] = useState(false);
  const [quip, setQuip] = useState<Quip>("none");
  const [successCheer, setSuccessCheer] = useState(false);
  const laughPlayed = useRef("");
  const quipPlayed = useRef("");
  const nearMissAt = useRef(0);
  const cheerPlayed = useRef("");
  const lineSpeakingRef = useRef(false);
  const [inputLevel, setInputLevel] = useState(0);
  const [wakeFlash, setWakeFlash] = useState(false);
  const [micReady, setMicReady] = useState(true);
  const [asleep, setAsleep] = useState(true);
  const [keepListening, setKeepListening] = useState(false);
  const asleepRef = useRef(true);
  const keepListeningRef = useRef(false);
  const lastPoppAt = useRef(Date.now());
  const pendingListenRef = useRef<ListenCommand | null>(null);
  const pendingTalkRef = useRef("");
  const pendingConfirmRef = useRef<{ id: string; name: string } | null>(null);
  const routedBotRef = useRef<DeskBot | null>(null);
  const rosterRef = useRef<string[]>([]);
  const phaseAtRef = useRef(Date.now());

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
        const started = Date.now();
        if (sidecarRef.current && settingsRef.current.sttBackend !== "browser") {
          const result = await bridge.transcribeSidecar(bytesToBase64(audio));
          if (result.ok) {
            marksRef.current.transcript = Date.now();
            bridge.deskLog(`desk timing transcribe=${Date.now() - started} via=sidecar device=${(await bridge.sttStatus()).device}`);
            if (!keepWhisperSegment({ text: result.text })) {
              bridge.deskLog(`debug drop hallucination ${JSON.stringify(result.text)}`);
              return "";
            }
            return result.text;
          }
          bridge.deskLog(`desk timing sidecar-failed ms=${Date.now() - started} ${result.error ?? ""}`);
        }
        const text = await whisper.transcribe(audio, 16000);
        marksRef.current.transcript = Date.now();
        bridge.deskLog(`desk timing transcribe=${Date.now() - started} via=in-app`);
        return text;
      },
    };
    transcribeRef.current = (pcm) => stt.transcribe(pcm, 16000);
    const llm = {
      streamReply(apiMessages: ApiMessage[], signal?: AbortSignal) {
        return (async function* botReply() {
          const queue: string[] = [];
          let done = false;
          let failed: unknown = null;
          const pending = bridge.streamChat(
            { messages: apiMessages, model: settingsRef.current.model, reasoningEffort: settingsRef.current.reasoningEffort },
            (token) => {
              if (!marksRef.current.firstToken) marksRef.current.firstToken = Date.now();
              queue.push(token);
            },
          );
          pending.then(
            () => {
              done = true;
            },
            (error: unknown) => {
              failed = error;
              done = true;
            },
          );
          while (!done || queue.length) {
            if (signal?.aborted) throw new CancelledError();
            if (queue.length) yield queue.shift() ?? "";
            else await new Promise((resolve) => setTimeout(resolve, 16));
          }
          if (failed) throw failed instanceof Error ? failed : new Error("Grok did not answer.");
        })();
      },
    };
    const playHeard = async (
      bytes: Uint8Array,
      level: (value: number) => void,
      signal: AbortSignal | undefined,
    ) => {
      const sink = playbackSink(settingsRef.current.speakerDeviceId);
      replyStartedRef.current = true;
      marksRef.current.playbackStart = Date.now();
      bridge.deskLog(`playback start bytes=${bytes.byteLength} hash=${audioHash(bytes)} sink=${sink || "system-default"}`);
      try {
      await playPcmBytes(
        bytes,
        level,
        signal,
        sink,
        settingsRef.current.roboticEffect,
        (line) => bridge.deskLog(line),
        settingsRef.current.voiceVolume,
      );
      } finally {
        marksRef.current.playbackEnd = Date.now();
        bridge.deskLog(formatTurnTiming(marksRef.current));
        replyStartedRef.current = false;
      }
    };
    const playOrFallback = async (
      spoken: { audioBase64?: string; provider?: string; error?: string },
      offline: () => Promise<{ audioBase64?: string; provider?: string; error?: string }>,
      level: (value: number) => void,
      signal: AbortSignal | undefined,
      text: string,
      browserPitch: number,
      browserRate: number,
    ) => {
      if (spoken.error) throw new Error(spoken.error);
      const tryPlay = async (audioBase64: string | undefined) => {
        if (!audioBase64) return false;
        await playHeard(base64ToBytes(audioBase64), level, signal);
        return true;
      };
      try {
        if (await tryPlay(spoken.audioBase64)) return;
      } catch (error) {
        bridge.deskLog(`playback failed ${error instanceof Error ? error.message : "unknown"}`);
        if (spoken.provider !== "offline") {
          try {
            const fallback = await offline();
            if (fallback.audioBase64 && (await tryPlay(fallback.audioBase64))) return;
          } catch (again) {
            bridge.deskLog(`offline playback failed ${again instanceof Error ? again.message : "unknown"}`);
          }
        }
      }
      await speakBrowser(text, browserPitch, browserRate, level, signal);
    };
    const tts: TextToSpeech = {
      provider: "offline",
      async speak(text, opts) {
        const current = characterRef.current;
        const botVoice = activeBotRef.current.voice;
        const popp = activeBotRef.current.id === POPP_BOT_ID || !onCallRef.current;
        const preference = popp ? poppTtsPreference(hasKeyRef.current) : settingsRef.current.ttsProvider === "auto" ? current.voice.provider : settingsRef.current.ttsProvider;
        const abort = () => bridge.cancelSpeak();
        opts?.signal?.addEventListener("abort", abort);
        const result = await bridge.speak({
          text,
          voice: {
            ...current.voice,
            provider: preference,
            xaiVoiceId: popp ? POPP_XAI_VOICE : botVoice.xaiVoiceId,
            xaiSpeed: popp ? POPP_XAI_SPEED : botVoice.xaiSpeed,
            useSpeechTags: popp ? false : botVoice.useSpeechTags,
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
        const level = (value: number) => {
          levelRef.current = value;
          opts?.onAmplitude?.(value);
        };
        const voice = {
          ...current.voice,
          provider: preference,
          xaiVoiceId: popp ? POPP_XAI_VOICE : botVoice.xaiVoiceId,
          xaiSpeed: popp ? POPP_XAI_SPEED : botVoice.xaiSpeed,
          useSpeechTags: popp ? false : botVoice.useSpeechTags,
          offlinePitch: popp ? POPP_PITCH : botVoice.offlinePitch,
          offlineRate: popp ? POPP_RATE : botVoice.offlineRate,
          offlineVoiceHints: popp ? poppVoiceHints(settingsRef.current.poppVoice) : botVoice.offlineVoiceHints,
        };
        if (!marksRef.current.firstByte) marksRef.current.firstByte = Date.now();
        await playOrFallback(
          result,
          () => bridge.speak({ text, voice, preference: "offline", voiceMode: popp ? "popp" : "legacy", pinnedVoice: popp ? settingsRef.current.poppVoice : "" }),
          level,
          opts?.signal,
          text,
          popp ? POPP_PITCH : botVoice.offlinePitch,
          popp ? POPP_RATE : botVoice.offlineRate,
        );
      },
      begin(text, opts) {
        if (!marksRef.current.ttsRequest) marksRef.current.ttsRequest = Date.now();
        const current = characterRef.current;
        const botVoice = activeBotRef.current.voice;
        const popp = activeBotRef.current.id === POPP_BOT_ID || !onCallRef.current;
        const preference = popp ? poppTtsPreference(hasKeyRef.current) : settingsRef.current.ttsProvider === "auto" ? current.voice.provider : settingsRef.current.ttsProvider;
        const voice = {
          ...current.voice,
          provider: preference,
          xaiVoiceId: popp ? POPP_XAI_VOICE : botVoice.xaiVoiceId,
          xaiSpeed: popp ? POPP_XAI_SPEED : botVoice.xaiSpeed,
          useSpeechTags: popp ? false : botVoice.useSpeechTags,
          offlinePitch: popp ? POPP_PITCH : botVoice.offlinePitch,
          offlineRate: popp ? POPP_RATE : botVoice.offlineRate,
          offlineVoiceHints: popp ? poppVoiceHints(settingsRef.current.poppVoice) : botVoice.offlineVoiceHints,
        };
        const pending = bridge.speak({
          text,
          voice,
          preference,
          voiceMode: popp ? "popp" : "legacy",
          pinnedVoice: popp ? settingsRef.current.poppVoice : "",
        });
        return pending.then((result) => {
          if (!marksRef.current.firstByte) marksRef.current.firstByte = Date.now();
          return async () => {
            if (opts?.signal?.aborted) throw new CancelledError();
            const level = (value: number) => {
              levelRef.current = value;
              opts?.onAmplitude?.(value);
            };
            await playOrFallback(
              result,
              () => bridge.speak({ text, voice, preference: "offline", voiceMode: popp ? "popp" : "legacy", pinnedVoice: popp ? settingsRef.current.poppVoice : "" }),
              level,
              opts?.signal,
              text,
              popp ? POPP_PITCH : botVoice.offlinePitch,
              popp ? POPP_RATE : botVoice.offlineRate,
            );
          };
        });
      },
    };
    const poppBot = () => BOTS.find((item) => item.id === POPP_BOT_ID) ?? BOTS[0]!;
    const flashWake = () => {
      setWakeFlash(true);
      window.setTimeout(() => setWakeFlash(false), 700);
    };
    const speakPopp = async (text: string) => {
      speakLineRef.current = speakPopp;
      guardUntilRef.current = Date.now() + 8000;
      lineSpeakingRef.current = true;
      setLineSpeaking(true);
      try {
        const spoken = await bridge.speak({
          text,
          voice: {
            ...characterRef.current.voice,
            xaiVoiceId: POPP_XAI_VOICE,
            xaiSpeed: POPP_XAI_SPEED,
            useSpeechTags: false,
            offlinePitch: POPP_PITCH,
            offlineRate: POPP_RATE,
            offlineVoiceHints: poppVoiceHints(settingsRef.current.poppVoice),
          },
          preference: poppTtsPreference(hasKeyRef.current),
          voiceMode: "popp",
          pinnedVoice: settingsRef.current.poppVoice,
        });
        const level = (value: number) => {
          levelRef.current = value;
        };
        await playOrFallback(
          spoken,
          () =>
            bridge.speak({
              text,
              voice: {
                ...characterRef.current.voice,
                xaiVoiceId: POPP_XAI_VOICE,
                xaiSpeed: POPP_XAI_SPEED,
                useSpeechTags: false,
                offlinePitch: POPP_PITCH,
                offlineRate: POPP_RATE,
                offlineVoiceHints: poppVoiceHints(settingsRef.current.poppVoice),
              },
              preference: "offline",
              voiceMode: "popp",
              pinnedVoice: settingsRef.current.poppVoice,
            }),
          level,
          undefined,
          text,
          POPP_PITCH,
          POPP_RATE,
        );
      } finally {
        levelRef.current = 0;
        lineSpeakingRef.current = false;
        setLineSpeaking(false);
        lastPoppAt.current = Date.now();
        guardUntilRef.current = Date.now() + 1200;
      }
    };
    const openCall = async (bot: DeskBot) => {
      if (armedMuteRef.current) {
        armedMuteRef.current = false;
        void bridge.muteGrok(false);
      }
      activeBotRef.current = bot;
      setActiveBot(bot);
      onCallRef.current = true;
      setOnCall(true);
      lastVoiceRef.current = Date.now();
      setHangupIn(null);
      const opened = await bridge.summonBot(bot.chatUrl, bot.name);
      guardUntilRef.current = Date.now() + 2500;
      bridge.deskLog(`desk transfer chosen=${bot.id} name="${bot.name}" uia=${opened.started ? "call-ok" : "call-miss"} ${opened.message ?? ""}`);
      setHint(opened.started ? `On call with ${bot.name}.` : opened.message || "Tap Call in Grok Bot.");
    };
    const runHandoff = async (action: "transfer" | "return", bot: DeskBot) => {
      const steps = handoffSteps(action, { onCall: onCallRef.current, targetName: bot.name, targetId: bot.id });
      for (const step of steps) {
        if (step.type === "speak-on-call" || step.type === "speak-local") await speakPopp(step.text);
        else if (step.type === "hangup") {
          onCallRef.current = false;
          setOnCall(false);
          setHangupIn(null);
          const ended = await bridge.hangupCall();
          const home = poppBot();
          activeBotRef.current = home;
          setActiveBot(home);
          if (!ended.ok) setHint("Tap Hang up in Grok Bot.");
        } else if (step.type === "start-call") await openCall(bot);
      }
      if (action === "return") {
        const next = queueRef.current.shift();
        if (next && !onCallRef.current) void offerDictate(next);
      }
    };
    const switchTo = async (bot: DeskBot, _transcript: string) => {
      flashWake();
      if (bot.id === POPP_BOT_ID) {
        if (onCallRef.current) await runHandoff("return", poppBot());
        return;
      }
      await runHandoff("transfer", bot);
    };
    const markAwake = () => {
      asleepRef.current = false;
      setAsleep(false);
      lastPoppAt.current = Date.now();
      bridge.deskLog(`desk listen wake at=${Date.now()} window=${settingsRef.current.listenSeconds}`);
      try {
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.value = 0.05;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.05);
        osc.onended = () => void ctx.close();
      } catch {
        // The visual wake still shows if the tick cannot play.
      }
    };
    const finishCall = async (reason: "command" | "silence") => {
      if (!onCallRef.current && reason === "silence") return;
      if (!onCallRef.current) return;
      await runHandoff("return", poppBot());
      markAwake();
    };
    const applyListen = async (command: ListenCommand) => {
      if (command.type === "keep") {
        keepListeningRef.current = true;
        setKeepListening(true);
        markAwake();
      } else if (command.type === "sleep") {
        keepListeningRef.current = false;
        setKeepListening(false);
        asleepRef.current = true;
        setAsleep(true);
        orchRef.current?.cancel();
        bridge.cancelSpeak();
        bridge.deskLog(`desk listen sleep reason=command at=${Date.now()}`);
      }
      await speakPopp(listenConfirm(command));
    };
    actionsRef.current = {
      switchTo: (bot) => void switchTo(bot, bot.wakePhrase),
      hangUp: () => void finishCall("command"),
    };
    partialRef.current = (pcm) => {
      if (!onCallRef.current || whisper.busy) return;
      if (Date.now() < guardUntilRef.current) return;
      const lists = defaultPhraseLists();
      void transcribeRef.current(pcm)
        .then(async (text) => {
          const plan = fastPathFor(
            text,
            settingsRef.current.wakeSensitivity,
            {
              transfer: phraseLines(settingsRef.current.transferPhrases, lists.transfer),
              hangup: phraseLines(settingsRef.current.hangupPhrases, lists.hangup),
            },
            { onCall: onCallRef.current },
          );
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
            if (plan.botId === POPP_BOT_ID) {
              if (onCallRef.current) await finishCall("command");
              return;
            }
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
      {
        ...character,
        personaPrompt: composePersona(character.personaPrompt, {
          enabled: settings.personalityEnabled,
          intensity: settings.personalityIntensity,
          phrases: phraseBookRef.current.phrases.map((phrase) => phrase.text),
        }),
      },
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
            xaiVoiceId: POPP_XAI_VOICE,
            xaiSpeed: POPP_XAI_SPEED,
            useSpeechTags: false,
            offlinePitch: POPP_PITCH,
            offlineRate: POPP_RATE,
            offlineVoiceHints: poppVoiceHints(settingsRef.current.poppVoice),
          },
          preference: poppTtsPreference(hasKeyRef.current),
          voiceMode: "popp",
          pinnedVoice: settingsRef.current.poppVoice,
        });
        const line = `Sending to ${item.botName}. ${item.text}`;
        await playOrFallback(
          spoken,
          () =>
            bridge.speak({
              text: line,
              voice: {
                ...characterRef.current.voice,
                xaiVoiceId: POPP_XAI_VOICE,
                xaiSpeed: POPP_XAI_SPEED,
                useSpeechTags: false,
                offlinePitch: POPP_PITCH,
                offlineRate: POPP_RATE,
                offlineVoiceHints: poppVoiceHints(settingsRef.current.poppVoice),
              },
              preference: "offline",
              voiceMode: "popp",
              pinnedVoice: settingsRef.current.poppVoice,
            }),
          () => undefined,
          undefined,
          line,
          POPP_PITCH,
          POPP_RATE,
        );
      }
      const result = await bridge.deliverMessage(item.chatUrl, item.text);
      setHint(result.sent ? `Sent to ${item.botName}.` : result.message);
      const next = queueRef.current.shift();
      if (next) offerDictate(next);
    };
    orch.setSpotter((transcript) => {
      const addressed = poppAddress(transcript, wakeTuneRef.current);
      wakeStatsRef.current.heard += 1;
      if (addressed.matched) wakeStatsRef.current.hit += 1;
      else if (!asleepRef.current) wakeStatsRef.current.miss += 1;
      if (wakeStatsRef.current.heard % 5 === 0) bridge.deskLog(wakeStatsLine(wakeStatsRef.current));
      bridge.deskLog(
        `debug wake segment ${JSON.stringify(transcript)} asleep=${asleepRef.current} onCall=${onCallRef.current} score=${addressed.score.toFixed(2)}`,
      );
      if (isSilenceHallucination(transcript)) {
        bridge.deskLog(`debug drop hallucination ${JSON.stringify(transcript)}`);
        return "nomatch";
      }
      if (!asleepRef.current) lastPoppAt.current = Date.now();
      if (!addressed.matched && addressed.score >= NEAR_SCORE) nearMissAt.current = Date.now();
      if (
        asleepRef.current &&
        !addressed.matched &&
        addressesAsleep(transcript) &&
        nearMissAt.current > 0 &&
        Date.now() - nearMissAt.current < NEAR_MISS_MS
      ) {
        bridge.deskLog(`near-miss ${JSON.stringify(transcript)} score=${addressed.score.toFixed(2)}`);
      }
      if (!onCallRef.current && wantsGrokForward(transcript)) {
        void bridge.openGrokBot();
        bridge.deskLog("desk focus grok asked");
        return "nomatch";
      }
      if (onCallRef.current && wantsGrokForward(transcript)) {
        void bridge.openGrokBot();
        bridge.deskLog("desk focus grok asked");
        return "speech";
      }
      if (inCallGuard(Math.max(0, guardUntilRef.current - 2500), Date.now())) {
        return onCallRef.current ? "speech" : "nomatch";
      }
      if (onCallRef.current && (lineSpeakingRef.current || replyStartedRef.current)) {
        bridge.deskLog("desk echo guard drop");
        return "speech";
      }
      if (onCallRef.current) {
        const lists = defaultPhraseLists();
        const plan = planCallChange(activeBotRef.current.id, transcript, settingsRef.current.wakeSensitivity, {
          transfer: phraseLines(settingsRef.current.transferPhrases, lists.transfer),
          hangup: phraseLines(settingsRef.current.hangupPhrases, lists.hangup),
        });
        if (plan.kind === "return-to-popp") return "end";
        if (plan.kind === "switch") return "wake";
      }
      if (onCallRef.current) {
        if (isStandaloneHangup(transcript, phraseLines(settingsRef.current.hangupPhrases, defaultPhraseLists().hangup))) return "end";
        return "speech";
      }
      const phrase = parsePhraseCommand(transcript);
      if (phrase) {
        pendingPhraseRef.current = phrase;
        return "phrase";
      }
      const command = parseListenCommand(transcript);
      if (command) {
        pendingListenRef.current = command;
        return "listen";
      }
      const lists = defaultPhraseLists();
      const decision = decideTransfer(transcript, {
        phrases: phraseLines(settingsRef.current.transferPhrases, lists.transfer),
        labels: rosterRef.current,
        pending: pendingConfirmRef.current,
      });
      bridge.deskLog(decision.log);
      if (decision.kind === "yes" || decision.kind === "transfer") {
        pendingConfirmRef.current = null;
        routedBotRef.current = botById(decision.botId) ?? null;
        markAwake();
        return routedBotRef.current ? "wake" : "nomatch";
      }
      if (decision.kind === "confirm") {
        pendingConfirmRef.current = { id: decision.botId, name: decision.name };
        void speakPopp(`Did you mean ${decision.name}?`);
        return "nomatch";
      }
      if (decision.kind === "no") {
        pendingConfirmRef.current = null;
        return "nomatch";
      }
      if (decision.kind === "miss") {
        pendingConfirmRef.current = null;
        void speakPopp("Which bot should I transfer you to?");
        return "nomatch";
      }
      if (onCallRef.current) return "speech";
      if (!onCallRef.current && addressed.matched) {
        markAwake();
        if (!addressed.remainder) return "nomatch";
        pendingTalkRef.current = addressed.remainder;
        return "talk";
      }
      if (asleepRef.current) return "nomatch";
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
      if (heard.type === "return-to-popp") return "nomatch";
      if (heard.type === "back") return shouldAskPopp(transcript) ? "talk" : "nomatch";
      if (heard.type === "end") return "end";
      if (heard.type === "wake") return "wake";
      if (!onCallRef.current && shouldAskPopp(transcript)) return "talk";
      return onCallRef.current ? "speech" : "nomatch";
    });
    const applyPhrase = async (command: PhraseCommand) => {
      const now = Date.now();
      let book = phraseBookRef.current;
      let removed: string | null = null;
      if (command.type === "train") {
        trainingRef.current = { index: 0, takes: [] };
        await speakPopp(`${phraseConfirm(command, book, null)} ${TRAINING_PHRASES[0]}`);
        return;
      }
      if (command.type === "add") book = addPhrase(book, command.phrase, now);
      if (command.type === "remove") {
        const result = removePhrase(book, command.phrase);
        book = result.book;
        removed = result.removed;
      }
      if (command.type === "remove-latest") {
        const result = removeLatestPhrase(book);
        book = result.book;
        removed = result.removed;
      }
      phraseBookRef.current = book;
      await bridge.savePersonality?.(book);
      orch.setCharacter({
        ...characterRef.current,
        personaPrompt: composePersona(characterRef.current.personaPrompt, {
          enabled: settingsRef.current.personalityEnabled,
          intensity: settingsRef.current.personalityIntensity,
          phrases: book.phrases.map((phrase) => phrase.text),
        }),
      });
      await speakPopp(phraseConfirm(command, book, removed));
    };
    const stop = orch.on((event) => {
      if (event.type === "wake") {
        const routed = routedBotRef.current;
        routedBotRef.current = null;
        if (routed) {
          void switchTo(routed, event.transcript);
        } else {
          const heard = heardNow(event.transcript);
          if (heard.type === "wake") void switchTo(heard.bot, event.transcript);
        }
      } else if (event.type === "dictate") {
        const pending = pendingDictateRef.current;
        pendingDictateRef.current = null;
        if (pending) {
          offerDictate({ botId: pending.bot.id, botName: pending.bot.name, chatUrl: pending.bot.chatUrl, text: pending.body });
        }
      } else if (event.type === "phrase") {
        const phrase = pendingPhraseRef.current;
        pendingPhraseRef.current = null;
        if (phrase && !onCallRef.current) void applyPhrase(phrase);
      } else if (event.type === "listen") {
        const command = pendingListenRef.current;
        pendingListenRef.current = null;
        if (command && !onCallRef.current) void applyListen(command);
      } else if (event.type === "talk") {
        lastPoppAt.current = Date.now();
        bridge.deskLog(`desk listen reset at=${Date.now()}`);
        const question = pendingTalkRef.current || event.transcript;
        pendingTalkRef.current = "";
        if (!onCallRef.current) {
          voiceChannelRef.current = true;
          const decision = lastSpeakerRef.current;
          lastSpeakerRef.current = "open";
          if (decision === "stranger") {
            void speakPopp("Who's this?");
            return;
          }
          if (decision === "jamie") void speakPopp("Sure, Jamie.");
          void orch.submitText(question, { channel: "voice" }).then((turn) => {
            bridge.deskLog(`voice transcript ${JSON.stringify(question)}`);
            if (turn.assistantText) bridge.deskLog(`voice reply ${JSON.stringify(turn.spokenText || turn.assistantText)}`);
            const used = notePhraseUse(phraseBookRef.current, turn.assistantText, Date.now());
            if (used !== phraseBookRef.current) {
              phraseBookRef.current = used;
              void bridge.savePersonality?.(used);
            }
          });
        }
      } else if (event.type === "end") {
        if (onCallRef.current) void finishCall("command");
      } else if (event.type === "speech") {
        lastVoiceRef.current = Date.now();
      } else if (event.type === "phase") {
        acceptRef.current =
          !mutedRef.current && (event.phase === "idle" || event.phase === "listening");
        const now = Date.now();
        bridge.deskLog(`phase ${event.phase}`);
        bridge.deskLog(`desk timing phase=${event.phase} ms=${now - phaseAtRef.current}`);
        phaseAtRef.current = now;
        setPhase(event.phase);
      } else if (event.type === "session") {
        setMessages(panelMessages(event.messages, settingsRef.current.showVoiceTranscript));
      } else if (event.type === "draft") {
        if (voiceChannelRef.current && !settingsRef.current.showVoiceTranscript) setDraft("");
        else setDraft(event.text);
      }
      else if (event.type === "error") setError(event.message);
      else if (event.type === "amplitude") levelRef.current = event.level;
      else if (event.type === "quip" && event.quip !== "none") {
        setQuip(event.quip);
        setLaughing(event.quip === "laugh");
        window.setTimeout(() => {
          setQuip("none");
          setLaughing(false);
        }, LAUGH_MS);
      }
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
    const applyRoute = (status: { sidecarReady: boolean; device: string; sidecarInstalled?: boolean }) => {
      const use = status.sidecarReady && settingsRef.current.sttBackend !== "browser";
      if (use === sidecarRef.current) return;
      sidecarRef.current = use;
      bridge.deskLog(`desk stt route=${use ? "sidecar" : "in-app"} device=${status.device} installed=${status.sidecarInstalled === true}`);
      setSttNote(
        chooseSttBackend({
          preference: settingsRef.current.sttBackend,
          sidecarReady: status.sidecarReady,
        }).reason,
      );
    };
    void bridge.sttStatus().then(applyRoute);
    const routeTimer = window.setInterval(() => {
      void bridge.sttStatus().then(applyRoute);
    }, 2000);
    void bridge.getPersonality().then((book) => {
      phraseBookRef.current = book;
      orch.setCharacter({
        ...characterRef.current,
        personaPrompt: composePersona(character.personaPrompt, {
          enabled: settingsRef.current.personalityEnabled,
          intensity: settingsRef.current.personalityIntensity,
          phrases: book.phrases.map((phrase) => phrase.text),
        }),
      });
    });
    void bridge.voiceStatus().then((status) => {
      if (!status.wakeTrained) return;
      wakeTuneRef.current = { threshold: status.wakeThreshold, variants: status.variants };
      bridge.deskLog(`desk wake tune variants=${status.variants.length} threshold=${status.wakeThreshold}`);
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
      window.clearInterval(routeTimer);
      orch.cancel();
      orchRef.current = null;
    };
    // The desk session lives for the life of this character.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character.id]);

  useEffect(() => {
    const phrases = phraseBookRef.current.phrases.map((phrase) => phrase.text);
    orchRef.current?.setCharacter(
      {
        ...character,
        personaPrompt: composePersona(character.personaPrompt, {
          enabled: settings.personalityEnabled,
          intensity: settings.personalityIntensity,
          phrases,
        }),
      },
      settings.wakeThreshold ?? character.wakeThreshold,
    );
    orchRef.current?.setThreshold(settings.wakeThreshold ?? character.wakeThreshold);
    orchRef.current?.setSensitivity(settings.wakeSensitivity);
  }, [character, settings.wakeThreshold, settings.wakeSensitivity, settings.personalityEnabled, settings.personalityIntensity]);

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
    const micDevice = settings.micDeviceId && settings.micDeviceId !== "default" && settings.micDeviceId !== "communications"
      ? settings.micDeviceId
      : "";
    bridge.deskLog(`mic capture start device=${micDevice || "system-default"}`);
    mic.setGate(settings.micGate ?? 0.08);
    void mic
      .start(micDevice, {
        onLevel: (level) => {
          setInputLevel(level);
          if (orchRef.current?.phase === "speaking" || lineSpeakingRef.current) return;
          if (onCallRef.current && level > 0.12) lastVoiceRef.current = Date.now();
        },
        onStart: () => {
          if (!asleepRef.current) lastPoppAt.current = Date.now();
          if (orchRef.current?.phase === "listening") window.clearTimeout(listenTimerRef.current);
        },
        onPartial: (pcm) => partialRef.current(pcm),
        onSegment: (pcm) => {
          const orch = orchRef.current;
          if (!orch || !acceptRef.current) return;
          if (segmentIsQuiet(pcm)) {
            bridge.deskLog(`debug drop quiet rms=${segmentRms(pcm).toFixed(3)}`);
            return;
          }
          const action = bargeBeforeAudio({
            replyStarted: replyStartedRef.current,
            userSpeaking: orch.phase === "thinking" || orch.phase === "speaking",
          });
          if (action === "merge" || action === "barge") {
            orch.cancel();
            bridge.cancelSpeak();
            if (action === "barge") bridge.deskLog("desk barge-in");
          }
          marksRef.current = { speechEnd: Date.now() };
          window.clearTimeout(turnTimerRef.current);
          void transcribeRef.current(pcm).then(async (text) => {
            if (trainingRef.current) {
              const quality = audioQuality(pcm);
              if (quality !== "ok") {
                void speakLineRef.current(quality === "quiet" ? "That was too quiet. Read it again." : "That was too noisy. Read it again.");
                return;
              }
              const session = trainingRef.current;
              session.takes.push(text);
              session.index += 1;
              const next = TRAINING_PHRASES[session.index];
              if (next) {
                void speakLineRef.current(next);
                return;
              }
              const tune = tuneWakeFromTakes(session.takes);
              wakeTuneRef.current = { threshold: tune.threshold, variants: tune.variants };
              trainingRef.current = null;
              void bridge.saveWake?.({ wakeThreshold: tune.threshold ?? 0.82, variants: tune.variants ?? [] });
              void speakLineRef.current("Wake tuning is saved. Speaker check needs the SpeechBrain install, so that part stays off.");
              return;
            }
            const verdict = await bridge.verifyVoice(bytesToBase64(pcm)).catch(() => ({ decision: "open" as const, enrolled: false }));
            lastSpeakerRef.current = verdict.decision;
            if (verdict.decision === "stranger") {
              turnPiecesRef.current = [];
              void speakLineRef.current("Who's this?");
              return;
            }
            const piece: TurnPiece = { at: Date.now(), text };
            turnPiecesRef.current = [...turnPiecesRef.current, piece];
            const joined = mergeTranscripts(turnPiecesRef.current.map((item) => item.text));
            const wait = endsMidClause(joined) ? 300 : 0;
            turnTimerRef.current = window.setTimeout(() => {
              const merged = turnPiecesRef.current.length;
              const line = mergeTranscripts(turnPiecesRef.current.map((item) => item.text));
              turnPiecesRef.current = [];
              bridge.deskLog(`turn end gap=${settingsRef.current.turnGapMs + wait} merged=${merged}`);
              if (!line) return;
              void orch.ingestTranscript(line);
            }, wait);
          }).catch((segmentError: unknown) => {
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
          setMicReady(false);
          bridge.deskLog(`mic capture failed ${micError instanceof Error ? micError.message : "unknown"}`);
        }
      });
    return () => {
      stopped = true;
      bridge.deskLog("mic capture stop");
      void mic.stop();
    };
  }, [muted, settings.micDeviceId]);

  useEffect(() => {
    if (!onCall || !bridge.isDesktop) return;
    let watch: CallWatch = { sawLive: false, idleStreak: 0, startedAt: Date.now() };
    let stopped = false;
    const tick = async () => {
      if (stopped || !onCallRef.current) return;
      const probe = await bridge.callWatch();
      if (stopped || !onCallRef.current) return;
      const step = stepCallWatch(watch, probe.state, Date.now());
      watch = step.state;
      if (!step.ended) return;
      onCallRef.current = false;
      setOnCall(false);
      setHangupIn(null);
      const home = BOTS.find((item) => item.id === POPP_BOT_ID) ?? BOTS[0]!;
      activeBotRef.current = home;
      setActiveBot(home);
      asleepRef.current = false;
      setAsleep(false);
      bridge.deskLog(`call ended ${step.reason}`);
      setHint("Back with Popp Bot.");
      void bridge.restoreWindow();
      bridge.deskLog("desk focus self after call");
    };
    const timer = window.setInterval(() => void tick(), 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [onCall, bridge]);

  useEffect(() => {
    if (!onCall) {
      setHangupIn(null);
      return;
    }
    const timer = window.setInterval(() => {
      const timeout = settingsRef.current.silenceSeconds;
      const speaking = botSpeechDetectable();
      if (shouldHangUp(lastVoiceRef.current, Date.now(), timeout, speaking)) {
        actionsRef.current.hangUp();
        return;
      }
      setHangupIn(hangupCountdown(lastVoiceRef.current, Date.now(), timeout, speaking));
    }, 250);
    return () => window.clearInterval(timer);
  }, [onCall, bridge]);

  useEffect(() => {
    if (onCall || asleep) return;
    const timer = window.setInterval(() => {
      const phaseNow = orchRef.current?.phase;
      const speaking = lineSpeakingRef.current || phaseNow === "speaking" || phaseNow === "thinking" || phaseNow === "transcribing";
      if (shouldSleepListen(lastPoppAt.current, Date.now(), settingsRef.current.listenSeconds, speaking, keepListeningRef.current)) {
        asleepRef.current = true;
        setAsleep(true);
        keepListeningRef.current = false;
        setKeepListening(false);
        bridge.deskLog(`desk listen sleep reason=timeout at=${Date.now()} window=${settingsRef.current.listenSeconds}`);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [onCall, asleep]);

  useEffect(() => {
    const idle = phase === "idle" || phase === "listening" || phase === "muted";
    void bridge.reportActivity({ callActive: onCall, idle });
  }, [phase, onCall, bridge]);

  useEffect(() => {
    const last = [...messages].reverse().find((message) => message.role === "assistant");
    const key = last && replyIsJoke(last.content) ? last.content : "";
    if (!key || key === laughPlayed.current) return;
    if (onCall) {
      laughPlayed.current = key;
      return;
    }
    if (lineSpeaking || phase === "speaking" || phase === "listening" || phase === "transcribing" || phase === "thinking") return;
    laughPlayed.current = key;
    setLaughing(true);
    setQuip("laugh");
    const timer = window.setTimeout(() => {
      setLaughing(false);
      setQuip("none");
    }, LAUGH_MS);
    return () => window.clearTimeout(timer);
  }, [messages, onCall, lineSpeaking, phase]);

  useEffect(() => {
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    const last = [...messages].reverse().find((message) => message.role === "assistant");
    if (!last) return;
    const next = quipFromExchange(lastUser?.content ?? "", last.content);
    const key = `${last.content}:${next}`;
    if (next === "none" || next === "laugh" || key === quipPlayed.current) return;
    if (onCall || lineSpeaking || phase === "speaking" || phase === "listening" || phase === "transcribing" || phase === "thinking") return;
    quipPlayed.current = key;
    setQuip(next);
    const timer = window.setTimeout(() => setQuip("none"), CHEER_MS);
    return () => window.clearTimeout(timer);
  }, [messages, onCall, lineSpeaking, phase]);

  useEffect(() => {
    const last = [...messages].reverse().find((message) => message.role === "assistant");
    const key = last && !replyIsJoke(last.content) ? last.content : "";
    if (!key || key === cheerPlayed.current) return;
    if (onCall || lineSpeaking || phase === "speaking" || phase === "listening" || phase === "transcribing" || phase === "thinking") return;
    cheerPlayed.current = key;
    setSuccessCheer(true);
    const timer = window.setTimeout(() => setSuccessCheer(false), CHEER_MS);
    return () => window.clearTimeout(timer);
  }, [messages, onCall, lineSpeaking, phase]);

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
    callLabel: onCall ? "On call" : asleep ? "Idle" : "Listening",
    statusHint: onCall ? `With ${activeBot.name}` : 'Say "Hey Popp Bot"',
    switchToBot: (bot: DeskBot) => actionsRef.current.switchTo(bot),
    hangUp: () => actionsRef.current.hangUp(),
    lineSpeaking,
    laughing,
    quip,
    successCheer,
    inputLevel,
    wakeFlash,
    micReady,
    asleep,
    keepListening,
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
            xaiVoiceId: POPP_XAI_VOICE,
            xaiSpeed: POPP_XAI_SPEED,
            useSpeechTags: false,
            offlinePitch: POPP_PITCH,
            offlineRate: POPP_RATE,
            offlineVoiceHints: poppVoiceHints(pin),
          },
          preference: poppTtsPreference(hasKeyRef.current),
          voiceMode: "popp",
          pinnedVoice: pin,
        });
        if (spoken.audioBase64) {
          const bridge = getBridge();
          try {
            await playPcmBytes(
              base64ToBytes(spoken.audioBase64),
              (level) => {
                levelRef.current = level;
              },
              undefined,
              playbackSink(settingsRef.current.speakerDeviceId),
              robot,
              (line) => bridge.deskLog(line),
              settingsRef.current.voiceVolume,
            );
          } catch (error) {
            bridge.deskLog(`playback failed ${error instanceof Error ? error.message : "unknown"}`);
          }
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
      voiceChannelRef.current = false;
      void orchRef.current?.submitText(text, { channel: "typed" });
    },
    startTraining: () => {
      trainingRef.current = { index: 0, takes: [] };
      void speakLineRef.current(`Read this line. ${TRAINING_PHRASES[0]}`);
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
