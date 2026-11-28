import { Mic, MicOff, Send, Settings as SettingsIcon, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { Character, ChatLine, Phase, Settings } from "../../core/types";
import { getBridge } from "../bridge";
import { useDesk } from "../useDesk";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import type { UpdateStatus } from "../bridge";
import type { DeskBot } from "../../bots/map";
import { monogramUrl } from "../monogram";
import { PORTRAITS } from "../portraits";
import { AvatarStage } from "./AvatarStage";
import { SettingsDialog } from "./SettingsDialog";
import { deskStatus, type StatusTone } from "../status-light";
import leaderAvatar from "../../../assets/characters/supreme-leader/avatar.jpg";

function faceFor(bot: DeskBot): string {
  return PORTRAITS[bot.id] ?? monogramUrl(bot.wakePhrase || bot.name, bot.accent);
}

export function LiveStation({
  character,
  settings,
  onSettings,
}: {
  character: Character;
  settings: Settings;
  onSettings: (settings: Settings) => void;
}) {
  const desk = useDesk(character, settings, onSettings);
  const face = faceFor(desk.activeBot);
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
        bot={desk.activeBot}
        avatarSrc={face}
        exchange={desk.exchange}
        fullscreen={fullscreen}
        status={deskStatus({ micReady: desk.micReady, muted: desk.muted, wakeFlash: desk.wakeFlash })}
        onCall={desk.onCall}
        lineSpeaking={desk.lineSpeaking}
        laughing={desk.laughing}
        wake={desk.wakeFlash}
        success={desk.successCheer}
        asleep={desk.asleep}
        quip={desk.quip}
        hint={desk.hint}
        hangupIn={desk.hangupIn}
        chatOpen={settings.chatOpen}
        onChatOpen={(open) => {
          const next = { ...settings, chatOpen: open };
          onSettings(next);
          void getBridge().saveSettings(next);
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
        onTrainVoice={() => desk.startTraining()}
        keepListening={desk.keepListening}
      />
    </>
  );
}

export function ShotStation({
  character,
  shot,
  chatOpen = true,
}: {
  character: Character;
  shot: "idle" | "listening" | "talking" | "thinking" | "wave" | "laugh" | "salute" | "sleep" | "fly";
  chatOpen?: boolean;
}) {
  const levelRef = { current: shot === "talking" ? 0.72 : shot === "listening" ? 0.4 : 0.12 };
  const phase: Phase = shot === "talking" ? "speaking" : shot === "listening" ? "listening" : shot === "thinking" ? "thinking" : "idle";
  const wake = shot === "wave";
  const asleep = shot === "sleep";
  const quip = shot === "laugh" ? "laugh" : shot === "salute" ? "salute" : "none";
  const messages: ChatLine[] =
    shot === "talking"
      ? [
          { role: "user", content: "What's still open today?" },
          {
            role: "assistant",
            content:
              "Three things are still open, Jamie: the design notes, a grocery run, and that email.",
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
      onCall={false}
      lineSpeaking={shot === "talking"}
      wake={wake}
      asleep={asleep}
      quip={quip}
      chatOpen={chatOpen}
      status={shot === "listening" ? { tone: "wake", label: "Online" } : { tone: "green", label: "Online" }}
      bot={{ id: "popp-bot", name: "Popp Bot", wakePhrase: "Popp Bot", aliases: [], wakeThreshold: 0.84, chatUrl: "", accent: character.accent, accentSecondary: character.accentSecondary, voice: { xaiVoiceId: "leo", xaiSpeed: 0.88, useSpeechTags: false, offlinePitch: 0.9, offlineRate: 0.92, offlineVoiceHints: [] } }}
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
  bot,
  avatarSrc,
  exchange,
  fullscreen,
  status = { tone: "green" as const, label: "Online" },
  onCall = false,
  lineSpeaking = false,
  laughing = false,
  wake = false,
  success = false,
  asleep = false,
  quip = "none" as const,
  hint = null,
  hangupIn = null,
  chatOpen = true,
  onChatOpen,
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
  bot: DeskBot;
  avatarSrc: string;
  exchange: { raw: string; cleaned: string } | null;
  fullscreen: boolean;
  status?: { tone: StatusTone; label: string };
  onCall?: boolean;
  lineSpeaking?: boolean;
  laughing?: boolean;
  wake?: boolean;
  success?: boolean;
  asleep?: boolean;
  quip?: "none" | "laugh" | "salute" | "shrug" | "thumb";
  hint?: string | null;
  hangupIn?: number | null;
  chatOpen?: boolean;
  onChatOpen?: (open: boolean) => void;
  onToggleMute: () => void;
  onSubmit: (text: string) => void;
  onStop: () => void;
  onDismissError: () => void;
  onOpenSettings: () => void;
  onWindow: (action: "minimize" | "close" | "fullscreen") => void;
}) {
  const [text, setText] = useState("");
  const [chatVisible, setChatVisible] = useState(chatOpen);
  useEffect(() => setChatVisible(chatOpen), [chatOpen]);
  const setChat = (open: boolean) => {
    setChatVisible(open);
    onChatOpen?.(open);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "m") {
        event.preventDefault();
        onToggleMute();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onToggleMute]);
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
        <div className="brand-block">
          <p className="text-[11px] tracking-[0.28em] text-[var(--accent)] uppercase">Grok Bot UI</p>
          <p className="mt-1 text-xs text-white/55">Personal station</p>
          <p className="status-light" data-testid="status-light" data-tone={status.tone}>
            <i />
            {status.label}
          </p>
        </div>
        <div className="flex items-start gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={`mic-toggle${muted ? " is-muted" : ""}`}
              onClick={onToggleMute}
              aria-pressed={muted}
              aria-label={muted ? "Unmute" : "Mute"}
              title={muted ? "Unmute (Ctrl+Shift+M)" : "Mute (Ctrl+Shift+M)"}
              data-testid="mute"
            >
              {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            <Button
              variant="ghost"
              size="sm"
              className="desk-pill"
              data-testid="open-grok"
              onClick={() => {
                const bridge = getBridge();
                bridge.deskLog("open grok bot clicked");
                void bridge.openGrokBot();
              }}
            >
              Open Grok Bot
            </Button>
          </div>
          <div className="window-stack">
            <div className="window-controls">
              <button type="button" className="window-btn" data-testid="minimize" aria-label="Minimize" onClick={() => onWindow("minimize")}>
                –
              </button>
              <button type="button" className="window-btn" data-testid="maximize" aria-label={fullscreen ? "Restore" : "Maximize"} onClick={() => onWindow("fullscreen")}>
                {fullscreen ? "❐" : "□"}
              </button>
              <button type="button" className="window-btn window-close" data-testid="close-window" aria-label="Close" onClick={() => onWindow("close")}>
                ×
              </button>
            </div>
            <button type="button" className="window-btn window-gear" data-testid="settings" aria-label="Settings" onClick={onOpenSettings}>
              <SettingsIcon className="h-4 w-4" />
            </button>
          </div>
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

      <section className="desk-stage relative z-10 mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-4 pb-8">
        <h1 className="desk-title font-display text-center text-5xl leading-none text-[#f4f7fb] sm:text-6xl">{bot.name}</h1>
        <div className="avatar-anchor flex w-full flex-col items-center">
          <AvatarStage name={bot.name} src={avatarSrc} botId={bot.id} phase={phase} onCall={onCall} lineSpeaking={lineSpeaking} laughing={laughing} wake={wake} success={success} asleep={asleep} quip={quip} levelRef={levelRef} accent={bot.accent || character.accent} hangupIn={hangupIn} showName={false} />
          <div className="mt-6 flex justify-center">
            <Button type="button" variant="ghost" className="desk-pill" data-testid="show-chat" onClick={() => setChat(!chatVisible)}>
              {chatVisible ? "Hide chat" : "Show chat"}
            </Button>
          </div>
          {chatVisible ? (
            <div className="reply-panel glass mt-6 flex w-full max-w-xl flex-col overflow-hidden rounded-3xl" data-testid="chat-panel">
              <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
                <p className="text-[10px] tracking-[0.22em] text-white/55 uppercase">Chat</p>
                <Button type="button" variant="quiet" size="icon" aria-label="Hide chat" data-testid="hide-chat" onClick={() => setChat(false)}>
                  <X className="h-4 w-4" />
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
              <form
                className="flex items-end gap-2 border-t border-white/10 p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (busy) onStop();
                  else send();
                }}
              >
                <Textarea
                  value={text}
                  rows={1}
                  placeholder={muted ? "The room is muted. Type anyway." : "Type to Popp Bot"}
                  aria-label="Message Popp Bot"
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
          ) : null}
        </div>
        {modelLabel ? (
          <div className="mt-3 w-full max-w-md">
            <div className="h-1 overflow-hidden rounded-full bg-white/10">
              <div className="h-full w-1/2 animate-pulse bg-[var(--accent)]" />
            </div>
            <p className="mt-2 text-center text-xs tracking-wide text-white/50">{modelLabel}</p>
          </div>
        ) : null}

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
        <p className="px-4 py-6 text-center text-sm leading-6 text-white/55">
          Say "Hey Popp Bot" to start. Nothing here yet.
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


