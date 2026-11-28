import { Mic, MicOff, Send, Settings as SettingsIcon, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MutableRefObject, ReactNode } from "react";
import type { Character, ChatLine, Phase, Settings } from "../../core/types";
import { getBridge } from "../bridge";
import { useDesk } from "../useDesk";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";
import { listAudioDevices } from "../audio/mic";
import type { UpdateStatus } from "../bridge";
import { BOTS, type DeskBot } from "../../bots/map";
import { POPP_VOICE_CHAIN } from "../../core/popp-voice";
import { SUPREME_APP_LINK } from "../../bots/supreme";
import { monogramUrl } from "../monogram";
import { PORTRAITS } from "../portraits";
import { AvatarStage } from "./AvatarStage";
import leaderAvatar from "../../../assets/characters/supreme-leader/avatar.jpg";

function faceFor(bot: DeskBot): string {
  return PORTRAITS[bot.id] ?? monogramUrl(bot.wakePhrase || bot.name, bot.accent);
}

const STATUS: Record<Phase, string> = {
  idle: "Listening for “Popp bot”",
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
  const face = faceFor(desk.activeBot);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    const bridge = getBridge();
    void bridge.updateStatus().then(setUpdate);
    return bridge.onUpdateStatus(setUpdate);
  }, []);
  return (
    <>
      {update?.phase === "installed" ? (
        <div className="update-banner" role="status">
          <p className="font-display text-xl leading-none">Updated to {update.version}</p>
        </div>
      ) : null}
      {desk.pendingMessage ? (
        <div className="update-banner" role="status">
          <div>
            <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">Message to {desk.pendingMessage.botName}</p>
            <p className="text-sm text-white/80">{desk.pendingMessage.cleaning ? "Cleaning…" : desk.pendingMessage.text}</p>
          </div>
          <Button type="button" onClick={desk.cancelMessage}>
            Cancel
          </Button>
        </div>
      ) : null}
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
        voiceNote={desk.hasKey ? desk.voiceNote : "xAI speech uses the saved key"}
        bot={desk.activeBot}
        avatarSrc={face}
        exchange={desk.exchange}
        fullscreen={fullscreen}
        callLabel={desk.callLabel}
        onSwitch={() => setPickerOpen(true)}
        onHangUp={() => desk.hangUp()}
        onMessage={() => desk.armMessage()}
        messageArmed={desk.pttArmed}
        hint={desk.hint}
        hangupIn={desk.hangupIn}
        showComposer={false}
        onHalf={() => {
          const side: "left" | "right" = settings.halfSide === "right" ? "right" : "left";
          const next = { ...settings, halfSide: side, compactMode: false };
          onSettings(next);
          void getBridge().saveSettings(next);
          if (settings.halfSide === side) void getBridge().snapHalf(side, desk.activeBot.name);
        }}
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
        onTestVoice={(preview) => desk.testVoice(preview)}
      />
      <BotPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onPick={(bot) => {
          setPickerOpen(false);
          desk.switchToBot(bot);
        }}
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
      bot={{ id: "supreme-leader", name: "Popp bot", wakePhrase: "Popp bot", aliases: [], wakeThreshold: 0.84, chatUrl: "", accent: character.accent, accentSecondary: character.accentSecondary, voice: { xaiVoiceId: "sirius", xaiSpeed: 1.18, useSpeechTags: true, offlinePitch: 0.9, offlineRate: 1.05, offlineVoiceHints: [] } }}
      avatarSrc={leaderAvatar}
      exchange={
        shot === "talking"
          ? { raw: "uh what's still open today", cleaned: "What's still open today?" }
          : shot === "listening"
            ? { raw: "what's still open today", cleaned: "what's still open today" }
            : null
      }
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
  bot,
  avatarSrc,
  exchange,
  fullscreen,
  callLabel = "Idle — say a name",
  onSwitch,
  onHangUp,
  onMessage,
  messageArmed = false,
  hint = null,
  hangupIn = null,
  showComposer = true,
  onHalf,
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
  bot: DeskBot;
  avatarSrc: string;
  exchange: { raw: string; cleaned: string } | null;
  fullscreen: boolean;
  callLabel?: string;
  onSwitch?: () => void;
  onHangUp?: () => void;
  onMessage?: () => void;
  messageArmed?: boolean;
  hint?: string | null;
  hangupIn?: number | null;
  showComposer?: boolean;
  onHalf?: () => void;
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
      className="desk flex min-h-dvh flex-col"
      data-phase={phase}
      style={{ ["--accent" as string]: character.accent, ["--accent-2" as string]: character.accentSecondary }}
    >
      <div className="horizon" />
      <header className="relative z-10 flex items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <div>
          <p className="text-[11px] tracking-[0.42em] text-[var(--accent)] uppercase">Grok Bot UI</p>
          <p className="text-xs text-white/45">Personal station</p>
          <p className="call-state" data-testid="call-state">
            {callLabel}
          </p>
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
          {onSwitch ? (
            <Button variant="ghost" data-testid="switch-bot" onClick={onSwitch}>
              Switch
            </Button>
          ) : null}
          {onHangUp ? (
            <Button variant="ghost" data-testid="hang-up" onClick={onHangUp}>
              Hang up
            </Button>
          ) : null}
          {onMessage ? (
            <Button variant="ghost" data-testid="message-bot" aria-pressed={messageArmed} onClick={onMessage}>
              {messageArmed ? "Listening" : "Message"}
            </Button>
          ) : null}
          <Button variant="ghost" data-testid="minimize" onClick={() => onWindow("minimize")}>
            Minimize
          </Button>
          {onHalf ? (
            <Button variant="ghost" data-testid="half-screen" onClick={onHalf}>
              Half screen
            </Button>
          ) : null}
          <Button variant="ghost" size="icon" onClick={onOpenSettings} aria-label="Settings">
            <SettingsIcon className="h-5 w-5" />
          </Button>
          {fullscreen ? (
            <Button variant="quiet" size="sm" className="hidden sm:inline-flex" onClick={() => onWindow("fullscreen")}>
              Window
            </Button>
          ) : null}
          <Button variant="quiet" size="icon" onClick={() => onWindow("close")} aria-label="Close Grok Bot UI">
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

      <section className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col items-center px-4 pt-2 pb-6">
        <p className="text-[11px] tracking-[0.38em] text-white/45 uppercase">{character.tagline}</p>
        <h1 className="font-display mt-2 text-center text-4xl leading-none text-[#f4f7fb] sm:text-6xl">{bot.name}</h1>
        <div className="mt-2 grid w-full flex-1 grid-cols-1 items-center gap-6 lg:grid-cols-[minmax(260px,440px)_minmax(0,1fr)]">
          <AvatarStage name={bot.name} src={avatarSrc} phase={phase} levelRef={levelRef} accent={bot.accent || character.accent} hangupIn={hangupIn} />
          <div className="glass flex h-[min(52dvh,560px)] min-h-[240px] min-w-0 flex-col overflow-hidden rounded-3xl">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <p className="text-xs tracking-[0.22em] text-white/50 uppercase">{bot.name}</p>
              <Button type="button" variant="ghost" size="sm" onClick={() => void getBridge().openGrokBot()}>
                Open Grok Bot
              </Button>
            </div>
            {hint ? (
              <p className="border-b border-white/10 px-4 py-3 text-sm text-white/80" data-testid="call-hint">
                {hint}
              </p>
            ) : null}
            {exchange ? (
              <div data-testid="exchange" className="space-y-1 border-b border-white/10 px-4 py-3 text-sm">
                <p className="text-white/50">
                  Heard <span className="text-white/85">{exchange.raw}</span>
                </p>
                <p className="text-white/50">
                  Sending <span className="text-white">{exchange.cleaned}</span>
                </p>
              </div>
            ) : null}
            <ShotChat messages={messages} draft={draft} phase={phase} name={bot.name} />
          </div>
        </div>
        <p className="min-h-7 text-lg text-white/80" aria-live="polite" data-testid="status">
          {STATUS[phase]}
        </p>
        {caption ? <p className="mt-1 text-white/55 italic">“{caption}”</p> : null}
        {modelLabel ? (
          <div className="mt-3 w-full max-w-md">
            <div className="h-1 overflow-hidden rounded-full bg-white/10">
              <div className="h-full w-1/2 animate-pulse bg-[var(--accent)]" />
            </div>
            <p className="mt-2 text-center text-xs tracking-wide text-white/50">{modelLabel}</p>
          </div>
        ) : null}

        {showComposer ? (
        <form
            className="glass mt-4 flex w-full items-end gap-2 rounded-3xl p-3"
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
        ) : null}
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
  onTestVoice,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  character: Character;
  settings: Settings;
  onSettings: (settings: Settings) => void;
  onChanged: () => void;
  onClear: () => void;
  onTestVoice: (preview: { poppVoice: string; roboticEffect: number }) => void;
}) {
  const bridge = getBridge();
  const [xai, setXai] = useState("");
  const [eleven, setEleven] = useState("");
  const [note, setNote] = useState("");
  const [toast, setToast] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [updateNote, setUpdateNote] = useState("");
  const [checking, setChecking] = useState(false);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [draft, setDraft] = useState(settings);
  const [voices, setVoices] = useState<{ name: string }[]>([]);

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setToast("");
    void bridge.appVersion().then(setAppVersion);
    void bridge.listVoices().then((rows) => setVoices(rows.map((row) => ({ name: row.name }))));
    // Reset the draft only when the dialog opens. Saving updates settings and must not clear the toast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const save = (next: Settings) => setDraft(next);
  const persist = async () => {
    await bridge.saveSettings(draft);
    await bridge.setLaunchAtStartup(draft.launchAtStartup);
    onSettings(draft);
    setToast("Settings saved.");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="settings-sheet"
        style={{ ["--accent" as string]: "#3ddcff", ["--accent-2" as string]: "#2f6bff" }}
        onSave={() => void persist()}
        footer={
          <div className="space-y-3">
            {toast ? (
              <div role="status" data-testid="save-confirm" className="save-toast-inline">
                <span className="h-2 w-2 rounded-full bg-[var(--accent)] shadow-[0_0_12px_var(--accent)]" />
                {toast}
              </div>
            ) : (
              <p className="text-center text-xs tracking-[0.14em] text-white/40 uppercase">Ctrl+S saves too</p>
            )}
            <Button
              type="button"
              size="lg"
              className="save-glow h-12 w-full bg-[var(--accent)] text-base font-semibold text-[#04141c]"
              data-testid="save-settings"
              onClick={() => void persist()}
            >
              Save settings
            </Button>
          </div>
        }
        onOpenAutoFocus={() => {
          void listAudioDevices()
            .then((devices) => {
              setInputs(devices.inputs);
              setOutputs(devices.outputs);
            })
            .catch(() => undefined);
        }}
      >
        <p className="text-[10px] tracking-[0.34em] text-[var(--accent)] uppercase">Grok Bot UI</p>
        <DialogTitle className="mt-1">Settings</DialogTitle>
        <DialogDescription>Popp bot is already on this desk. Save keeps the choices below.</DialogDescription>
        <div className="mt-5 space-y-4">
          <section className="settings-panel flex items-center gap-4">
            <img
              src={leaderAvatar}
              alt=""
              className="h-[4.5rem] w-[4.5rem] shrink-0 rounded-full object-cover shadow-[0_0_0_2px_var(--accent)]"
            />
            <div className="min-w-0">
              <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">Preloaded</p>
              <h3 className="font-display text-2xl leading-none text-[#f4f7fb]">Popp bot</h3>
              <p className="mt-2 text-sm text-white/70">
                Wake phrase <span className="text-white">Popp bot</span>
              </p>
              <p className="mt-1 text-xs break-all text-[var(--accent)]">{SUPREME_APP_LINK}</p>
            </div>
          </section>

          <SettingsPanel eyebrow="Keys" title="xAI">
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
              variant="ghost"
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
                  setNote((current) => current || "Key stored on this PC.");
                })();
              }}
            >
              Test and store key
            </Button>
            {note ? <p className="text-sm text-white/75">{note}</p> : null}
          </SettingsPanel>

          <SettingsPanel eyebrow="Listening" title="Wake and devices">
            <div className="space-y-3">
              <Label>
                Wake sensitivity · {draft.wakeSensitivity === "strict" ? "Strict" : draft.wakeSensitivity === "normal" ? "Normal" : "Loose"}
              </Label>
              <Slider
                min={0}
                max={2}
                step={1}
                value={[["strict", "normal", "loose"].indexOf(draft.wakeSensitivity)]}
                onValueChange={(value) => {
                  const next = (["strict", "normal", "loose"] as const)[value[0] ?? 2] ?? "loose";
                  save({ ...draft, wakeSensitivity: next });
                }}
              />
              <div className="flex justify-between text-[11px] tracking-wide text-white/45 uppercase">
                <span>Strict</span>
                <span>Normal</span>
                <span>Loose</span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="polish">Clean up speech before sending</Label>
              <Switch id="polish" checked={draft.polishTranscripts} onCheckedChange={(checked) => save({ ...draft, polishTranscripts: checked })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="mic">Microphone</Label>
              <select id="mic" className="field" value={draft.micDeviceId} onChange={(event) => void save({ ...draft, micDeviceId: event.target.value })}>
                <option value="">Windows default</option>
                {inputs.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || "Microphone"}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="speaker">Speaker</Label>
              <select id="speaker" className="field" value={draft.speakerDeviceId} onChange={(event) => void save({ ...draft, speakerDeviceId: event.target.value })}>
                <option value="">Windows default</option>
                {outputs.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || "Speaker"}
                  </option>
                ))}
              </select>
            </div>
          </SettingsPanel>

          <SettingsPanel eyebrow="Voice" title="Popp bot">
            <div className="space-y-2">
              <Label htmlFor="popp-voice">Popp bot voice</Label>
              <select
                id="popp-voice"
                className="field"
                value={draft.poppVoice}
                onChange={(event) => save({ ...draft, poppVoice: event.target.value })}
              >
                <option value="">Auto · Ryan, Thomas, George, Hazel, then en-GB</option>
                {POPP_VOICE_CHAIN.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                {voices
                  .filter((voice) => !POPP_VOICE_CHAIN.some((name) => voice.name.startsWith(name) || name.startsWith(voice.name)))
                  .map((voice) => (
                    <option key={voice.name} value={voice.name}>
                      {voice.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="robot">Robotic effect</Label>
              <Slider
                id="robot"
                min={0}
                max={0.3}
                step={0.01}
                value={[draft.roboticEffect]}
                onValueChange={(value) => save({ ...draft, roboticEffect: value[0] ?? draft.roboticEffect })}
              />
              <p className="text-sm text-white/60">{draft.roboticEffect < 0.04 ? "Off" : draft.roboticEffect < 0.2 ? "Subtle" : "Stronger"}</p>
            </div>
            <Button type="button" variant="ghost" onClick={() => onTestVoice({ poppVoice: draft.poppVoice, roboticEffect: draft.roboticEffect })}>
              Test voice
            </Button>
            <div className="space-y-2">
              <Label htmlFor="voice-provider">Spoken voice</Label>
              <select
                id="voice-provider"
                className="field"
                value={draft.ttsProvider}
                onChange={(event) => void save({ ...draft, ttsProvider: event.target.value as Settings["ttsProvider"] })}
              >
                <option value="auto">Automatic: xAI, then ElevenLabs, then offline</option>
                <option value="xai">xAI speech ({character.voice.xaiVoiceId})</option>
                <option value="elevenlabs">ElevenLabs designed voice</option>
                <option value="offline">Offline Windows voice</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="model">Cleanup model</Label>
              <Input id="model" value={draft.model} onChange={(event) => void save({ ...draft, model: event.target.value })} />
            </div>
          </SettingsPanel>

          <SettingsPanel eyebrow="Voice call" title="Call buttons">
            <p className="text-sm text-white/70">
              Saying a bot's first name hangs up, opens that chat, and presses Call. End, stop, or {draft.silenceSeconds}s of silence hangs up. If a button cannot be pressed, the desk says Tap Call or Tap Hang up.
            </p>
            <div className="space-y-3">
              <Label htmlFor="silence">Silence hang-up · {draft.silenceSeconds}s</Label>
              <Slider
                id="silence"
                min={10}
                max={120}
                step={5}
                value={[draft.silenceSeconds]}
                onValueChange={(value) => save({ ...draft, silenceSeconds: value[0] ?? 30 })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="transfer-phrases">Transfer phrases</Label>
              <Textarea
                id="transfer-phrases"
                rows={6}
                value={draft.transferPhrases}
                onChange={(event) => save({ ...draft, transferPhrases: event.target.value })}
              />
              <p className="text-sm text-white/60">One prefix per line. The bot name can follow it anywhere in the sentence.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="hangup-phrases">Hang-up phrases</Label>
              <Textarea
                id="hangup-phrases"
                rows={5}
                value={draft.hangupPhrases}
                onChange={(event) => save({ ...draft, hangupPhrases: event.target.value })}
              />
              <p className="text-sm text-white/60">The whole sentence must be one of these. Save keeps the list.</p>
            </div>
            <p className="text-sm text-white/70">
              The desk presses Call and Hang up in Grok Bot. If a button has a different name, type it here, or click Learn and then click that button once.
            </p>
            <div className="space-y-2">
              <Label htmlFor="call-names">Call button names</Label>
              <Input
                id="call-names"
                value={draft.callButtonNames}
                onChange={(event) => save({ ...draft, callButtonNames: event.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="hangup-names">Hang up button names</Label>
              <Input
                id="hangup-names"
                value={draft.hangupButtonNames}
                onChange={(event) => save({ ...draft, hangupButtonNames: event.target.value })}
              />
            </div>
            <p className="text-sm text-white/75">
              Call: {draft.learnedCall ? draft.learnedCall.name || draft.learnedCall.automationId || "saved" : "not learned"}
              {" · "}
              Hang up: {draft.learnedHangup ? draft.learnedHangup.name || draft.learnedHangup.automationId || "saved" : "not learned"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setNote("Click the Call button in Grok Bot.");
                  void bridge.learnUia("call").then(async (result) => {
                    setNote(result.message);
                    if (!result.ok || !result.button) return;
                    const next = { ...draft, learnedCall: result.button };
                    setDraft(next);
                    await bridge.saveSettings(next);
                    onSettings(next);
                  });
                }}
              >
                Learn Call
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setNote("Click Hang up in Grok Bot.");
                  void bridge.learnUia("hangup").then(async (result) => {
                    setNote(result.message);
                    if (!result.ok || !result.button) return;
                    const next = { ...draft, learnedHangup: result.button };
                    setDraft(next);
                    await bridge.saveSettings(next);
                    onSettings(next);
                  });
                }}
              >
                Learn Hang up
              </Button>
              <Button type="button" variant="ghost" onClick={() => void bridge.discoverUia().then((result) => setNote(result.message))}>
                Log buttons
              </Button>
            </div>
          </SettingsPanel>

          <SettingsPanel eyebrow="This PC" title="Startup">
            <div className="space-y-2">
              <Label htmlFor="half-side">Half screen</Label>
              <select
                id="half-side"
                className="field"
                value={draft.halfSide}
                onChange={(event) => save({ ...draft, halfSide: event.target.value as Settings["halfSide"], compactMode: false })}
              >
                <option value="off">Full screen</option>
                <option value="left">This window on the left</option>
                <option value="right">This window on the right</option>
              </select>
              <p className="text-sm text-white/60">Save puts this window on that half and tries to move the Grok Bot window to the other half.</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="startup">Launch when Windows starts</Label>
              <Switch id="startup" checked={draft.launchAtStartup} onCheckedChange={(checked) => void save({ ...draft, launchAtStartup: checked })} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-[10px] tracking-[0.22em] text-white/45 uppercase">Installed</p>
                <p className="font-display text-2xl leading-none">{appVersion || "1.0.5"}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                disabled={checking}
                onClick={() => {
                  setChecking(true);
                  void bridge.checkForUpdates().then((status) => {
                    setUpdateNote(status.phase === "ready" ? "Update ready. Restart to install." : status.message);
                    setChecking(false);
                  });
                }}
              >
                {checking ? "Checking…" : "Check for updates"}
              </Button>
            </div>
            {updateNote ? <p className="text-sm text-white/75">{updateNote}</p> : null}
            <div className="flex flex-wrap gap-2">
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
          </SettingsPanel>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingsPanel({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <section className="settings-panel">
      <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">{eyebrow}</p>
      <h3 className="font-display mt-1 text-xl text-[#f4f7fb]">{title}</h3>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function ShotChat({
  messages,
  draft,
  phase,
  name,
}: {
  messages: ChatLine[];
  draft: string;
  phase: Phase;
  name: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, draft, phase]);
  return (
    <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4" data-testid="transcript">
      {messages.length === 0 && !draft ? (
        <p className="px-2 py-8 text-center text-sm leading-6 text-white/50">
          Say a name, or “transfer to Homer”. “end call”, “hang up”, “end the call”, “goodbye”, or “that's all” hangs up.
        </p>
      ) : null}
      {messages.map((message, index) => (
        <div key={`${message.role}-${index}`} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
          <article
            className={`bubble-in max-w-[min(100%,34rem)] rounded-2xl px-4 py-3 text-[15px] leading-6 break-words whitespace-pre-wrap ${
              message.role === "user" ? "bg-[var(--accent)]/15" : "border border-[var(--accent)]/40 bg-black/30"
            }`}
          >
            <p className="mb-1 text-[10px] tracking-[0.22em] text-white/45 uppercase">{message.role === "user" ? "Jamie" : name}</p>
            {message.content}
          </article>
        </div>
      ))}
      {draft || phase === "thinking" ? (
        <article className="max-w-[min(100%,34rem)] rounded-2xl border border-[var(--accent)]/40 bg-black/30 px-4 py-3 text-[15px] leading-6 break-words whitespace-pre-wrap">
          {draft}
          <span className="stream-caret" />
        </article>
      ) : null}
    </div>
  );
}

function BotPicker({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (bot: DeskBot) => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const bots = BOTS.filter((bot) => {
    if (!needle) return true;
    return [bot.name, bot.wakePhrase, ...bot.aliases].some((value) => value.toLowerCase().includes(needle));
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="settings-sheet" style={{ ["--accent" as string]: "#3ddcff" }}>
        <p className="text-[10px] tracking-[0.34em] text-[var(--accent)] uppercase">Switch</p>
        <DialogTitle className="mt-1">Choose a bot</DialogTitle>
        <DialogDescription>Same transfer as saying the name: hang up, open that chat, press Call.</DialogDescription>
        <div className="mt-4 space-y-3">
          <Input value={query} placeholder="Search" aria-label="Search bots" onChange={(event) => setQuery(event.target.value)} />
          <div className="max-h-[50dvh] space-y-2 overflow-y-auto">
            {bots.map((bot) => (
              <button
                key={bot.id}
                type="button"
                data-testid={`pick-${bot.id}`}
                className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-left hover:bg-white/10"
                onClick={() => onPick(bot)}
              >
                <img src={faceFor(bot)} alt="" className="h-10 w-10 rounded-full object-cover" />
                <span>
                  <span className="block text-sm text-white">{bot.name}</span>
                  <span className="block text-xs text-white/50">{bot.wakePhrase}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

