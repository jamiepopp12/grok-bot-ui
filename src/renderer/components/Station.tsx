import { Mic, MicOff, Send, Settings as SettingsIcon, Square, X } from "lucide-react";
import { useState } from "react";
import type { MutableRefObject } from "react";
import type { Character, ChatLine, Phase, Settings } from "../../core/types";
import { getBridge } from "../bridge";
import { useDesk } from "../useDesk";
import { Emblem } from "./Emblem";
import { Orb } from "./Orb";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";
import { listAudioDevices } from "../audio/mic";

const STATUS: Record<Phase, string> = {
  idle: "Listening for “Supreme Leader”",
  listening: "Listening",
  transcribing: "Taking that down",
  thinking: "Considering",
  speaking: "Speaking",
  muted: "Room muted",
};

export function LiveStation({
  character,
  settings,
  onSettings,
}: {
  character: Character;
  settings: Settings;
  onSettings: (settings: Settings) => void;
}) {
  const desk = useDesk(character, settings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  return (
    <>
      <DeskView
        character={character}
        phase={desk.phase}
        messages={desk.messages}
        draft={desk.draft}
        levelRef={desk.levelRef}
        muted={desk.muted}
        error={desk.error}
        modelLabel={desk.modelLabel}
        preview={desk.preview}
        sttNote={desk.sttNote}
        voiceNote={desk.hasKey ? desk.voiceNote : "Preview voice until an xAI key is saved"}
        fullscreen={fullscreen}
        onToggleMute={desk.toggleMute}
        onSubmit={desk.submit}
        onStop={desk.stop}
        onDismissError={desk.dismissError}
        onOpenSettings={() => setSettingsOpen(true)}
        onWindow={(action) => {
          void getBridge()
            .windowControl(action)
            .then((isFull) => {
              if (action === "fullscreen") setFullscreen(isFull);
            });
        }}
      />
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        character={character}
        settings={settings}
        onSettings={onSettings}
        onChanged={() => void desk.refreshSecrets()}
        onClear={desk.clear}
      />
    </>
  );
}

export function ShotStation({ character, shot }: { character: Character; shot: "idle" | "listening" | "talking" }) {
  const levelRef = { current: shot === "talking" ? 0.72 : shot === "listening" ? 0.4 : 0.12 };
  const phase: Phase = shot === "talking" ? "speaking" : shot === "listening" ? "listening" : "idle";
  const messages: ChatLine[] =
    shot === "talking"
      ? [
          { role: "user", content: "What's still open today?" },
          {
            role: "assistant",
            content:
              "Ugh, must I hold the whole day in my head. Three things, Jamie: the design notes, a grocery run, and that email you keep orbiting.",
          },
        ]
      : [];
  return (
    <DeskView
      character={character}
      phase={phase}
      messages={messages}
      draft=""
      levelRef={levelRef}
      muted={false}
      error={null}
      modelLabel={null}
      preview={false}
      caption={shot === "listening" ? "what's still open today" : undefined}
      sttNote="Local wake spotter"
      voiceNote="xAI speech · sirius"
      fullscreen
      onToggleMute={() => undefined}
      onSubmit={() => undefined}
      onStop={() => undefined}
      onDismissError={() => undefined}
      onOpenSettings={() => undefined}
      onWindow={() => undefined}
    />
  );
}

function DeskView({
  character,
  phase,
  messages,
  draft,
  levelRef,
  muted,
  error,
  modelLabel,
  preview,
  caption,
  sttNote,
  voiceNote,
  fullscreen,
  onToggleMute,
  onSubmit,
  onStop,
  onDismissError,
  onOpenSettings,
  onWindow,
}: {
  character: Character;
  phase: Phase;
  messages: ChatLine[];
  draft: string;
  levelRef: MutableRefObject<number> | { current: number };
  muted: boolean;
  error: string | null;
  modelLabel: string | null;
  preview: boolean;
  caption?: string;
  sttNote: string;
  voiceNote: string;
  fullscreen: boolean;
  onToggleMute: () => void;
  onSubmit: (text: string) => void;
  onStop: () => void;
  onDismissError: () => void;
  onOpenSettings: () => void;
  onWindow: (action: "minimize" | "close" | "fullscreen") => void;
}) {
  const [text, setText] = useState("");
  const busy = phase === "thinking" || phase === "speaking" || phase === "transcribing";
  const send = () => {
    const value = text.trim();
    if (!value) return;
    onSubmit(value);
    setText("");
  };
  return (
    <main
      className="desk"
      data-phase={phase}
      style={{ ["--accent" as string]: character.accent, ["--accent-2" as string]: character.accentSecondary }}
    >
      <div className="horizon" />
      <header className="relative z-10 flex items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <div>
          <p className="text-[11px] tracking-[0.42em] text-[var(--accent)] uppercase">Jarvis Desk</p>
          <p className="text-xs text-white/45">Personal station</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant={muted ? "danger" : "ghost"}
            size="lg"
            className="px-3 sm:px-6"
            onClick={onToggleMute}
            aria-pressed={muted}
            data-testid="mute"
          >
            {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            {muted ? "Room muted" : "Mute room"}
          </Button>
          <Button variant="ghost" size="icon" onClick={onOpenSettings} aria-label="Settings">
            <SettingsIcon className="h-5 w-5" />
          </Button>
          {fullscreen ? (
            <Button variant="quiet" size="sm" className="hidden sm:inline-flex" onClick={() => onWindow("fullscreen")}>
              Window
            </Button>
          ) : null}
          <Button variant="quiet" size="icon" onClick={() => onWindow("close")} aria-label="Close Jarvis Desk">
            <X className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {muted ? (
        <div className="relative z-10 mx-4 rounded-full border border-amber-300/30 bg-amber-400/10 px-4 py-2 text-center text-sm text-amber-100 sm:mx-8">
          Do not disturb. The microphone is closed for the room. Typing still works.
        </div>
      ) : null}
      {preview ? (
        <div className="relative z-10 mx-4 mt-3 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-center text-sm text-white/70 sm:mx-8">
          Browser preview. The installed app stores the xAI key in Windows Credential Manager and answers with Grok.
        </div>
      ) : null}

      <section className="relative z-10 mx-auto flex w-full max-w-3xl flex-col items-center px-4 pt-4 pb-8 sm:pt-8">
        <p className="text-[11px] tracking-[0.38em] text-white/45 uppercase">{character.tagline}</p>
        <h1 className="font-display mt-3 text-center text-5xl leading-none text-[#f6f1e6] sm:text-7xl">{character.name}</h1>
        <div className="relative mt-2 h-[min(46vw,320px)] w-[min(46vw,320px)]">
          <Orb phase={phase} levelRef={levelRef} accent={character.accent} accent2={character.accentSecondary} />
          <Emblem className="pointer-events-none absolute top-1/2 left-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 text-[var(--accent)]" />
        </div>
        <p className="min-h-7 text-lg text-white/80" aria-live="polite" data-testid="status">
          {STATUS[phase]}
        </p>
        {caption ? <p className="mt-2 text-white/55 italic">“{caption}”</p> : null}
        {modelLabel ? (
          <div className="mt-4 w-full max-w-md">
            <div className="h-1 overflow-hidden rounded-full bg-white/10">
              <div className="h-full w-1/2 animate-pulse bg-[var(--accent)]" />
            </div>
            <p className="mt-2 text-center text-xs tracking-wide text-white/50">{modelLabel}</p>
          </div>
        ) : null}

        <div className="glass mt-6 w-full rounded-3xl p-4 sm:p-5">
          <div className="max-h-[32dvh] space-y-3 overflow-y-auto pr-1" data-testid="transcript">
            {messages.length === 0 && !draft ? (
              <p className="px-1 py-6 text-center text-sm text-white/45">
                The desk is quiet. Say “Supreme Leader”, then the request. Or type it.
              </p>
            ) : null}
            {messages.map((message, index) => (
              <article
                key={`${message.role}-${index}`}
                className={`bubble-in max-w-[90%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed ${
                  message.role === "user"
                    ? "ml-auto bg-white/8 text-[#f4f1ea]"
                    : "border-l-2 border-[var(--accent)] bg-black/25"
                }`}
              >
                <p className="mb-1 text-[10px] tracking-[0.22em] text-white/40 uppercase">
                  {message.role === "user" ? "Jamie" : character.name}
                </p>
                {message.content}
              </article>
            ))}
            {draft ? (
              <article className="max-w-[90%] rounded-2xl border-l-2 border-[var(--accent)] bg-black/25 px-4 py-3 text-[15px]">
                <p className="mb-1 text-[10px] tracking-[0.22em] text-white/40 uppercase">{character.name}</p>
                {draft}
              </article>
            ) : null}
          </div>
          <form
            className="mt-4 flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) onStop();
              else send();
            }}
          >
            <Textarea
              value={text}
              rows={1}
              placeholder={muted ? "The room is muted. Type anyway." : "Type a request"}
              aria-label="Request"
              data-testid="composer"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (!busy) send();
                }
              }}
            />
            {busy ? (
              <Button type="button" variant="ghost" size="icon" onClick={onStop} aria-label="Stop">
                <Square className="h-4 w-4" />
              </Button>
            ) : (
              <Button type="submit" size="icon" aria-label="Send" data-testid="send">
                <Send className="h-4 w-4" />
              </Button>
            )}
          </form>
        </div>
        <p className="mt-4 text-center text-[11px] tracking-wide text-white/35">
          {voiceNote} · {sttNote}
        </p>
      </section>

      {error ? (
        <div className="glass fixed bottom-4 left-1/2 z-20 w-[min(520px,calc(100%-2rem))] -translate-x-1/2 rounded-2xl px-4 py-3 text-sm" role="alert">
          <div className="flex items-start justify-between gap-3">
            <p>{error}</p>
            <button className="text-white/50" onClick={onDismissError} type="button">
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function SettingsDialog({
  open,
  onOpenChange,
  character,
  settings,
  onSettings,
  onChanged,
  onClear,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  character: Character;
  settings: Settings;
  onSettings: (settings: Settings) => void;
  onChanged: () => void;
  onClear: () => void;
}) {
  const bridge = getBridge();
  const [xai, setXai] = useState("");
  const [eleven, setEleven] = useState("");
  const [note, setNote] = useState("");
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);

  const save = async (next: Settings) => {
    await bridge.saveSettings(next);
    await bridge.setLaunchAtStartup(next.launchAtStartup);
    onSettings(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={() => {
          void listAudioDevices()
            .then((devices) => {
              setInputs(devices.inputs);
              setOutputs(devices.outputs);
            })
            .catch(() => undefined);
        }}
      >
        <DialogTitle>Desk settings</DialogTitle>
        <DialogDescription>
          Keys stay in Windows Credential Manager on the installed app. They are never written into the project folder.
        </DialogDescription>
        <div className="mt-6 space-y-5">
          <div className="space-y-2">
            <Label htmlFor="xai-key">xAI API key</Label>
            <Input id="xai-key" type="password" autoComplete="off" value={xai} placeholder="Paste a new key to replace the saved one" onChange={(event) => setXai(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="eleven-key">ElevenLabs key, optional</Label>
            <Input id="eleven-key" type="password" autoComplete="off" value={eleven} placeholder="Only if you designed a voice there" onChange={(event) => setEleven(event.target.value)} />
          </div>
          <Button
            type="button"
            onClick={() => {
              void (async () => {
                if (xai.trim()) {
                  const checked = await bridge.testXai(xai.trim());
                  setNote(checked.message);
                  if (!checked.ok) return;
                  await bridge.saveSecret("xai", xai.trim());
                  setXai("");
                }
                if (eleven.trim()) {
                  const checked = await bridge.testEleven(eleven.trim());
                  setNote(checked.message);
                  if (!checked.ok) return;
                  await bridge.saveSecret("elevenlabs", eleven.trim());
                  setEleven("");
                }
                onChanged();
                if (!note) setNote("Saved.");
              })();
            }}
          >
            Test and save keys
          </Button>
          {note ? <p className="text-sm text-white/70">{note}</p> : null}

          <div className="space-y-2">
            <Label htmlFor="model">Grok model</Label>
            <Input id="model" value={settings.model} onChange={(event) => void save({ ...settings, model: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="voice-provider">Voice</Label>
            <select
              id="voice-provider"
              className="h-12 w-full rounded-2xl border border-white/10 bg-black/30 px-4"
              value={settings.ttsProvider}
              onChange={(event) => void save({ ...settings, ttsProvider: event.target.value as Settings["ttsProvider"] })}
            >
              <option value="auto">Automatic: xAI, then ElevenLabs, then offline</option>
              <option value="xai">xAI speech ({character.voice.xaiVoiceId})</option>
              <option value="elevenlabs">ElevenLabs designed voice</option>
              <option value="offline">Offline Windows voice</option>
            </select>
            <p className="text-xs leading-relaxed text-white/45">{character.voice.designNotes}</p>
          </div>
          <div className="space-y-3">
            <Label>Wake strictness · {((settings.wakeThreshold ?? character.wakeThreshold) * 100).toFixed(0)}</Label>
            <Slider
              min={80}
              max={96}
              step={1}
              value={[Math.round((settings.wakeThreshold ?? character.wakeThreshold) * 100)]}
              onValueChange={(value) => void save({ ...settings, wakeThreshold: (value[0] ?? 88) / 100 })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mic">Microphone</Label>
            <select
              id="mic"
              className="h-12 w-full rounded-2xl border border-white/10 bg-black/30 px-4"
              value={settings.micDeviceId}
              onChange={(event) => void save({ ...settings, micDeviceId: event.target.value })}
            >
              <option value="">System default</option>
              {inputs.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || "Microphone"}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="speaker">Speaker</Label>
            <select
              id="speaker"
              className="h-12 w-full rounded-2xl border border-white/10 bg-black/30 px-4"
              value={settings.speakerDeviceId}
              onChange={(event) => void save({ ...settings, speakerDeviceId: event.target.value })}
            >
              <option value="">System default</option>
              {outputs.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || "Speaker"}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="startup">Launch when Windows starts</Label>
            <Switch
              id="startup"
              checked={settings.launchAtStartup}
              onCheckedChange={(checked) => void save({ ...settings, launchAtStartup: checked })}
            />
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => void bridge.openCharactersFolder()}>
              Open characters folder
            </Button>
            <Button type="button" variant="ghost" onClick={onClear}>
              Clear conversation
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => {
                void bridge.forgetSecrets().then(() => {
                  setNote("Keys forgotten on this PC.");
                  onChanged();
                });
              }}
            >
              Forget keys
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
