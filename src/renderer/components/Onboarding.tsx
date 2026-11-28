import { useState } from "react";
import { MicLoop } from "../audio/mic";
import { getBridge } from "../bridge";
import { matchWake } from "../../core/fuzzy";
import { encodeInt16 } from "../../core/pcm";
import type { Character, Settings, WakeSensitivity } from "../../core/types";
import { Emblem } from "./Emblem";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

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
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const saveKey = async () => {
    if (!xai.trim()) {
      setNote("Paste the xAI key.");
      return;
    }
    setBusy(true);
    const checked = await bridge.testXai(xai.trim());
    setNote(checked.message);
    if (!checked.ok) {
      setBusy(false);
      return;
    }
    await bridge.saveSecret("xai", xai.trim());
    setBusy(false);
    setStep(1);
  };

  const finish = async () => {
    const next: Settings = { ...settings, onboardingComplete: true };
    await bridge.saveSettings(next);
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
          <p className="text-[11px] tracking-[0.42em] text-[var(--accent)] uppercase">Grok Bot UI</p>
          <h1 className="font-display mt-4 text-5xl leading-[0.95] text-[#f6f1e6] sm:text-7xl">{character.name}</h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-white/70">
            Paste the xAI key, sign in to Grok Bot once, and the desk is ready. The microphone and speakers stay on the Windows defaults.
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
            {[0, 1].map((index) => (
              <li key={index} className={`h-1 flex-1 rounded-full ${index <= step ? "bg-[var(--accent)]" : "bg-white/10"}`} />
            ))}
          </ol>

          {step === 0 ? (
            <div className="space-y-4">
              <h2 className="font-display text-3xl">xAI key</h2>
              <p className="text-sm leading-relaxed text-white/60">
                Used for Popp Bot's answers and speech cleanup. Create a key at{" "}
                <a className="text-[var(--accent)] underline" href="https://console.x.ai/team/default/api-keys" target="_blank" rel="noreferrer">
                  console.x.ai
                </a>
                .
              </p>
              <div className="space-y-2">
                <Label htmlFor="onboard-xai">xAI API key</Label>
                <Input
                  id="onboard-xai"
                  type="password"
                  autoComplete="off"
                  value={xai}
                  onChange={(event) => setXai(event.target.value)}
                  placeholder="xai-…"
                />
              </div>
              {note ? <p className="text-sm text-white/75">{note}</p> : null}
              <Button disabled={busy} onClick={() => void saveKey()}>
                {busy ? "Checking…" : "Save key"}
              </Button>
            </div>
          ) : (
            <div className="space-y-5">
              <h2 className="font-display text-3xl">Sign in to Grok Bot</h2>
              <p className="text-sm leading-relaxed text-white/65">
                Open Popp Bot in the Grok Bot app and sign in once. The password stays there. This desk never stores it.
              </p>
              <Button variant="ghost" onClick={() => void bridge.openGrokBot()}>
                Open Popp Bot
              </Button>
              <WakeTest phrase={character.wakePhrase} sensitivity={settings.wakeSensitivity} micId={settings.micDeviceId} />
              <Button size="lg" onClick={() => void finish()}>
                Enter the desk
              </Button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function WakeTest({
  phrase,
  sensitivity,
  micId,
}: {
  phrase: string;
  sensitivity: WakeSensitivity;
  micId: string;
}) {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [verdict, setVerdict] = useState<"idle" | "pass" | "fail">("idle");
  const [note, setNote] = useState("Optional. Skip it and enter the desk.");

  const test = async () => {
    setListening(true);
    setVerdict("idle");
    setHeard("");
    setNote("Listening… say Popp Bot.");
    const mic = new MicLoop();
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => resolve(), 8000);
        void mic
          .start(micId, {
            onLevel: () => undefined,
            onStart: () => undefined,
            onSegment: (pcm) => {
              const bytes = new Uint8Array(encodeInt16(pcm).buffer);
              let binary = "";
              for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
              void getBridge().transcribeXai(btoa(binary)).then((result) => {
                const text = result.text;
                const line = text.trim();
                if (!line) return;
                setHeard(line);
                if (matchWake(line, phrase, sensitivity).matched) {
                  setVerdict("pass");
                  setNote("That counts.");
                  window.clearTimeout(timer);
                  resolve();
                } else {
                  setVerdict("fail");
                  setNote("Not yet. Try again, or skip.");
                }
              });
            },
          })
          .catch(reject);
      });
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The wake test could not start.");
      setVerdict("fail");
    } finally {
      await mic.stop();
      setListening(false);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-white/10 p-4">
      <p className="text-sm text-white/70">
        Optional microphone check. Say <span className="text-[var(--accent)]">{phrase}</span>. Loose matching is on, so a close mishear still passes.
      </p>
      <p className="text-sm text-white/80" data-testid="wake-transcript">
        {heard ? `Heard “${heard}”` : "Live transcript appears here."}
      </p>
      <p className={`text-sm ${verdict === "pass" ? "text-[var(--accent)]" : "text-white/60"}`} data-testid="wake-verdict">
        {verdict === "pass" ? "Pass" : verdict === "fail" ? "Not a match" : note}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={listening} onClick={() => void test()}>
          {listening ? "Listening…" : verdict === "idle" ? "Test wake phrase" : "Retry"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setListening(false);
            setVerdict("idle");
            setNote("Skipped. Sign in, then enter the desk.");
          }}
        >
          Skip
        </Button>
      </div>
    </div>
  );
}
