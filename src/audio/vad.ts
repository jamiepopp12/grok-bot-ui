/** Quiet time after speech before the segment closes. 800 ms in 1.0.16. Was 500 in 1.0.14 and 900 through 1.0.12. */
export const VAD_END_SILENCE_MS = 800;
/** Audio kept from before the energy gate opens, so the first consonant is not cut off. */
export const VAD_PRE_ROLL_MS = 360;
/** Longest clip sent to Whisper before it is stitched as its own piece of the turn. */
export const VAD_MAX_SEGMENT_MS = 25_000;

export type VadEvent =
  | { type: "start" }
  | { type: "partial"; segment: Float32Array }
  | { type: "end"; segment: Float32Array };

export interface VadOptions {
  sampleRate: number;
  frameMs?: number;
  minSpeechMs?: number;
  endSilenceMs?: number;
  maxSegmentMs?: number;
  partialEveryMs?: number;
  preRollMs?: number;
  startMultiplier?: number;
  absoluteStart?: number;
}

/**
 * Adaptive energy gate. It stays quiet in a still room and opens when
 * someone actually speaks, so the transcriber is not running all the time.
 */
export class EnergyVad {
  private readonly frameSize: number;
  private readonly frameMs: number;
  private readonly buffer: number[] = [];
  private speech: number[] = [];
  private ring: number[] = [];
  private inSpeech = false;
  private voicedRun = 0;
  private silenceFrames = 0;
  private voicedMs = 0;
  private lastPartialMs = 0;
  private floor = 0.008;

  constructor(private readonly opts: VadOptions) {
    this.frameMs = opts.frameMs ?? 20;
    this.frameSize = Math.max(1, Math.round(opts.sampleRate * (this.frameMs / 1000)));
  }

  reset(): void {
    this.buffer.length = 0;
    this.speech = [];
    this.ring = [];
    this.inSpeech = false;
    this.voicedRun = 0;
    this.silenceFrames = 0;
    this.voicedMs = 0;
    this.lastPartialMs = 0;
  }

  push(samples: Float32Array): VadEvent[] {
    const events: VadEvent[] = [];
    for (let i = 0; i < samples.length; i++) this.buffer.push(samples[i] ?? 0);
    while (this.buffer.length >= this.frameSize) {
      const frame = this.buffer.splice(0, this.frameSize);
      const event = this.consume(frame);
      if (event) events.push(event);
    }
    return events;
  }

  private consume(frame: number[]): VadEvent | null {
    let sum = 0;
    for (const sample of frame) sum += sample * sample;
    const rms = Math.sqrt(sum / frame.length);
    const threshold = Math.max(this.floor * (this.opts.startMultiplier ?? 4), this.opts.absoluteStart ?? 0.05);
    const voiced = rms >= threshold;
    const endFrames = Math.max(1, Math.ceil((this.opts.endSilenceMs ?? VAD_END_SILENCE_MS) / this.frameMs));
    const minSpeechMs = this.opts.minSpeechMs ?? 450;
    const maxSegmentMs = this.opts.maxSegmentMs ?? VAD_MAX_SEGMENT_MS;
    this.remember(frame);

    if (!this.inSpeech) {
      if (voiced) {
        this.voicedRun += 1;
        this.voicedMs += this.frameMs;
        if (this.voicedRun >= 3) {
          this.inSpeech = true;
          this.silenceFrames = 0;
          this.speech = this.ring.slice();
          return { type: "start" };
        }
      } else {
        this.voicedRun = 0;
        this.voicedMs = 0;
        this.floor = this.floor * 0.95 + rms * 0.05;
      }
      return null;
    }

    this.speech.push(...frame);
    if (voiced) {
      this.voicedMs += this.frameMs;
      this.silenceFrames = 0;
    } else {
      this.silenceFrames += 1;
    }
    const bufferedMs = (this.speech.length / this.opts.sampleRate) * 1000;
    if (this.silenceFrames >= endFrames || bufferedMs >= maxSegmentMs) {
      const segment = Float32Array.from(this.speech);
      const voicedMs = this.voicedMs;
      this.inSpeech = false;
      this.voicedRun = 0;
      this.silenceFrames = 0;
      this.voicedMs = 0;
      this.lastPartialMs = 0;
      this.speech = [];
      this.ring = [];
      if (voicedMs < minSpeechMs) return null;
      return { type: "end", segment };
    }
    const every = this.opts.partialEveryMs ?? 700;
    if (this.voicedMs - this.lastPartialMs >= every) {
      this.lastPartialMs = this.voicedMs;
      return { type: "partial", segment: Float32Array.from(this.speech) };
    }
    return null;
  }

  /** Last few hundred milliseconds, including the frames before the gate opened. */
  private remember(frame: number[]): void {
    const max = Math.max(this.frameSize, Math.round(this.opts.sampleRate * ((this.opts.preRollMs ?? VAD_PRE_ROLL_MS) / 1000)));
    this.ring.push(...frame);
    if (this.ring.length > max) this.ring.splice(0, this.ring.length - max);
  }
}
