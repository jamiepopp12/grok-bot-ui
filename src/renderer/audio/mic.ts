import { resampleLinear } from "../../audio/resample";
import { EnergyVad } from "../../audio/vad";
import { VOICE_VOLUME_DEFAULT, applyRoboticEffect, playbackSink, renderPlayback, shapeSample } from "../../core/popp-voice";

/** Hard minimum mic gate. The effective gate never drops below this, whatever the settings say. */
export const MIN_MIC_GATE = 0.08;

const SPEECH_HP_HZ = 300;
const SPEECH_LP_HZ = 3400;
const SPEECH_RATIO_MIN = 0.42;
const FLOOR_ALPHA = 0.04;
const FLOOR_MULT = 2.2;
const FLOOR_OFFSET = 0.025;
/** Ambient floor is refreshed about every 50 ms of audio, so alpha does not depend on frame size. */
const FLOOR_UPDATE_SAMPLES = 800;
/** Keep passing real audio to the VAD this long after the last voiced frame so pauses between words stay in the segment. */
const VOICE_HOLD_MS = 350;
const VAD_RATE = 16000;
/** Rolling analysis window (samples at 16 kHz, about 32 ms) used for the voice gate. */
const GATE_WINDOW = 512;

// ---- Adaptive input normalizer (raises quiet speech, never lowers the gate) ----
/** Speech-band RMS the normalizer tries to bring normal speech up to. */
const TARGET_SPEECH_RMS = 0.18;
/** Hard ceiling on the boost. */
const MAX_GAIN = 6;
/** A frame counts as voiced-speech evidence only when this much of its energy is in the speech band. */
const SPEECH_EVIDENCE_RATIO = 0.3;
/** Tiny noise floor: speech-band RMS at or below this is never treated as speech, and the speech peak never decays below it. */
const NOISE_FLOOR_RMS = 0.004;
/** Evidence frames quieter than this fraction of the speech peak (word tails, pauses) feed the ambient estimate instead. */
const SPEECH_REL_MIN = 0.25;
/** Slow decay of the speech peak estimate. */
const PEAK_DECAY_TAU_MS = 5000;
/** Ambient estimate reacts quickly to rising noise (safe direction) and forgets slowly. */
const AMBIENT_RISE_TAU_MS = 300;
const AMBIENT_FALL_TAU_MS = 3000;
/** Gain falls fast when louder audio or noise arrives (attack) and rises more slowly (release). */
const GAIN_ATTACK_TAU_MS = 50;
const GAIN_RELEASE_TAU_MS = 300;
/** Boosted ambient noise is kept at or below this fraction of the effective gate. */
const AMBIENT_GATE_HEADROOM = 0.8;
const AMBIENT_EPS = 1e-4;
/** onLevels is only emitted while speechRms (raw or boosted) is above this, and at most this often. */
const SIGNAL_MIN_RMS = 0.004;
const LEVELS_INTERVAL_MS = 1000;

/**
 * Pure helper: full-band RMS plus RMS after a 1-pole high-pass (~300 Hz) and 1-pole low-pass (~3400 Hz).
 * speechRatio is speechRms / rms (0 when the signal is effectively silent).
 */
export function speechBandMetrics(
  samples: Float32Array,
  sampleRate: number,
): { rms: number; speechRms: number; speechRatio: number } {
  const count = samples.length;
  if (count === 0 || !(sampleRate > 0)) return { rms: 0, speechRms: 0, speechRatio: 0 };
  const dt = 1 / sampleRate;
  const hpRc = 1 / (2 * Math.PI * SPEECH_HP_HZ);
  const hpAlpha = hpRc / (hpRc + dt);
  const lpRc = 1 / (2 * Math.PI * SPEECH_LP_HZ);
  const lpAlpha = dt / (lpRc + dt);
  let full = 0;
  let band = 0;
  let prevIn = Number.isFinite(samples[0]) ? samples[0] : 0;
  let hp = 0;
  let lp = 0;
  for (let i = 0; i < count; i += 1) {
    const raw = samples[i];
    const x = Number.isFinite(raw) ? raw : 0;
    full += x * x;
    hp = hpAlpha * (hp + x - prevIn);
    prevIn = x;
    lp += lpAlpha * (hp - lp);
    band += lp * lp;
  }
  const rms = Math.sqrt(full / count);
  const speechRms = Math.sqrt(band / count);
  return { rms, speechRms, speechRatio: rms > 1e-6 ? speechRms / rms : 0 };
}

/** One diagnostics sample, emitted (at most once per second, only with signal) through the optional onLevels handler. */
export type MicLevelSample = {
  /** Full-band RMS of the analyser wave before boosting. */
  rawRms: number;
  /** Speech-band RMS of the analyser wave before boosting. */
  rawSpeechRms: number;
  /** Speech-band RMS after the normalizer gain (what the gate and meter see). */
  boostedSpeechRms: number;
  /** Current normalizer gain (>= 1). */
  gain: number;
  /** Effective gate the boosted speech RMS is compared against. */
  gate: number;
  /** speechRms / rms (unchanged by the gain). */
  ratio: number;
  /** Whether the boosted frame counted as voice. */
  voice: boolean;
  /** Meter value reported to onLevel (0 when not voice). */
  meter: number;
};

export type NormalizerMetrics = { rms: number; speechRms: number; speechRatio: number };

/**
 * Adaptive input boost. Pure and deterministic (no AudioContext, no clock): feed it RAW (unboosted) speech-band
 * metrics plus the elapsed time, get back the gain to multiply samples by. The gain is never below 1, never above
 * MAX_GAIN, stays 1 until speech has been seen, and is limited so boosted ambient noise stays under the gate.
 */
export class InputNormalizer {
  private peak = 0;
  private ambient = 0;
  private hasAmbient = false;
  private current = 1;

  /** Current smoothed gain. */
  get gain(): number {
    return this.current;
  }

  /** Slow estimate of recent voiced speech-band RMS (0 until speech has been seen). */
  get speechPeakEstimate(): number {
    return this.peak;
  }

  /** Estimate of the non-speech speech-band RMS (raw domain). */
  get ambientEstimate(): number {
    return this.ambient;
  }

  reset(): void {
    this.peak = 0;
    this.ambient = 0;
    this.hasAmbient = false;
    this.current = 1;
  }

  /**
   * @param metrics raw (unboosted) metrics of the latest analysis window
   * @param gate effective gate in the same units as speechRms
   * @param dtMs milliseconds of new audio since the previous update
   * @returns the smoothed gain to apply (>= 1)
   */
  update(metrics: NormalizerMetrics, gate: number, dtMs: number): number {
    const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
    const speechRms = Number.isFinite(metrics.speechRms) && metrics.speechRms > 0 ? metrics.speechRms : 0;
    const ratio = Number.isFinite(metrics.speechRatio) ? metrics.speechRatio : 0;
    const safeGate = Number.isFinite(gate) && gate > 0 ? Math.max(gate, MIN_MIC_GATE) : MIN_MIC_GATE;

    // Slow decay of the speech peak (never below the noise floor once speech has been seen).
    if (this.peak > 0) this.peak = Math.max(NOISE_FLOOR_RMS, this.peak * Math.exp(-dt / PEAK_DECAY_TAU_MS));

    const candidate = ratio >= SPEECH_EVIDENCE_RATIO && speechRms > NOISE_FLOOR_RMS;
    if (candidate && speechRms > this.peak) this.peak = speechRms;
    const isSpeech = candidate && speechRms >= SPEECH_REL_MIN * this.peak;

    if (!isSpeech) {
      if (!this.hasAmbient) {
        this.ambient = speechRms;
        this.hasAmbient = true;
      } else {
        const tau = speechRms > this.ambient ? AMBIENT_RISE_TAU_MS : AMBIENT_FALL_TAU_MS;
        this.ambient += (speechRms - this.ambient) * (1 - Math.exp(-dt / tau));
      }
    }

    // No evidence of speech yet: stay at unity so silence stays silence.
    let target = 1;
    if (this.peak > 0) {
      target = Math.min(MAX_GAIN, Math.max(1, TARGET_SPEECH_RMS / this.peak));
      const ambientCap = Math.max(1, (safeGate * AMBIENT_GATE_HEADROOM) / Math.max(this.ambient, AMBIENT_EPS));
      target = Math.min(target, ambientCap);
    }

    const tau = target < this.current ? GAIN_ATTACK_TAU_MS : GAIN_RELEASE_TAU_MS;
    this.current += (target - this.current) * (1 - Math.exp(-dt / tau));
    this.current = Math.min(MAX_GAIN, Math.max(1, this.current));
    return this.current;
  }

  /**
   * Returns the samples multiplied by gain (hard-limited to +-1) as a NEW array, or written into `out` when `out`
   * is supplied, has the same length, and is not the input itself. The input is never modified.
   */
  apply(samples: Float32Array, gain: number, out?: Float32Array): Float32Array {
    const target = out && out !== samples && out.length === samples.length ? out : new Float32Array(samples.length);
    const g = Number.isFinite(gain) && gain > 0 ? gain : 1;
    for (let i = 0; i < samples.length; i += 1) {
      const x = samples[i];
      const v = Number.isFinite(x) ? x * g : 0;
      target[i] = v > 1 ? 1 : v < -1 ? -1 : v;
    }
    return target;
  }
}

/** Slides `pcm` into the end of a fixed-size rolling window. */
function pushWindow(window: Float32Array, pcm: Float32Array): void {
  const count = pcm.length;
  if (count >= window.length) {
    window.set(pcm.subarray(count - window.length));
  } else {
    window.copyWithin(0, count);
    window.set(pcm, window.length - count);
  }
}

export class MicLoop {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private paused = false;
  private configuredGate = MIN_MIC_GATE;
  private ambientFloor = 0;
  private floorSamples = 0;
  private holdMs = 0;
  private rawWindow = new Float32Array(GATE_WINDOW);
  private window = new Float32Array(GATE_WINDOW);
  private normalizer = new InputNormalizer();
  private vad = this.makeVad();

  private baseGate(): number {
    return Math.max(MIN_MIC_GATE, this.configuredGate);
  }

  private effectiveGate(): number {
    return Math.max(this.baseGate(), this.ambientFloor * FLOOR_MULT + FLOOR_OFFSET);
  }

  private makeVad(): EnergyVad {
    return new EnergyVad({ sampleRate: VAD_RATE, partialEveryMs: 280, absoluteStart: this.baseGate() });
  }

  private resetGate(): void {
    this.rawWindow.fill(0);
    this.window.fill(0);
    this.holdMs = 0;
    this.floorSamples = 0;
    this.vad.reset();
  }

  /** True only for human-voice-like energy: speech-band RMS over the gate and enough of the signal in the speech band. */
  private isVoice(metrics: { speechRms: number; speechRatio: number }): boolean {
    return metrics.speechRms >= this.effectiveGate() && metrics.speechRatio >= SPEECH_RATIO_MIN;
  }

  /**
   * Takes RAW 16 kHz audio. Updates the input normalizer, boosts a copy, and returns the audio to feed the VAD:
   * the boosted audio while voice is active (plus a short hold), silence otherwise.
   */
  private gatePcm(rawPcm: Float32Array): Float32Array {
    const count = rawPcm.length;
    if (count === 0) return rawPcm;
    pushWindow(this.rawWindow, rawPcm);
    const rawMetrics = speechBandMetrics(this.rawWindow, VAD_RATE);
    const dtMs = (count / VAD_RATE) * 1000;
    const gain = this.normalizer.update(rawMetrics, this.effectiveGate(), dtMs);
    const pcm = this.normalizer.apply(rawPcm, gain);
    pushWindow(this.window, pcm);
    const metrics = speechBandMetrics(this.window, VAD_RATE);
    const voice = this.isVoice(metrics);
    if (voice) this.holdMs = VOICE_HOLD_MS;
    else if (this.holdMs > 0) this.holdMs = Math.max(0, this.holdMs - (count / VAD_RATE) * 1000);
    const speaking = voice || this.holdMs > 0;
    if (!speaking) {
      this.floorSamples += count;
      if (this.floorSamples >= FLOOR_UPDATE_SAMPLES) {
        // Track the ambient floor in the RAW domain so boosting never feeds back into (and raises) the gate.
        this.ambientFloor += FLOOR_ALPHA * (rawMetrics.speechRms - this.ambientFloor);
        this.floorSamples = 0;
      }
    }
    return speaking ? pcm : new Float32Array(count);
  }

  setGate(level: number): void {
    const requested = Number.isFinite(level) ? level : MIN_MIC_GATE;
    this.configuredGate = Math.max(0.01, Math.min(0.3, requested));
    this.vad = this.makeVad();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.resetGate();
  }

  async start(
    deviceId: string,
    handlers: {
      onSegment: (pcm: Float32Array) => void;
      onPartial?: (pcm: Float32Array) => void;
      onLevel: (level: number) => void;
      onLevels?: (sample: MicLevelSample) => void;
      onStart: () => void;
    },
  ): Promise<void> {
    await this.stop();
    const exactId = deviceId && deviceId !== "default" && deviceId !== "communications" ? deviceId : "";
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: exactId ? { exact: exactId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      video: false,
    });
    const context = new AudioContext();
    if (context.state === "suspended") await context.resume();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    this.context = context;
    this.stream = stream;
    const wave = new Float32Array(analyser.fftSize);
    const boostedWave = new Float32Array(analyser.fftSize);
    let meter = 0;
    let lastLevelsAt = Number.NEGATIVE_INFINITY;
    const tick = () => {
      if (this.context !== context) return;
      analyser.getFloatTimeDomainData(wave);
      const rawMetrics = speechBandMetrics(wave, context.sampleRate);
      // Boost a copy; the analyser's own buffer (wave) is left untouched.
      const gain = this.normalizer.gain;
      const metrics = speechBandMetrics(this.normalizer.apply(wave, gain, boostedWave), context.sampleRate);
      const voice = this.isVoice(metrics);
      // Voice-gated level: background noise below the gate, or outside the speech band, reports 0.
      const level = voice ? Math.min(1, metrics.speechRms * 3.2) : 0;
      if (!this.paused) {
        handlers.onLevel(level);
        if (handlers.onLevels && (metrics.speechRms > SIGNAL_MIN_RMS || rawMetrics.speechRms > SIGNAL_MIN_RMS)) {
          const now = performance.now();
          if (now - lastLevelsAt >= LEVELS_INTERVAL_MS) {
            lastLevelsAt = now;
            handlers.onLevels({
              rawRms: rawMetrics.rms,
              rawSpeechRms: rawMetrics.speechRms,
              boostedSpeechRms: metrics.speechRms,
              gain,
              gate: this.effectiveGate(),
              ratio: metrics.speechRatio,
              voice,
              meter: level,
            });
          }
        }
      }
      meter = requestAnimationFrame(tick);
    };
    meter = requestAnimationFrame(tick);

    const consume = (frame: Float32Array) => {
      if (this.paused) {
        this.resetGate();
        return;
      }
      const pcm = resampleLinear(frame, context.sampleRate, VAD_RATE);
      for (const event of this.vad.push(this.gatePcm(pcm))) {
        if (event.type === "start") handlers.onStart();
        if (event.type === "partial") handlers.onPartial?.(event.segment);
        if (event.type === "end") handlers.onSegment(event.segment);
      }
    };

    try {
      await context.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url));
      const node = new AudioWorkletNode(context, "pcm-processor");
      node.port.onmessage = (event: MessageEvent<Float32Array>) => consume(event.data);
      source.connect(node);
    } catch {
      const processor = context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => consume(new Float32Array(event.inputBuffer.getChannelData(0)));
      source.connect(processor);
      processor.connect(context.destination);
    }

    this.context = context;
    const stopMeter = () => cancelAnimationFrame(meter);
    context.addEventListener("statechange", () => {
      if (context.state === "closed") stopMeter();
    });
  }

  async stop(): Promise<void> {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.context) {
      await this.context.close().catch(() => undefined);
      this.context = null;
    }
    this.ambientFloor = 0;
    this.normalizer.reset();
    this.resetGate();
  }
}

export async function listAudioDevices(): Promise<{ inputs: MediaDeviceInfo[]; outputs: MediaDeviceInfo[] }> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    inputs: devices.filter((device) => device.kind === "audioinput"),
    outputs: devices.filter((device) => device.kind === "audiooutput"),
  };
}

export async function playPcmBytes(
  bytes: Uint8Array,
  onLevel: (level: number) => void,
  signal?: AbortSignal,
  sinkId?: string,
  robotMix = 0,
  note?: (line: string) => void,
  volume = VOICE_VOLUME_DEFAULT,
): Promise<void> {
  if (bytes.byteLength < 64) throw new Error("empty audio");
  const context = new AudioContext();
  const fail = async (error: unknown): Promise<never> => {
    await context.close().catch(() => undefined);
    throw error instanceof Error ? error : new Error("playback failed");
  };
  if (context.state === "suspended") await context.resume().catch(() => undefined);
  if (context.state === "suspended") return fail(new Error("audio context stayed suspended"));
  const sink = playbackSink(sinkId);
  if (sink && "setSinkId" in context) {
    await (context as AudioContext & { setSinkId: (id: string) => Promise<void> })
      .setSinkId(sink)
      .catch(() => note?.(`playback sink failed ${sink}`));
  }
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  let audio: AudioBuffer;
  try {
    audio = await context.decodeAudioData(copy);
  } catch {
    return fail(new Error("could not decode speech audio"));
  }
  if (!(audio.duration > 0.05) || audio.length < 8) return fail(new Error("decoded speech was silent"));
  const gainValue = Number.isFinite(volume) ? volume : VOICE_VOLUME_DEFAULT;
  note?.(
    `playback playing bytes=${bytes.byteLength} seconds=${audio.duration.toFixed(2)} state=${context.state} sink=${sink || "system-default"} gain=${gainValue.toFixed(2)}`,
  );
  if (robotMix > 0) {
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      data.set(applyRoboticEffect(data, audio.sampleRate, robotMix));
    }
  }
  let beforePeak = 0;
  let beforeRms = 0;
  let afterPeak = 0;
  let afterRms = 0;
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const data = audio.getChannelData(channel);
    const rendered = renderPlayback(data, gainValue);
    data.set(rendered.samples);
    beforePeak = Math.max(beforePeak, rendered.before.peak);
    beforeRms = Math.max(beforeRms, rendered.before.rms);
    afterPeak = Math.max(afterPeak, rendered.after.peak);
    afterRms = Math.max(afterRms, rendered.after.rms);
  }
  note?.(
    `playback levels before peak=${beforePeak.toFixed(3)} rms=${beforeRms.toFixed(3)} after peak=${afterPeak.toFixed(3)} rms=${afterRms.toFixed(3)}`,
  );
  const source = context.createBufferSource();
  source.buffer = audio;
  const gain = context.createGain();
  gain.gain.value = 1;
  const limiter = context.createWaveShaper();
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i++) curve[i] = shapeSample((i / (curve.length - 1)) * 2 - 1);
  limiter.curve = curve;
  limiter.oversample = "2x";
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  source.connect(gain);
  gain.connect(limiter);
  limiter.connect(analyser);
  analyser.connect(context.destination);
  const data = new Uint8Array(analyser.fftSize);
  let frame = 0;
  const tick = () => {
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const value of data) {
      const sample = (value - 128) / 128;
      sum += sample * sample;
    }
    onLevel(Math.min(1, Math.sqrt(sum / data.length) * 4));
    frame = requestAnimationFrame(tick);
  };
  await new Promise<void>((resolve) => {
    const finish = () => {
      cancelAnimationFrame(frame);
      onLevel(0);
      void context.close();
      resolve();
    };
    source.onended = () => {
      note?.(`playback end seconds=${audio.duration.toFixed(2)}`);
      finish();
    };
    signal?.addEventListener("abort", () => {
      try {
        source.stop();
      } catch {
        finish();
      }
    });
    source.start();
    tick();
  });
}

export function speakBrowser(
  text: string,
  pitch: number,
  rate: number,
  onLevel: (level: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const synth = window.speechSynthesis;
  if (!text.trim()) return Promise.resolve();
  if (!synth) return pulse(text, onLevel, signal);
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.pitch = Math.min(2, Math.max(0.5, pitch));
    utterance.rate = Math.min(2, Math.max(0.5, rate));
    const voices = synth.getVoices();
    const preferred = voices.find((voice) => /guy|david|george|ryan/i.test(voice.name));
    if (preferred) utterance.voice = preferred;
    let frame = 0;
    const started = performance.now();
    const tick = () => {
      const wave = 0.25 + Math.abs(Math.sin((performance.now() - started) / 90)) * 0.55;
      onLevel(wave);
      frame = requestAnimationFrame(tick);
    };
    const finish = () => {
      cancelAnimationFrame(frame);
      onLevel(0);
      resolve();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    signal?.addEventListener("abort", () => {
      synth.cancel();
      finish();
    });
    tick();
    synth.cancel();
    synth.speak(utterance);
    window.setTimeout(finish, Math.min(20000, 900 + text.length * 55));
  });
}

function pulse(text: string, onLevel: (level: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now();
    const duration = Math.min(6000, 800 + text.length * 40);
    let frame = 0;
    const tick = () => {
      if (signal?.aborted || performance.now() - started > duration) {
        cancelAnimationFrame(frame);
        onLevel(0);
        resolve();
        return;
      }
      onLevel(0.3 + Math.abs(Math.sin((performance.now() - started) / 80)) * 0.5);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  });
}
