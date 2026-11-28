import { SENT_TO_BOT } from "../bots/supreme";
import { CancelledError, isAbortError, messageOf } from "./errors";
import { matchWake, type WakeSensitivity } from "./fuzzy";
import { Session } from "./session";
import { readQuip, quipFromExchange } from "../bots/quips";
import { completeSentences, earlySpeech, prepareSpokenText, stripMarkup, userWantsLongForm } from "./speech";
import type { Character, LlmClient, Phase, SpeechToText, TextToSpeech } from "./types";

export type SpotKind = "wake" | "end" | "speech" | "nomatch" | "dictate" | "talk" | "listen" | "phrase";

export type OrchestratorEvent =
  | { type: "phase"; phase: Phase }
  | { type: "session"; messages: { role: "user" | "assistant"; content: string }[] }
  | { type: "draft"; text: string }
  | { type: "wake"; score: number; transcript: string }
  | { type: "end"; transcript: string }
  | { type: "speech"; transcript: string }
  | { type: "dictate"; transcript: string }
  | { type: "talk"; transcript: string }
  | { type: "listen"; transcript: string }
  | { type: "phrase"; transcript: string }
  | { type: "error"; message: string }
  | { type: "amplitude"; level: number }
  | { type: "quip"; quip: "none" | "laugh" | "salute" | "shrug" | "thumb" };

export interface TurnResult {
  ok: boolean;
  userText: string;
  assistantText: string;
  spokenText: string;
  error?: string;
}

export interface SegmentResult {
  kind: "ignored" | "nomatch" | "awake" | "empty" | "command" | "end" | "speech";
  transcript: string;
  score: number;
  reason?: string;
  turn?: TurnResult;
}

const BUSY: Phase[] = ["thinking", "speaking", "transcribing"];

export class Orchestrator {
  phase: Phase = "idle";
  muted = false;
  private lastWakeAt = -Infinity;
  private abort = new AbortController();
  /** Bumped by cancel() so a stale turn cannot overwrite a newer phase. */
  private token = 0;
  private sensitivity: WakeSensitivity = "loose";
  private spotter: ((transcript: string) => SpotKind) | null = null;
  private readonly listeners = new Set<(event: OrchestratorEvent) => void>();

  constructor(
    private character: Character,
    readonly session: Session,
    private readonly stt: SpeechToText,
    private llm: LlmClient,
    private tts: TextToSpeech,
    _threshold = character.wakeThreshold,
    private readonly now: () => number = () => Date.now(),
  ) {
    void _threshold;
  }

  setCharacter(character: Character, threshold?: number): void {
    this.character = character;
    void threshold;
  }

  setEngines(llm: LlmClient, tts: TextToSpeech): void {
    this.llm = llm;
    this.tts = tts;
  }

  setThreshold(threshold: number): void {
    void threshold;
  }

  setSensitivity(sensitivity: WakeSensitivity): void {
    this.sensitivity = sensitivity;
  }

  /** When set, a wake segment only spots a name, end, or other speech. It does not start a typed reply. */
  setSpotter(spotter: (transcript: string) => SpotKind): void {
    this.spotter = spotter;
  }

  on(listener: (event: OrchestratorEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.cancel();
    this.setPhase(muted ? "muted" : "idle");
  }

  cancel(): void {
    this.token += 1;
    this.abort.abort();
    this.abort = new AbortController();
    if (this.phase === "thinking" || this.phase === "speaking" || this.phase === "transcribing") {
      this.setPhase(this.muted ? "muted" : "idle");
    }
  }

  /** Classify a transcript the desk already has, so a held turn is not transcribed twice. */
  async ingestTranscript(transcript: string): Promise<SegmentResult> {
    const trimmed = transcript.trim();
    if (this.muted) return { kind: "ignored", transcript: trimmed, score: 0, reason: "muted" };
    if (this.phase === "thinking" || this.phase === "speaking") {
      return { kind: "ignored", transcript: trimmed, score: 0, reason: "busy" };
    }
    return this.dispatchTranscript(trimmed);
  }

  async onWakeSegment(pcm: Float32Array, sampleRate: number): Promise<SegmentResult> {
    if (this.muted) return { kind: "ignored", transcript: "", score: 0, reason: "muted" };
    if (BUSY.includes(this.phase)) {
      return { kind: "ignored", transcript: "", score: 0, reason: "busy" };
    }
    if (this.now() - this.lastWakeAt < this.character.cooldownMs) {
      return { kind: "ignored", transcript: "", score: 0, reason: "cooldown" };
    }
    const token = this.token;
    this.setPhase("transcribing");
    let transcript = "";
    try {
      transcript = (await this.stt.transcribe(pcm, sampleRate)).trim();
    } catch (error) {
      if (token === this.token && !isAbortError(error)) {
        this.emit({ type: "error", message: messageOf(error) });
      }
      this.restore(token, "idle");
      return { kind: "ignored", transcript: "", score: 0, reason: "stt" };
    }
    if (token !== this.token || this.muted) {
      return { kind: "ignored", transcript, score: 0, reason: "muted" };
    }
    return this.dispatchTranscript(transcript);
  }

  private dispatchTranscript(transcript: string): SegmentResult {
    const token = this.token;
    const spot = this.classify(transcript);
    if (spot === "nomatch") {
      this.restore(token, "idle");
      return { kind: "nomatch", transcript, score: 0 };
    }
    if (spot === "speech") {
      this.emit({ type: "speech", transcript });
      this.restore(token, "idle");
      return { kind: "speech", transcript, score: 0 };
    }
    if (spot === "end") {
      this.lastWakeAt = this.now();
      this.emit({ type: "end", transcript });
      this.restore(token, "idle");
      return { kind: "end", transcript, score: 1 };
    }
    if (spot === "dictate") {
      this.emit({ type: "dictate", transcript });
      this.restore(token, "idle");
      return { kind: "speech", transcript, score: 0 };
    }
    if (spot === "talk") {
      this.emit({ type: "talk", transcript });
      return { kind: "speech", transcript, score: 0 };
    }
    if (spot === "listen" || spot === "phrase") {
      this.emit({ type: spot, transcript });
      this.restore(token, "idle");
      return { kind: "speech", transcript, score: 0 };
    }
    this.lastWakeAt = this.now();
    this.emit({ type: "wake", score: 1, transcript });
    this.restore(token, "idle");
    return { kind: "awake", transcript, score: 1 };
  }

  private classify(transcript: string): SpotKind {
    if (this.spotter) return this.spotter(transcript);
    const scored = matchWake(transcript, this.character.wakePhrase, this.sensitivity);
    return scored.matched ? "wake" : "nomatch";
  }

  async onCommandSegment(pcm: Float32Array, sampleRate: number): Promise<SegmentResult> {
    if (this.muted) return { kind: "ignored", transcript: "", score: 0, reason: "muted" };
    if (this.phase === "thinking" || this.phase === "speaking") {
      return { kind: "ignored", transcript: "", score: 0, reason: "busy" };
    }
    const token = this.token;
    this.setPhase("transcribing");
    let transcript = "";
    try {
      transcript = (await this.stt.transcribe(pcm, sampleRate)).trim();
    } catch (error) {
      if (token === this.token && !isAbortError(error)) {
        this.emit({ type: "error", message: messageOf(error) });
      }
      this.restore(token, "listening");
      return { kind: "ignored", transcript: "", score: 0, reason: "stt" };
    }
    if (token !== this.token || this.muted) {
      return { kind: "ignored", transcript, score: 0, reason: "muted" };
    }
    if (!transcript) {
      this.restore(token, "listening");
      return { kind: "empty", transcript: "", score: 0 };
    }
    const scored = matchWake(transcript, this.character.wakePhrase, this.sensitivity);
    if (scored.matched && !scored.remainder.trim()) {
      this.restore(token, "listening");
      return { kind: "awake", transcript, score: scored.score };
    }
    const command = scored.matched && scored.remainder.trim() ? scored.remainder.trim() : transcript;
    const turn = await this.runTurn(command, "voice");
    return { kind: "command", transcript, score: scored.score, turn };
  }

  async submitText(text: string, options?: { channel?: "voice" | "typed" }): Promise<TurnResult> {
    return this.runTurn(text.trim(), options?.channel ?? "typed");
  }

  returnToIdle(): void {
    if (this.phase === "listening") this.setPhase(this.muted ? "muted" : "idle");
  }

  private async runTurn(text: string, channel: "voice" | "typed" = "typed"): Promise<TurnResult> {
    if (!text) {
      return { ok: false, userText: "", assistantText: "", spokenText: "", error: "empty" };
    }
    this.cancel();
    const token = this.token;
    const signal = this.abort.signal;
    this.session.add("user", text, channel);
    this.emitSession();
    this.emit({ type: "draft", text: "" });
    this.setPhase("thinking");
    let assistant = "";
    let voiced = "";
    let chain = Promise.resolve();
    const asked = userWantsLongForm(text);
    const maxSentences = this.character.maxSpokenSentences;
    const speakPiece = (piece: string) => {
      const line = piece.trim();
      if (!line) return;
      const opts = {
        signal,
        onAmplitude: (level: number) => {
          if (token === this.token) this.emit({ type: "amplitude", level });
        },
      };
      const begin = this.tts.begin?.bind(this.tts);
      if (begin) {
        const ready = begin(line, opts);
        chain = chain.then(async () => {
          if (signal.aborted || token !== this.token) return;
          const play = await ready;
          if (signal.aborted || token !== this.token) return;
          if (this.phase !== "speaking") this.setPhase("speaking");
          await play();
        });
        return;
      }
      chain = chain.then(async () => {
        if (signal.aborted || token !== this.token) return;
        if (this.phase !== "speaking") this.setPhase("speaking");
        await this.tts.speak(line, opts);
      });
    };
    const queueReady = (final: boolean) => {
      const clean = stripMarkup(assistant);
      if (!voiced) {
        const early = earlySpeech(clean) || (final ? (completeSentences(clean, true)[0] ?? "") : "");
        if (early) {
          speakPiece(early);
          voiced = early;
        }
        if (!final && !completeSentences(clean, false).length) return;
      }
      const ready = completeSentences(clean, final);
      const cap = asked ? ready.length : Math.min(ready.length, maxSentences);
      for (let i = 0; i < cap; i++) {
        const sentence = (ready[i] ?? "").trim();
        if (!sentence) continue;
        if (voiced === sentence || voiced.startsWith(sentence)) continue;
        if (sentence.startsWith(voiced)) {
          const rest = sentence.slice(voiced.length).trim().replace(/^[,.\s]+/, "");
          voiced = sentence;
          if (rest) speakPiece(rest);
          continue;
        }
        if (!voiced.includes(sentence)) {
          speakPiece(sentence);
          voiced = `${voiced} ${sentence}`.trim();
        }
      }
    };
    try {
      const messages = this.session.toApiMessages(this.character.personaPrompt);
      for await (const chunk of this.llm.streamReply(messages, signal)) {
        if (signal.aborted || token !== this.token) throw new CancelledError();
        assistant += chunk;
        this.emit({ type: "draft", text: assistant });
        queueReady(false);
      }
      if (signal.aborted || token !== this.token) throw new CancelledError();
    } catch (error) {
      if (token === this.token) this.emit({ type: "draft", text: "" });
      if (isAbortError(error) || token !== this.token) {
        if (token === this.token) {
          this.session.popLastUser(text);
          this.emitSession();
          this.restore(token, "idle");
        }
        return { ok: false, userText: text, assistantText: "", spokenText: "", error: "cancelled" };
      }
      const message = messageOf(error);
      this.emit({ type: "error", message });
      this.restore(token, "idle");
      return { ok: false, userText: text, assistantText: "", spokenText: "", error: message };
    }
    const parsed = readQuip(assistant.trim());
    const quip = parsed.quip === "none" ? quipFromExchange(text, parsed.clean) : parsed.quip;
    assistant = parsed.clean;
    if (assistant === SENT_TO_BOT) {
      if (token === this.token) this.emit({ type: "draft", text: "" });
      this.restore(token, "idle");
      return { ok: true, userText: text, assistantText: "", spokenText: "" };
    }
    if (!assistant) {
      if (token === this.token) this.emit({ type: "draft", text: "" });
      const message = "Grok returned an empty reply.";
      if (token === this.token) this.emit({ type: "error", message });
      this.restore(token, "idle");
      return { ok: false, userText: text, assistantText: "", spokenText: "", error: message };
    }
    if (token !== this.token) {
      return { ok: false, userText: text, assistantText: assistant, spokenText: "", error: "cancelled" };
    }
    this.session.add("assistant", assistant, channel);
    this.emit({ type: "quip", quip });
    this.emit({ type: "draft", text: "" });
    this.emitSession();
    const spoken = prepareSpokenText(assistant, {
      maxSentences: this.character.maxSpokenSentences,
      userAskedForMore: asked,
    });
    queueReady(true);
    try {
      await chain;
    } catch (error) {
      if (isAbortError(error) || token !== this.token) {
        this.restore(token, "idle");
        return {
          ok: false,
          userText: text,
          assistantText: assistant,
          spokenText: spoken,
          error: "cancelled",
        };
      }
      const message = messageOf(error);
      if (token === this.token) this.emit({ type: "error", message });
      this.restore(token, "idle");
      return { ok: false, userText: text, assistantText: assistant, spokenText: spoken, error: message };
    }
    this.restore(token, "idle");
    return { ok: true, userText: text, assistantText: assistant, spokenText: spoken };
  }

  private restore(token: number, phase: "idle" | "listening"): void {
    if (token !== this.token) return;
    this.setPhase(this.muted ? "muted" : phase);
  }

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.emit({ type: "phase", phase });
  }

  private emitSession(): void {
    this.emit({ type: "session", messages: this.session.messages.map((line) => ({ ...line })) });
  }

  private emit(event: OrchestratorEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
