import { resampleLinear } from "../../audio/resample";
import { EnergyVad } from "../../audio/vad";
import { applyRoboticEffect } from "../../core/popp-voice";

export class MicLoop {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private paused = false;
  private readonly vad = new EnergyVad({ sampleRate: 16000 });

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.vad.reset();
  }

  async start(
    deviceId: string,
    handlers: {
      onSegment: (pcm: Float32Array) => void;
      onPartial?: (pcm: Float32Array) => void;
      onLevel: (level: number) => void;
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
    analyser.fftSize = 512;
    source.connect(analyser);
    this.context = context;
    this.stream = stream;
    const wave = new Uint8Array(analyser.fftSize);
    let meter = 0;
    const tick = () => {
      if (this.context !== context) return;
      analyser.getByteTimeDomainData(wave);
      let sum = 0;
      for (const value of wave) {
        const sample = (value - 128) / 128;
        sum += sample * sample;
      }
      const level = Math.min(1, Math.sqrt(sum / wave.length) * 3.2);
      if (!this.paused) handlers.onLevel(level);
      meter = requestAnimationFrame(tick);
    };
    meter = requestAnimationFrame(tick);

    const consume = (frame: Float32Array) => {
      if (this.paused) {
        this.vad.reset();
        return;
      }
      const pcm = resampleLinear(frame, context.sampleRate, 16000);
      for (const event of this.vad.push(pcm)) {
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
    this.vad.reset();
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
): Promise<void> {
  const context = new AudioContext();
  if (sinkId && "setSinkId" in context) {
    await (context as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(sinkId).catch(() => undefined);
  }
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const audio = await context.decodeAudioData(copy);
  if (robotMix > 0) {
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      data.set(applyRoboticEffect(data, audio.sampleRate, robotMix));
    }
  }
  const source = context.createBufferSource();
  source.buffer = audio;
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);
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
    source.onended = finish;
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
    const preferred = voices.find((voice) => /aria|zira|guy|david/i.test(voice.name));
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
