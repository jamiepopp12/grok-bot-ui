import { useEffect, useRef, useState } from "react";
import { int16Bytes } from "../core/pcm";
import { callAudioActive, callAudioFromHost } from "../secretary/audio";
import { interpretCall } from "../secretary/buttons";
import { poppAddress } from "../bots/handoff";
import { liveBotFromLabels } from "../secretary/avatar";
import { BOTS } from "../bots/map";
import { classifyIntent, hangupDecisionMs, intentLog, localIntent, unresolvedTransfer } from "../secretary/intent";
import { muteSessionLevel } from "../core/window-chrome";
import { nextMute, selfMuteCommand, type MutePress } from "../secretary/mute";
import { callerQuietDue, keepCallAfterMiss, shouldHoldCommand, stallRetry } from "../secretary/call-signals";
import { planTransferDrive } from "../secretary/drive";
import { listeningStaysActive, markTransferUi, partialDuringTransfer, partialShouldTranscribe, splitTransferDrive } from "../secretary/race";
import { createSecretary, reduceSecretary, type SecretaryEvent, type SecretaryState } from "../secretary/machine";
import type { Settings } from "../core/types";
import { MicLoop } from "./audio/mic";
import { getBridge } from "./bridge";
import { WhisperClient } from "./stt/whisperClient";

const INTENT_GUARD_MS = 3000;
const MIC_TAIL_MS = 800;

export function useSecretary(settings: Settings): {
  state: SecretaryState;
  levelRef: { current: number };
  micReady: boolean;
  note: string | null;
  heard: number;
  callTalking: boolean;
  micLive: boolean;
  heardLine: string;
  callState: "live" | "connecting" | "idle" | "unknown";
  resting: boolean;
  command: { id: number; text: string } | null;
  muted: boolean;
  pressMute: (press: MutePress) => void;
  callLevelRef: { current: number };
} {
  const bridge = getBridge();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const fastFiredRef = useRef(false);
  const lastIntentTextRef = useRef("");
  const stateRef = useRef<SecretaryState>(createSecretary());
  const [state, setState] = useState<SecretaryState>(stateRef.current);
  const [micReady, setMicReady] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const [heard, setHeard] = useState(0);
  const [callTalking, setCallTalking] = useState(false);
  const [micLive, setMicLive] = useState(false);
  const [heardLine, setHeardLine] = useState("");
  const [callState, setCallState] = useState<"live" | "connecting" | "idle" | "unknown">("unknown");
  const [resting, setResting] = useState(false);
  const [command, setCommand] = useState<{ id: number; text: string } | null>(null);
  const [muted, setMuted] = useState(false);
  const levelRef = useRef(0);
  const callLevelRef = useRef(0);
  const mutedRef = useRef(false);
  const muteReady = useRef(false);
  const callAudioRef = useRef(false);
  const speakingRef = useRef(false);
  const micUntilRef = useRef(0);
  const connectedAtRef = useRef(0);
  const chainRef = useRef(Promise.resolve());
  const stallSince = useRef(0);
  const stallRetried = useRef(false);
  const lastSpeech = useRef(Date.now());
  const quietFired = useRef(false);
  const pollLogAt = useRef(0);
  const pollLogKey = useRef("");
  const unknownSince = useRef(0);
  const callRef = useRef<"live" | "connecting" | "idle" | "unknown">("unknown");
  const heldLines = useRef<string[]>([]);
  const modalBusy = useRef(false);
  const modalTries = useRef(0);
  const probeSeen = useRef(false);
  const flushHeld = useRef<(lines: string[]) => void>(() => undefined);
  const missTimer = useRef<number | null>(null);
  const missText = useRef("");
  const clearMiss = () => {
    if (missTimer.current != null) window.clearTimeout(missTimer.current);
    missTimer.current = null;
    missText.current = "";
  };
  const armMiss = (text: string) => {
    if (!unresolvedTransfer(text)) {
      clearMiss();
      return;
    }
    missText.current = text;
    if (missTimer.current != null) window.clearTimeout(missTimer.current);
    missTimer.current = window.setTimeout(() => {
      missTimer.current = null;
      const missed = unresolvedTransfer(missText.current);
      if (!missed) return;
      setNote(missed);
      bridge.deskLog("transfer error not-on-roster");
    }, 1200);
  };

  const apply = (event: SecretaryEvent, now = Date.now()) => {
    const previous = stateRef.current.phase;
    const next = reduceSecretary(stateRef.current, event, now, { timeoutSec: settingsRef.current.silenceSeconds });
    if (next.phase !== previous) {
      const reason = event.type === "observe" ? `observe:${event.call}` : event.type === "intent" ? `intent:${event.intent.type}` : event.type;
      bridge.deskLog(`phase ${previous}->${next.phase} reason=${reason}`);
      bridge.scansVoicePhase(next.phase);
    }
    if (event.type === "intent" && (event.intent.type === "transfer" || event.intent.type === "hangup")) {
      const text = event.intent.type === "transfer" ? `transfer to ${event.intent.botName}` : "hang up";
      setCommand({ id: Date.now(), text: text.slice(0, 42) });
    }
    if (next.phase === "calling" && previous !== "calling") {
      connectedAtRef.current = now;
      const lines = heldLines.current.splice(0);
      if (lines.length) queueMicrotask(() => flushHeld.current(lines));
    }
    if (event.type === "wake") setResting(false);
    if (event.type === "intent" && event.intent.type === "hangup") setResting(true);
    if (next.phase === "calling") setResting(false);
    stateRef.current = { ...next, actions: [] };
    setState(next);
    if (!listeningStaysActive(next.phase)) return;
    if (!next.actions.length) return;
    const actions = next.actions;
    const batches = (() => {
      const split = splitTransferDrive(actions);
      return split.first.length ? [split.first, split.later.filter((action) => action.type !== "set-avatar")] : [actions];
    })();
    chainRef.current = chainRef.current.then(async () => {
      for (const batch of batches) {
        if (!batch.length) continue;
        try {
          const target = BOTS.find((item) => item.id === stateRef.current.botId);
          const deepLink = Boolean(target?.chatUrl);
          let opened: { ok: boolean; started: boolean } | null = null;
          if (batch.some((action) => action.type === "start-voice-chat") && deepLink && target) {
            const result = await bridge.summonBot(target.chatUrl, target.name);
            opened = { ok: result.ok, started: result.started };
            bridge.deskLog(`transfer chat ${opened.started ? "started" : result.message || "not-started"}`);
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
          const report = await bridge.secretaryDrive(planTransferDrive(batch, opened));
          if (!report.ok) {
            const error = report.error ?? "failed";
            bridge.deskLog(`transfer error ${error}`);
            if (keepCallAfterMiss(error, stateRef.current.phase)) return;
            setNote(error === "start-not-available" ? "Couldn't start call" : `Transfer to ${stateRef.current.botId || "that bot"} failed`);
            if (error === "start-not-available") bridge.deskLog("start failed start-not-available");
            fastFiredRef.current = false;
            apply({ type: "failed" });
            apply({ type: "probe-call" });
            return;
          }
          setNote(null);
          fastFiredRef.current = false;
          bridge.deskLog(`secretary ${batch.map((action) => action.type).join(" ")}`);
        } catch (error) {
          bridge.deskLog(`secretary drive ${error instanceof Error ? error.message : "failed"}`);
          apply({ type: "failed" });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    });
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const pressMute = (press: MutePress) => {
    const next = nextMute(mutedRef.current, press);
    mutedRef.current = next;
    setMuted(next);
    void bridge.muteGrok(next);
  };
  const pressMuteRef = useRef(pressMute);
  pressMuteRef.current = pressMute;

  useEffect(() => {
    mutedRef.current = muted;
    if (muted) {
      setMicLive(false);
      levelRef.current = 0;
    }
    if (!muteReady.current) {
      muteReady.current = true;
      return;
    }
    const level = muteSessionLevel(muted, settingsRef.current.callVolume ?? 1);
    void bridge.applyCallVolume(level);
    bridge.deskLog(`mute button ${muted ? "muted" : "open"} session=${level}`);
  }, [bridge, muted]);

  useEffect(() => {
    const whisper = new WhisperClient(() => undefined);
    let stopped = false;
    const loop = new MicLoop();
    const transcribe = async (pcm: Float32Array) => {
      if (settingsRef.current.sttBackend !== "browser") {
        const sidecar = await bridge.transcribeSidecar(bytesToBase64(int16Bytes(pcm)));
        if (sidecar.ok) return sidecar.text;
      }
      return whisper.transcribe(pcm, 16000);
    };
    let partialAt = 0;
    let partialBusy = false;
    let queuedPartial: Float32Array | null = null;
    const noteSpeech = () => {
      lastSpeech.current = Date.now();
      quietFired.current = false;
    };
    const onPartial = async (pcm: Float32Array) => {
      if (stopped) return;
      noteSpeech();
      const phase = stateRef.current.phase;
      const policy = partialDuringTransfer(phase);
      if (!partialShouldTranscribe(policy, fastFiredRef.current)) return;
      bridge.deskLog(`partial-live ${phase}`);
      if (partialBusy) {
        queuedPartial = pcm;
        return;
      }
      partialBusy = true;
      partialAt = Date.now();
      let text = "";
      try {
        text = (await transcribe(pcm)).trim();
      } catch {
        partialBusy = false;
        return;
      }
      partialBusy = false;
      const next = queuedPartial;
      queuedPartial = null;
      if (!stopped && text && (!fastFiredRef.current || text !== lastIntentTextRef.current)) {
        const mute = selfMuteCommand(text);
        if (mute) {
          pressMuteRef.current(mute);
          fastFiredRef.current = true;
          lastIntentTextRef.current = text;
        } else if (mutedRef.current) {
          bridge.deskLog("mute held");
        } else if (policy === "keep" || shouldHoldCommand(stateRef.current.phase)) {
          heldLines.current.push(text);
          bridge.deskLog(intentLog("partial", text, { type: "none" }, "matcher") + " held");
        } else {
          const intent = localIntent(text);
          bridge.deskLog(intentLog("partial", text, intent, "matcher"));
          if (intent.type === "none") armMiss(text);
          else clearMiss();
          if (intent.type !== "none") {
            fastFiredRef.current = true;
            lastIntentTextRef.current = text;
            const race = markTransferUi(Date.now());
            bridge.deskLog(`transfer ui ${hangupDecisionMs(partialAt, race.uiAt)}ms before grok`);
            applyRef.current({ type: "intent", intent });
          }
        }
      }
      if (next && !stopped && !fastFiredRef.current) void onPartial(next);
    };
    const onSegment = async (pcm: Float32Array) => {
      noteSpeech();
      speakingRef.current = false;
      setMicLive(false);
      setHeard((count) => count + 1);
      micUntilRef.current = Date.now() + MIC_TAIL_MS;
      if (fastFiredRef.current) return;
      let text = "";
      try {
        text = (await transcribe(pcm)).trim();
      } catch {
        return;
      }
      if (stopped || !text) return;
      const mute = selfMuteCommand(text);
      if (mute) {
        pressMuteRef.current(mute);
        return;
      }
      if (mutedRef.current) return;
      const phase = stateRef.current.phase;
      if (phase === "idle" && poppAddress(text).matched) {
        applyRef.current({ type: "wake" });
        return;
      }
      if (shouldHoldCommand(phase)) {
        heldLines.current.push(text);
        bridge.deskLog(intentLog("final", text, { type: "none" }, "matcher") + " held");
        return;
      }
      if (phase !== "calling") {
        bridge.deskLog(intentLog("final", text, { type: "none" }, "matcher"));
        return;
      }
      const local = localIntent(text);
      bridge.deskLog(intentLog("final", text, local, "matcher"));
      const missed = unresolvedTransfer(text);
      if (missed) {
        setNote(missed);
        bridge.deskLog("transfer error not-on-roster");
      }
      if (local.type !== "none") {
        fastFiredRef.current = true;
        bridge.deskLog(`transfer fast ${local.type} ${hangupDecisionMs(Date.now(), Date.now())}ms`);
        applyRef.current({ type: "intent", intent: local });
        return;
      }
      if (callAudioRef.current) return;
      if (Date.now() - connectedAtRef.current < INTENT_GUARD_MS) return;
      try {
        const intent = await classifyIntent(text, async (messages) => {
          let body = "";
          await bridge.streamChat(
            { messages, model: settingsRef.current.model, reasoningEffort: "low" },
            (token) => {
              body += token;
            },
          );
          return body;
        });
        bridge.deskLog(intentLog("final", text, intent, "model"));
        if (!stopped && intent.type !== "none") applyRef.current({ type: "intent", intent });
      } catch {
        bridge.deskLog(intentLog("final", text, { type: "none" }, "model"));
      }
    };
    const runIntent = async (text: string, kind: "partial" | "final") => {
      if (stopped || !text.trim() || (fastFiredRef.current && text === lastIntentTextRef.current)) return;
      const mute = selfMuteCommand(text);
      if (mute) {
        pressMuteRef.current(mute);
        return;
      }
      if (mutedRef.current) return;
      const local = localIntent(text);
      bridge.deskLog(intentLog(kind, text, local, "matcher"));
      const missed = kind === "final" ? unresolvedTransfer(text) : null;
      if (missed) {
        setNote(missed);
        bridge.deskLog("transfer error not-on-roster");
      }
      if (local.type !== "none") {
        fastFiredRef.current = true;
        lastIntentTextRef.current = text;
        const race = markTransferUi(Date.now());
        bridge.deskLog(`transfer ui ${hangupDecisionMs(Date.now(), race.uiAt)}ms before grok`);
        applyRef.current({ type: "intent", intent: local });
        return;
      }
      if (kind !== "final") return;
      try {
        const intent = await classifyIntent(text, async (messages) => {
          let body = "";
          await bridge.streamChat(
            { messages, model: settingsRef.current.model, reasoningEffort: "low" },
            (token) => {
              body += token;
            },
          );
          return body;
        });
        bridge.deskLog(intentLog("final", text, intent, "model"));
        if (!stopped && (!fastFiredRef.current || text !== lastIntentTextRef.current) && intent.type !== "none") {
          fastFiredRef.current = true;
          lastIntentTextRef.current = text;
          applyRef.current({ type: "intent", intent });
        }
      } catch {
        bridge.deskLog(intentLog("final", text, { type: "none" }, "model"));
      }
    };
    flushHeld.current = (lines) => {
      for (const line of lines) void runIntent(line, "final");
    };
    const stopProbe = bridge.onTransferProbe((message) => {
      if (stopped) return;
      probeSeen.current = true;
      if (message.kind === "arm") {
        applyRef.current({ type: "probe-call" });
        bridge.deskLog(`probe arm phase=${stateRef.current.phase}`);
        return;
      }
      if (message.kind !== "partial") return;
      const text = (message.text ?? "").trim();
      const phase = stateRef.current.phase;
      const policy = partialDuringTransfer(phase);
      setHeard((count) => count + 1);
      noteSpeech();
      if (text) setHeardLine(text);
      bridge.deskLog(`partial-live ${phase} ${text}`.slice(0, 180));
      const mute = selfMuteCommand(text);
      if (mute) {
        pressMuteRef.current(mute);
        return;
      }
      if (policy === "drop" || mutedRef.current) return;
      if (shouldHoldCommand(phase) && text) {
        heldLines.current.push(text);
        bridge.deskLog(intentLog("partial", text, { type: "none" }, "matcher") + " held");
        return;
      }
      if (!text || (fastFiredRef.current && text === lastIntentTextRef.current) || policy !== "classify") return;
      const intent = localIntent(text);
      if (intent.type === "none") {
        armMiss(text);
        return;
      }
      clearMiss();
      fastFiredRef.current = true;
      lastIntentTextRef.current = text;
      const race = markTransferUi(Date.now());
      bridge.deskLog(`transfer ui ${hangupDecisionMs(Date.now(), race.uiAt)}ms before grok`);
      applyRef.current({ type: "intent", intent });
    });
    loop.setGate(settingsRef.current.micGate ?? 0.08);
    void loop
      .start(settingsRef.current.micDeviceId, {
        onStart() {
          if (mutedRef.current) return;
          speakingRef.current = true;
          fastFiredRef.current = false;
          setMicLive(true);
          setHeard((count) => count + 1);
        },
        onPartial(pcm) {
          void onPartial(pcm);
        },
        onSegment(pcm) {
          void onSegment(pcm);
        },
        onLevel(value) {
          levelRef.current = value;
        },
      })
      .then(() => {
        if (!stopped) setMicReady(true);
      })
      .catch(() => {
        if (!stopped) setMicReady(false);
      });
    const noteCall = (next: "live" | "connecting" | "idle" | "unknown", reason: string) => {
      if (callRef.current === next) return;
      bridge.deskLog(`call ${callRef.current}->${next} reason=${reason}`);
      callRef.current = next;
      setCallState(next);
    };
    let polling = false;
    const timer = setInterval(() => {
      if (polling || stopped) return;
      polling = true;
      void bridge
        .secretaryPoll()
        .then((poll) => {
          if (stopped) return;
          const audio = callAudioFromHost(poll);
          const peak = mutedRef.current ? 0 : Math.max(0, Math.min(1, audio.peak));
          callLevelRef.current = peak;
          callAudioRef.current = !mutedRef.current && callAudioActive(peak);
          setCallTalking((prev) => (prev === callAudioRef.current ? prev : callAudioRef.current));
          const raw = interpretCall({
            startName: poll.startName,
            hangupName: poll.hangupName,
            connecting: poll.connecting,
            signals: poll.signals,
          });
          const phase = stateRef.current.phase;
          const startPresent = Boolean(poll.startName);
          if ((phase === "waking" || phase === "calling" || phase === "transferring") && raw === "unknown" && !startPresent) {
            if (!unknownSince.current) unknownSince.current = Date.now();
          } else {
            unknownSince.current = 0;
          }
          const call = raw;
          noteCall(call, "poll");
          const seen = (poll.candidates ?? []).map((name) => name.trim().toLowerCase());
          const modal = poll.endChat === true || (seen.includes("end and chat") && seen.includes("cancel"));
          if (!modal) {
            modalTries.current = 0;
            modalBusy.current = false;
          }
          if (modal && call !== "live" && !modalBusy.current && modalTries.current < 3) {
            modalBusy.current = true;
            modalTries.current += 1;
            bridge.deskLog("end and chat modal");
            void bridge.secretaryDrive([{ type: "start-voice-chat" }]).then((report) => {
              if (!report.ok) bridge.deskLog(`end and chat recovery failed ${report.error || "start-not-available"}`);
            }).finally(() => {
              modalBusy.current = false;
            });
          } else if (modal && call !== "live" && modalTries.current >= 3 && !modalBusy.current) {
            modalBusy.current = true;
            setNote("Couldn't start call");
            bridge.deskLog("start failed end-and-chat");
          }
          const liveBotId = liveBotFromLabels(poll.titles ?? [], [...(poll.candidates ?? []), ...(poll.signals ?? [])]);
          if (phase === "waking" || phase === "calling" || phase === "transferring" || (poll.windows ?? 0) === 0) {
            const key = `${poll.windows ?? 0}|${call}|${(poll.signals ?? []).join(",")}|${poll.note ?? ""}`;
            const now = Date.now();
            if (key !== pollLogKey.current || now - pollLogAt.current > 2000) {
              pollLogKey.current = key;
              pollLogAt.current = now;
              const signals = (poll.signals ?? []).slice(0, 8).join("|");
              const names = (poll.candidates ?? []).slice(0, 8).join("|");
              const titles = (poll.titles ?? []).slice(0, 4).join("|");
              const reason = (poll.windows ?? 0) === 0 ? ` reason=${poll.note || "unspecified"}` : "";
              bridge.deskLog(`poll windows=${poll.windows ?? 0} call=${call} signals=${signals} names=${names} titles=${titles} liveBot=${liveBotId ?? ""}${reason}`);
            }
          }
          applyRef.current({
            type: "observe",
            call,
            micSpeech: speakingRef.current || Date.now() < micUntilRef.current,
            callAudio: callAudioRef.current,
            liveBotId: liveBotId ?? undefined,
          });
          const after = stateRef.current;
          const retry = stallRetry({
            phase: after.phase,
            pose: after.pose,
            call,
            startPresent,
            since: stallSince.current,
            now: Date.now(),
            retried: stallRetried.current,
          });
          const stuck = after.phase === "waking" || after.pose === "connecting";
          if (call === "live" || !stuck) {
            stallSince.current = 0;
            if (call === "live") stallRetried.current = false;
          } else if (!stallSince.current) {
            stallSince.current = Date.now();
          }
          if (retry === "give-up") {
            bridge.deskLog(`wake stalled 10s call=${call} start-failed`);
            stallSince.current = 0;
            setNote("Couldn't start call");
            applyRef.current({ type: "failed" });
          } else if (retry === "press-start") {
            bridge.deskLog(`wake stalled 10s call=${call} retry=press-start`);
            stallSince.current = 0;
            stallRetried.current = true;
            applyRef.current({ type: "failed" });
            applyRef.current({ type: "wake" });
          }
          if (
            callerQuietDue(lastSpeech.current, Date.now(), settingsRef.current.callerQuietSec, stateRef.current.phase) &&
            !quietFired.current
          ) {
            quietFired.current = true;
            bridge.deskLog(`caller quiet ${settingsRef.current.callerQuietSec}s`);
            applyRef.current({ type: "intent", intent: { type: "hangup" } });
          }
        })
        .finally(() => {
          polling = false;
        });
    }, 700);
    return () => {
      stopped = true;
      stopProbe();
      clearInterval(timer);
      clearMiss();
      void loop.stop();
    };
  }, [bridge]);

  return { state, levelRef, micReady, note, heard, callTalking, micLive, heardLine, callState, resting, command, muted, pressMute, callLevelRef };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const size = 8192;
  for (let index = 0; index < bytes.length; index += size) {
    binary += String.fromCharCode(...bytes.subarray(index, index + size));
  }
  return btoa(binary);
}
