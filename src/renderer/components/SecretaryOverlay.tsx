import { Settings as SettingsIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { POPP_BOT_ID } from "../../bots/handoff";
import { BOTS } from "../../bots/map";
import { APP_VISIBLE_NAME } from "../../secretary/chrome";
import type { Character, Settings } from "../../core/types";
import { getBridge } from "../bridge";
import { monogramUrl } from "../monogram";
import { PORTRAITS } from "../portraits";
import { useSecretary } from "../useSecretary";
import { EmotePlayer } from "../emotes/EmotePlayer";
import { popbotLibrary } from "../emotes/library";
import { emoteForPose, resolveClip } from "../emotes/manifest";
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
  const bot = BOTS.find((item) => item.id === desk.state.botId) ?? BOTS[0];
  const name = bot?.name ?? "Popp Bot";
  const accent = bot?.accent || character.accent;
  const library = popbotLibrary();
  const popbotClip = resolveClip(library.manifest, emoteForPose(desk.state.pose), library.urls);
  const portrait = bot ? (PORTRAITS[bot.id] ?? monogramUrl(name, accent)) : "";
  const caption = desk.state.botId === POPP_BOT_ID ? APP_VISIBLE_NAME : name;
  const poseLabel =
    desk.state.pose === "talking"
      ? "Talking"
      : desk.state.pose === "listening"
        ? "Listening"
        : desk.state.pose === "connecting"
          ? "Connecting"
          : "Idle";

  useEffect(() => {
    document.title = APP_VISIBLE_NAME;
    document.documentElement.dataset.overlay = "panel";
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    const stopTray = bridge.onTraySettings(() => setSettingsOpen(true));
    return () => {
      window.removeEventListener("keydown", onKey);
      stopTray();
    };
  }, [bridge]);

  return (
    <main
      className="desk flex min-h-dvh flex-col"
      data-pose={desk.state.pose}
      data-phase={desk.state.phase}
      style={{ ["--accent" as string]: accent, ["--accent-2" as string]: bot?.accentSecondary || character.accentSecondary }}
    >
      <header className="relative z-10 flex items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <div>
          <p className="text-[11px] tracking-[0.28em] text-[var(--accent)] uppercase">{APP_VISIBLE_NAME}</p>
          <p className="status-light" data-tone={desk.state.phase === "idle" ? "green" : "wake"}>
            <i />
            {poseLabel}
            {desk.state.hangupIn != null ? ` · ${desk.state.hangupIn}s` : ""}
          </p>
        </div>
        <button type="button" className="window-btn window-gear" data-testid="settings" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
          <SettingsIcon className="h-4 w-4" />
        </button>
      </header>
      <section className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 pb-10">
        <div className="secretary-stage">
          {desk.state.botId === POPP_BOT_ID ? (
            <EmotePlayer clip={popbotClip} label={APP_VISIBLE_NAME} />
          ) : (
            <img className={`secretary-portrait is-${desk.state.pose}`} src={portrait} alt="" />
          )}
        </div>
        <h1 className="desk-title font-display mt-4 text-center text-5xl text-[#f4f7fb]">{caption}</h1>
        {desk.note ? <p className="mt-3 max-w-md text-center text-sm text-white/75">{desk.note}</p> : null}
        {!desk.micReady ? <p className="mt-3 text-center text-sm text-white/75">The microphone is not available.</p> : null}
      </section>
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        character={character}
        settings={settings}
        onSettings={onSettings}
        onChanged={() => undefined}
        onClear={() => undefined}
        onTestVoice={() => undefined}
      />
    </main>
  );
}
