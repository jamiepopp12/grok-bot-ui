import { useEffect, useRef, useState } from "react";
import { POPP_BOT_ID } from "../../bots/handoff";
import { BOTS } from "../../bots/map";
import type { Character, Settings } from "../../core/types";
import { APP_VISIBLE_NAME } from "../../secretary/chrome";
import { getBridge } from "../bridge";
import { EmotePlayer } from "../emotes/EmotePlayer";
import { popbotLibrary } from "../emotes/library";
import { emoteForPose, FUN_EMOTE_MS, pickFunEmote, resolveClip, resolveClipById } from "../emotes/manifest";
import { monogramUrl } from "../monogram";
import { PORTRAITS } from "../portraits";
import { useSecretary } from "../useSecretary";
import { EmotePicker } from "./EmotePicker";
import { SettingsDialog } from "./SettingsDialog";

export function SecretaryOverlay({
  character,
  settings,
  onSettings,
}: {
  character: Character;
  settings: Settings;
  onSettings: (settings: Settings) => void;
}) {
  const bridge = getBridge();
  const desk = useSecretary(settings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [focusKey, setFocusKey] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextAt, setContextAt] = useState<{ x: number; y: number } | null>(null);
  const [emotesOpen, setEmotesOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [version, setVersion] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const bot = BOTS.find((item) => item.id === desk.state.botId) ?? BOTS[0];
  const name = bot?.name ?? "Popp Bot";
  const accent = bot?.accent || character.accent;
  const library = popbotLibrary();
  const liveId = emoteForPose(desk.state.pose);
  const popbotClip = picked
    ? resolveClipById(library.manifest, picked, library.urls)
    : resolveClip(library.manifest, liveId, library.urls);
  const portrait = bot ? (PORTRAITS[bot.id] ?? monogramUrl(name, accent)) : "";
  const caption = desk.state.botId === POPP_BOT_ID ? APP_VISIBLE_NAME : name;
  const poseLabel =
    desk.state.pose === "talking" ? "Talking" : desk.state.pose === "listening" ? "Listening" : desk.state.pose === "connecting" ? "Connecting" : "Idle";

  useEffect(() => {
    document.title = APP_VISIBLE_NAME;
    document.documentElement.dataset.overlay = "panel";
    void bridge.appVersion().then(setVersion);
  }, [bridge]);

  useEffect(() => {
    void bridge.setAlwaysOnTop(settings.alwaysOnTop);
  }, [bridge, settings.alwaysOnTop]);

  useEffect(() => {
    if (!picked) return;
    const clip = library.manifest.clips.find((item) => item.id === picked);
    const timer = window.setTimeout(() => setPicked(null), (clip?.durationMs ?? 4000) + 240);
    return () => window.clearTimeout(timer);
  }, [library.manifest.clips, picked]);

  useEffect(() => {
    if (!settings.funEmotes) return;
    const timer = window.setInterval(() => {
      if (desk.state.pose !== "idle") return;
      const fun = pickFunEmote(library.manifest.clips);
      if (fun) setPicked(fun.id);
    }, FUN_EMOTE_MS);
    return () => window.clearInterval(timer);
  }, [desk.state.pose, library.manifest.clips, settings.funEmotes]);

  useEffect(() => {
    const openSettings = () => {
      setFocusKey(false);
      setSettingsOpen(true);
      setMenuOpen(false);
    };
    const openKey = () => {
      setFocusKey(true);
      setSettingsOpen(true);
      setMenuOpen(false);
    };
    const openEmotes = () => {
      setEmotesOpen(true);
      setMenuOpen(false);
    };
    const openAbout = () => {
      setAboutOpen(true);
      setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        openSettings();
      }
    };
    window.addEventListener("keydown", onKey);
    const stops = [
      bridge.onTraySettings(openSettings),
      bridge.onTrayKey(openKey),
      bridge.onTrayEmotes(openEmotes),
      bridge.onTrayAbout(openAbout),
      bridge.onTrayPatch((partial) => onSettings({ ...settingsRef.current, ...partial })),
    ];
    return () => {
      window.removeEventListener("keydown", onKey);
      for (const stop of stops) stop();
    };
  }, [bridge]);

  async function patch(partial: Partial<Settings>) {
    const next = { ...settings, ...partial };
    onSettings(next);
    await bridge.saveSettings(next);
    if (partial.alwaysOnTop !== undefined) await bridge.setAlwaysOnTop(next.alwaysOnTop);
    if (partial.launchAtStartup !== undefined) await bridge.setLaunchAtStartup(next.launchAtStartup);
    await bridge.syncTray();
  }

  const closeMenus = () => {
    setMenuOpen(false);
    setContextAt(null);
  };

  return (
    <main
      className="popbot-shell"
      data-pose={desk.state.pose}
      data-phase={desk.state.phase}
      style={{ ["--accent" as string]: accent, ["--accent-2" as string]: bot?.accentSecondary || character.accentSecondary }}
    >
      <header className="popbot-titlebar">
        <button
          type="button"
          className="popbot-menu-btn"
          aria-label="Menu"
          aria-expanded={menuOpen}
          data-testid="app-menu"
          onClick={() => {
            setContextAt(null);
            setMenuOpen((open) => !open);
          }}
        >
          <span />
          <span />
          <span />
        </button>
        <div className="popbot-drag">
          <p className="popbot-word">{APP_VISIBLE_NAME}</p>
          <p className="popbot-live">
            {poseLabel}
            {desk.state.hangupIn != null ? ` · ${desk.state.hangupIn}s` : ""}
          </p>
        </div>
        <div className="popbot-window-controls">
          <button type="button" aria-label="Minimize" data-testid="minimize" onClick={() => void bridge.windowControl("minimize")}>
            –
          </button>
          <button type="button" aria-label="Maximize" data-testid="maximize" onClick={() => void bridge.windowControl("maximize")}>
            □
          </button>
          <button type="button" className="is-close" aria-label="Close" data-testid="close-window" onClick={() => void bridge.windowControl("close")}>
            ×
          </button>
        </div>
      </header>
      {menuOpen ? (
        <AppMenu
          settings={settings}
          onSettings={() => {
            setFocusKey(false);
            setSettingsOpen(true);
            setMenuOpen(false);
          }}
          onKey={() => {
            setFocusKey(true);
            setSettingsOpen(true);
            setMenuOpen(false);
          }}
          onEmotes={() => {
            setEmotesOpen(true);
            setMenuOpen(false);
          }}
          onAbout={() => {
            setAboutOpen(true);
            setMenuOpen(false);
          }}
          onPatch={(partial) => void patch(partial)}
          onQuit={() => void bridge.quit()}
        />
      ) : null}
      <section className="popbot-stage" onClick={closeMenus}>
        <div
          className="secretary-stage"
          onContextMenu={(event) => {
            event.preventDefault();
            setMenuOpen(false);
            const width = 300;
            const height = 360;
            const x = Math.max(12, Math.min(event.clientX, window.innerWidth - width - 12));
            const maxY = Math.min(window.innerHeight - height - 12, window.innerHeight - height - 150);
            const y = Math.max(64, Math.min(event.clientY, maxY));
            setContextAt({ x, y });
          }}
        >
          {desk.state.botId === POPP_BOT_ID ? (
            <EmotePlayer clip={popbotClip} label={APP_VISIBLE_NAME} onEnded={() => setPicked(null)} />
          ) : (
            <img className={`secretary-portrait is-${desk.state.pose}`} src={portrait} alt="" />
          )}
        </div>
        <h1>{caption}</h1>
        {desk.note ? <p className="popbot-note">{desk.note}</p> : null}
        {!desk.micReady ? <p className="popbot-note">The microphone is not available.</p> : null}
      </section>
      {contextAt ? (
        <div className="popbot-menu is-context" style={{ left: contextAt.x, top: contextAt.y }} role="menu" data-testid="avatar-menu">
          <MenuList
            settings={settings}
            onSettings={() => {
              setFocusKey(false);
              setSettingsOpen(true);
              setContextAt(null);
            }}
            onKey={() => {
              setFocusKey(true);
              setSettingsOpen(true);
              setContextAt(null);
            }}
            onEmotes={() => {
              setEmotesOpen(true);
              setContextAt(null);
            }}
            onAbout={() => {
              setAboutOpen(true);
              setContextAt(null);
            }}
            onPatch={(partial) => {
              void patch(partial);
              setContextAt(null);
            }}
            onQuit={() => void bridge.quit()}
          />
        </div>
      ) : null}
      {emotesOpen ? (
        <EmotePicker
          clips={library.manifest.clips}
          urls={library.urls}
          poster={popbotClip.poster}
          onPick={(id) => {
            setPicked(id);
            setEmotesOpen(false);
          }}
          onClose={() => setEmotesOpen(false)}
        />
      ) : null}
      {aboutOpen ? (
        <div className="popbot-sheet is-about" role="dialog" aria-label="About" data-testid="about">
          <p className="popbot-kicker">About</p>
          <h2>{APP_VISIBLE_NAME}</h2>
          <p>Version {version || "2.3.0"}</p>
          <p className="popbot-note">PopBot listens and drives voice calls in the Grok Bot app. This window does not speak.</p>
          <button type="button" className="popbot-action" onClick={() => setAboutOpen(false)}>
            Close
          </button>
        </div>
      ) : null}
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={(open) => {
          setSettingsOpen(open);
          if (!open) setFocusKey(false);
        }}
        character={character}
        settings={settings}
        onSettings={onSettings}
        onChanged={() => undefined}
        onClear={() => undefined}
        onTestVoice={() => undefined}
        focusKey={focusKey}
      />
    </main>
  );
}

function AppMenu(props: MenuProps) {
  return (
    <nav className="popbot-menu" role="menu" data-testid="app-menu-panel">
      <MenuList {...props} />
    </nav>
  );
}

interface MenuProps {
  settings: Settings;
  onSettings: () => void;
  onKey: () => void;
  onEmotes: () => void;
  onAbout: () => void;
  onPatch: (partial: Partial<Settings>) => void;
  onQuit: () => void;
}

function MenuList({ settings, onSettings, onKey, onEmotes, onAbout, onPatch, onQuit }: MenuProps) {
  return (
    <>
      <button type="button" role="menuitem" onClick={onSettings}>
        Settings
      </button>
      <button type="button" role="menuitem" data-testid="menu-key" onClick={onKey}>
        xAI key
      </button>
      <button type="button" role="menuitem" data-testid="menu-emotes" onClick={onEmotes}>
        Emotes
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.alwaysOnTop} onClick={() => onPatch({ alwaysOnTop: !settings.alwaysOnTop })}>
        Always on top
        <i>{settings.alwaysOnTop ? "On" : "Off"}</i>
      </button>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={settings.launchAtStartup}
        onClick={() => onPatch({ launchAtStartup: !settings.launchAtStartup })}
      >
        Start with Windows
        <i>{settings.launchAtStartup ? "On" : "Off"}</i>
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.funEmotes} onClick={() => onPatch({ funEmotes: !settings.funEmotes })}>
        Random fun emote while idle
        <i>{settings.funEmotes ? "On" : "Off"}</i>
      </button>
      <button type="button" role="menuitem" data-testid="menu-about" onClick={onAbout}>
        About
      </button>
      <button type="button" role="menuitem" className="is-quit" onClick={onQuit}>
        Quit
      </button>
    </>
  );
}
