import { useEffect, useRef, useState } from "react";
import { int16Bytes } from "../core/pcm";
import { callAudioActive, callAudioFromHost } from "../secretary/audio";
import { interpretCall } from "../secretary/buttons";
import { poppAddress } from "../bots/handoff";
import { classifyIntent, hangupDecisionMs, localIntent } from "../secretary/intent";
import { callerQuietDue, wakeStall } from "../secretary/call-signals";
import { listeningStaysActive, markTransferUi, partialDuringTransfer, splitTransferDrive } from "../secretary/race";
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
} {
  const bridge = getBridge();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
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
  const levelRef = useRef(0);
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

  const apply = (event: SecretaryEvent, now = Date.now()) => {
    const previous = stateRef.current.phase;
    const next = reduceSecretary(stateRef.current, event, now, { timeoutSec: settingsRef.current.silenceSeconds });
    if (next.phase === "calling" && previous !== "calling") connectedAtRef.current = now;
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
          const report = await bridge.secretaryDrive(batch);
          if (!report.ok) {
            bridge.deskLog(`secretary drive ${report.error ?? "failed"}`);
            setNote(report.error === "no_window" ? "Open Grok Bot, then say Popp Bot again." : "Grok Bot did not take the call click.");
            apply({ type: "failed" });
            return;
          }
          setNote(null);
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
    let fastFired = false;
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
      if (policy === "drop") return;
      bridge.deskLog(`partial-live ${phase}`);
      if (policy !== "classify" || fastFired) return;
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
      if (!stopped && !fastFired && text) {
        const intent = localIntent(text);
        if (intent.type !== "none") {
          fastFired = true;
          const race = markTransferUi(Date.now());
          bridge.deskLog(`transfer ui ${hangupDecisionMs(partialAt, race.uiAt)}ms before grok`);
          applyRef.current({ type: "intent", intent });
        }
      }
      if (next && !stopped && !fastFired) void onPartial(next);
    };
    const onSegment = async (pcm: Float32Array) => {
      noteSpeech();
      speakingRef.current = false;
      setMicLive(false);
      setHeard((count) => count + 1);
      micUntilRef.current = Date.now() + MIC_TAIL_MS;
      if (fastFired) return;
      let text = "";
      try {
        text = (await transcribe(pcm)).trim();
      } catch {
        return;
      }
      if (stopped || !text) return;
      const phase = stateRef.current.phase;
      if (phase === "idle" && poppAddress(text).matched) {
        applyRef.current({ type: "wake" });
        return;
      }
      if (phase !== "calling") return;
      const local = localIntent(text);
      if (local.type !== "none") {
        fastFired = true;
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
        if (!stopped && intent.type !== "none") applyRef.current({ type: "intent", intent });
      } catch {
        // A failed model call still had the local phrase path inside classifyIntent.
      }
    };
    const stopProbe = bridge.onTransferProbe((message) => {
      if (stopped) return;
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
      if (policy === "drop") return;
      if (policy !== "classify" || fastFired || !text) return;
      const intent = localIntent(text);
      if (intent.type === "none") return;
      fastFired = true;
      const race = markTransferUi(Date.now());
      bridge.deskLog(`transfer ui ${hangupDecisionMs(Date.now(), race.uiAt)}ms before grok`);
      applyRef.current({ type: "intent", intent });
    });
    void loop
      .start(settingsRef.current.micDeviceId, {
        onStart() {
          speakingRef.current = true;
          fastFired = false;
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
    let polling = false;
    const timer = setInterval(() => {
      if (polling || stopped) return;
      polling = true;
      void bridge
        .secretaryPoll()
        .then((poll) => {
          if (stopped) return;
          const audio = callAudioFromHost(poll);
          callAudioRef.current = callAudioActive(audio.peak);
          setCallTalking((prev) => (prev === callAudioRef.current ? prev : callAudioRef.current));
          const call = interpretCall({
            startName: poll.startName,
            hangupName: poll.hangupName,
            connecting: poll.connecting,
            signals: poll.signals,
          });
          setCallState((prev) => (prev === call ? prev : call));
          const phase = stateRef.current.phase;
          if (phase === "waking" || phase === "calling" || phase === "transferring") {
            const key = `${poll.windows ?? 0}|${call}|${(poll.signals ?? []).join(",")}`;
            const now = Date.now();
            if (key !== pollLogKey.current || now - pollLogAt.current > 2000) {
              pollLogKey.current = key;
              pollLogAt.current = now;
              const signals = (poll.signals ?? []).slice(0, 8).join("|");
              const names = (poll.candidates ?? []).slice(0, 8).join("|");
              bridge.deskLog(`poll windows=${poll.windows ?? 0} call=${call} signals=${signals} names=${names}`);
            }
          }
          applyRef.current({
            type: "observe",
            call,
            micSpeech: speakingRef.current || Date.now() < micUntilRef.current,
            callAudio: callAudioRef.current,
          });
          const after = stateRef.current;
          const stall = wakeStall({
            phase: after.phase,
            pose: after.pose,
            call,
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
          if (stall.stalled) {
            bridge.deskLog(`wake stalled 10s call=${call} retry=${stall.retry}`);
            stallSince.current = 0;
            if (stall.retry) stallRetried.current = true;
            applyRef.current({ type: "failed" });
            if (stall.retry) applyRef.current({ type: "wake" });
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
      void loop.stop();
    };
  }, [bridge]);

  return { state, levelRef, micReady, note, heard, callTalking, micLive, heardLine, callState, resting };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const size = 8192;
  for (let index = 0; index < bytes.length; index += size) {
    binary += String.fromCharCode(...bytes.subarray(index, index + size));
  }
  return btoa(binary);
}
