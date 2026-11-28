import { resampleLinear } from "../../audio/resample";

type Inbound =
  | { type: "progress"; ratio: number; label: string }
  | { type: "ready" }
  | { type: "result"; id: number; text: string }
  | { type: "error"; id?: number; message: string };

export class WhisperClient {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private inflight = 0;
  private readonly pending = new Map<number, { resolve: (text: string) => void; reject: (error: Error) => void }>();

  /** True while a decode is queued or running. Partials skip so the final segment is not stuck behind them. */
  get busy(): boolean {
    return this.inflight > 0;
  }

  constructor(private readonly onProgress: (ratio: number, label: string) => void) {}

  load(): Promise<void> {
    if (this.ready) return this.ready;
    this.worker = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<Inbound>) => {
      const message = event.data;
      if (message.type === "progress") this.onProgress(message.ratio, message.label);
      if (message.type === "result") this.pending.get(message.id)?.resolve(message.text);
      if (message.type === "error" && message.id) {
        this.pending.get(message.id)?.reject(new Error(message.message));
      }
    };
    this.ready = new Promise((resolve, reject) => {
      const worker = this.worker;
      if (!worker) {
        reject(new Error("Speech worker did not start."));
        return;
      }
      const onMessage = (event: MessageEvent<Inbound>) => {
        if (event.data.type === "ready") {
          worker.removeEventListener("message", onMessage);
          resolve();
        }
        if (event.data.type === "error" && !event.data.id) {
          worker.removeEventListener("message", onMessage);
          reject(new Error(event.data.message));
        }
      };
      worker.addEventListener("message", onMessage);
      worker.postMessage({ type: "load" });
    });
    return this.ready;
  }

  async transcribe(pcm: Float32Array, sampleRate: number): Promise<string> {
    await this.load();
    const audio = sampleRate === 16000 ? pcm : resampleLinear(pcm, sampleRate, 16000);
    const id = this.nextId++;
    const worker = this.worker;
    if (!worker) throw new Error("Speech model is not loaded.");
    this.inflight += 1;
    return new Promise((resolve, reject) => {
      const finish = () => {
        this.inflight = Math.max(0, this.inflight - 1);
      };
      this.pending.set(id, {
        resolve: (text) => {
          this.pending.delete(id);
          finish();
          resolve(text);
        },
        reject: (error) => {
          this.pending.delete(id);
          finish();
          reject(error);
        },
      });
      const copy = new Float32Array(audio);
      worker.postMessage({ type: "transcribe", id, pcm: copy }, [copy.buffer]);
    });
  }
}
