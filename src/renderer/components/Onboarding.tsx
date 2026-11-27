import { useEffect, useState } from "react";
import { listAudioDevices, MicLoop } from "../audio/mic";
import { getBridge } from "../bridge";
import { scoreWakePhrase } from "../../core/fuzzy";
import type { Character, Settings } from "../../core/types";
import { WhisperClient } from "../stt/whisperClient";
import { Emblem } from "./Emblem";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Switch } from "./ui/switch";

export function Onboarding({
  character,
  settings,
  onDone,
}: {
  character: Character;
  settings: Settings;
  onDone: (settings: Settings) => void;
}) {
  const bridge = getBridge();
  const [step, setStep] = useState(0);
  const [xai, setXai] = useState("");
  const [eleven, setEleven] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState(settings.micDeviceId);
  const [speakerId, setSpeakerId] = useState(settings.speakerDeviceId);
  const [startup, setStartup] = useState(settings.launchAtStartup);
  const [level, setLevel] = useState(0);
  const [wakeNote, setWakeNote] = useState("The speech model loads the first time you test.");
  const [modelRatio, setModelRatio] = useState<number | null>(null);

  useEffect(() => {
    if (step !== 2) return;
    const mic = new MicLoop();
    let stopped = false;
    void listAudioDevices()
      .then((devices) => {
        setInputs(devices.inputs);
        setOutputs(devices.outputs);
      })
      .catch(() => undefined);
    void mic
      .start(micId, {
        onLevel: setLevel,
        onStart: () => undefined,
        onSegment: () => undefined,
      })
      .catch((error: unknown) => {
        if (!stopped) setNote(error instanceof Error ? error.message : "Allow the microphone to continue.");
      });
    return () => {
      stopped = true;
      void mic.stop();
    };
  }, [step, micId]);

  const saveKeys = async () => {
    if (!xai.trim() && !eleven.trim()) {
      setStep(2);
      return;
    }
    setBusy(true);
    if (xai.trim()) {
      const checked = await bridge.testXai(xai.trim());
      setNote(checked.message);
      if (!checked.ok) {
        setBusy(false);
        return;
      }
      await bridge.saveSecret("xai", xai.trim());
    }
    if (eleven.trim()) {
      const checked = await bridge.testEleven(eleven.trim());
      setNote(checked.message);
      if (!checked.ok) {
        setBusy(false);
        return;
      }
      await bridge.saveSecret("elevenlabs", eleven.trim());
    }
    setBusy(false);
    setStep(2);
  };

  const finish = async () => {
    const next: Settings = {
      ...settings,
      onboardingComplete: true,
      micDeviceId: micId,
      speakerDeviceId: speakerId,
      launchAtStartup: startup,
    };
    await bridge.saveSettings(next);
    await bridge.setLaunchAtStartup(startup);
    await navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => stream.getTracks().forEach((track) => track.stop()))
      .catch(() => undefined);
    onDone(next);
  };

  return (
    <main
      className="desk"
      style={{ ["--accent" as string]: character.accent, ["--accent-2" as string]: character.accentSecondary }}
    >
      <div className="relative z-10 mx-auto grid min-h-dvh max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-[1.1fr_0.9fr]">
        <div>
          <p className="text-[11px] tracking-[0.42em] text-[var(--accent)] uppercase">Grok UI</p>
          <h1 className="font-display mt-4 text-5xl leading-[0.95] text-[#f6f1e6] sm:text-7xl">
            {step === 0 ? "Your desk. One voice." : character.name}
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-white/70">
            {step === 0
              ? "A private station for Jamie Popp. The microphone stays on this machine and listens for Supreme Leader. Nothing is sent until you ask Grok a question."
              : character.tagline}
          </p>
          <div className="mt-10 hidden h-64 w-64 lg:block">
            <div className="relative h-full w-full">
              <div className="absolute inset-6 rounded-full bg-[var(--accent)]/10 blur-2xl" />
              <Emblem className="relative h-full w-full text-[var(--accent)]" />
            </div>
          </div>
        </div>

        <section className="glass max-h-[calc(100dvh-3rem)] overflow-y-auto overscroll-contain rounded-3xl p-6 sm:p-8">
          <ol className="mb-6 flex gap-2">
            {[0, 1, 2, 3, 4].map((index) => (
              <li key={index} className={`h-1 flex-1 rounded-full ${index <= step ? "bg-[var(--accent)]" : "bg-white/10"}`} />
            ))}
          </ol>

          {step === 0 ? (
            <div className="space-y-4">
              <h2 className="font-display text-3xl">Supreme Leader is on duty.</h2>
              <p className="text-white/65">
                One character in this version. More can be added later by dropping a character file in, without changing the app.
              </p>
              <Button className="mt-4" size="lg" onClick={() => setStep(1)}>
                Begin
              </Button>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-4">
              <h2 className="font-display text-3xl">Connect Grok</h2>
              <p className="text-sm leading-relaxed text-white/60">
                Create a key at{" "}
                <a className="text-[var(--accent)] underline" href="https://console.x.ai/team/default/api-keys" target="_blank" rel="noreferrer">
                  console.x.ai
                </a>
                . It is shown once. The installed app stores it in Windows Credential Manager, not in a text file.
              </p>
              <div className="space-y-2">
                <Label htmlFor="onboard-xai">xAI API key</Label>
                <Input id="onboard-xai" type="password" autoComplete="off" value={xai} onChange={(event) => setXai(event.target.value)} placeholder="xai-…" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="onboard-eleven">ElevenLabs key, optional</Label>
                <Input id="onboard-eleven" type="password" autoComplete="off" value={eleven} onChange={(event) => setEleven(event.target.value)} placeholder="Only for a voice you designed" />
              </div>
              {note ? <p className="text-sm text-white/75">{note}</p> : null}
              <div className="flex flex-wrap gap-2 pt-2">
                <Button disabled={busy} onClick={() => void saveKeys()}>
                  {busy ? "Checking…" : "Save and continue"}
                </Button>
                <Button variant="ghost" onClick={() => setStep(2)}>
                  Set the key up later
                </Button>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-4">
              <h2 className="font-display text-3xl">Microphone and speaker</h2>
              <div className="h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.min(100, level * 140)}%` }} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="onboard-mic">Microphone</Label>
                <select id="onboard-mic" className="h-12 w-full rounded-2xl border border-white/10 bg-black/30 px-4" value={micId} onChange={(event) => setMicId(event.target.value)}>
                  <option value="">System default</option>
                  {inputs.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || "Microphone"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="onboard-speaker">Speaker</Label>
                <select id="onboard-speaker" className="h-12 w-full rounded-2xl border border-white/10 bg-black/30 px-4" value={speakerId} onChange={(event) => setSpeakerId(event.target.value)}>
                  <option value="">System default</option>
                  {outputs.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || "Speaker"}
                    </option>
                  ))}
                </select>
              </div>
              {note ? <p className="text-sm text-amber-100">{note}</p> : null}
              <Button onClick={() => setStep(3)}>Continue</Button>
            </div>
          ) : null}

          {step === 3 ? (
            <WakeStep
              phrase={character.wakePhrase}
              threshold={character.wakeThreshold}
              micId={micId}
              note={wakeNote}
              ratio={modelRatio}
              onNote={setWakeNote}
              onRatio={setModelRatio}
              onSkip={() => setStep(4)}
              onPass={() => setStep(4)}
            />
          ) : null}

          {step === 4 ? (
            <div className="space-y-5">
              <h2 className="font-display text-3xl">Ready when you are.</h2>
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="onboard-startup">Launch when Windows starts</Label>
                <Switch id="onboard-startup" checked={startup} onCheckedChange={setStartup} />
              </div>
              <p className="text-sm text-white/60">
                Say “{character.wakePhrase}”, wait for the listening glow, then make the request. The mute button closes the mic for Teams calls in the room.
              </p>
              <Button size="lg" onClick={() => void finish()}>
                Enter the desk
              </Button>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}

function WakeStep({
  phrase,
  threshold,
  micId,
  note,
  ratio,
  onNote,
  onRatio,
  onSkip,
  onPass,
}: {
  phrase: string;
  threshold: number;
  micId: string;
  note: string;
  ratio: number | null;
  onNote: (note: string) => void;
  onRatio: (ratio: number | null) => void;
  onSkip: () => void;
  onPass: () => void;
}) {
  const [listening, setListening] = useState(false);

  const test = async () => {
    setListening(true);
    onNote("Listening… say the wake phrase once.");
    const client = new WhisperClient((progress) => onRatio(progress));
    const mic = new MicLoop();
    try {
      await client.load();
      onRatio(null);
      let heard = "";
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => resolve(), 7000);
        void mic
          .start(micId, {
            onLevel: () => undefined,
            onStart: () => undefined,
            onSegment: (pcm) => {
              void client.transcribe(pcm, 16000).then((text) => {
                heard = text;
                window.clearTimeout(timer);
                resolve();
              });
            },
          })
          .catch(reject);
      });
      await mic.stop();
      const scored = scoreWakePhrase(heard, phrase, threshold);
      if (scored.matched) {
        onNote(`Heard “${heard || phrase}”. That counts.`);
        onPass();
      } else {
        onNote(heard ? `Heard “${heard}”. That was not the wake phrase.` : "Didn't catch speech. Try again, closer to the mic.");
      }
    } catch (error) {
      onNote(error instanceof Error ? error.message : "The wake test could not start.");
    } finally {
      await mic.stop();
      setListening(false);
    }
  };

  return (
    <div className="space-y-4">
      <h2 className="font-display text-3xl">Test the wake phrase</h2>
      <p className="text-white/65">
        Say <span className="text-[var(--accent)]">{phrase}</span>. The spotter is strict on purpose, so a quiet room and a clear phrase work best.
      </p>
      {ratio !== null ? (
        <p className="text-sm text-white/50">Downloading the speech model · {Math.round(ratio * 100)}%</p>
      ) : null}
      <p className="text-sm text-white/75">{note}</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={listening} onClick={() => void test()}>
          {listening ? "Listening…" : "Test wake phrase"}
        </Button>
        <Button variant="ghost" onClick={onSkip}>
          Skip for now
        </Button>
      </div>
    </div>
  );
}
