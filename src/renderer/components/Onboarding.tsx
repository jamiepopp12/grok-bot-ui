import { useState } from "react";
import { MicLoop } from "../audio/mic";
import { getBridge } from "../bridge";
import { matchWake } from "../../core/fuzzy";
import type { Character, Settings, WakeSensitivity } from "../../core/types";
import { WhisperClient } from "../stt/whisperClient";
import { Emblem } from "./Emblem";
import { ExternalLink } from "./ExternalLink";
import { XAI_CONSOLE_URL } from "../../core/external-link";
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
      <header className="popbot-titlebar">
        <div className="popbot-drag" />
        <div className="popbot-window-controls">
          <button type="button" aria-label="Minimize" onClick={() => void bridge.windowControl("minimize")}>
            –
          </button>
          <button type="button" aria-label="Maximize" onClick={() => void bridge.windowControl("maximize")}>
            □
          </button>
          <button type="button" className="is-close" aria-label="Close" onClick={() => void bridge.windowControl("close")}>
            ×
          </button>
        </div>
      </header>
      <div className="relative z-10 mx-auto grid min-h-[calc(100dvh-56px)] max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-[1.1fr_0.9fr]">
        <div>
          <h1 className="font-display text-5xl leading-[0.95] text-[#f6f1e6] sm:text-7xl">Popp Bot</h1>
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
                Used by Popp Bot to understand a transfer. The saved key stays on this PC and is never shown. Create one at{" "}
                <ExternalLink className="text-[var(--accent)] underline" href={XAI_CONSOLE_URL}>
                  console.x.ai
                </ExternalLink>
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
                Sign in to the Grok Bot app once. The password stays there. Popp Bot never stores it.
              </p>
              <Button variant="ghost" onClick={() => void bridge.openGrokBot()}>
                Open Grok Bot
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
    const client = new WhisperClient(() => undefined);
    const mic = new MicLoop();
    try {
      await client.load();
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => resolve(), 8000);
        void mic
          .start(micId, {
            onLevel: () => undefined,
            onStart: () => undefined,
            onSegment: (pcm) => {
              void client.transcribe(pcm, 16000).then((text) => {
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
