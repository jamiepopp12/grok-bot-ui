import { useEffect, useState } from "react";
import { POPP_BOT_ID } from "../../bots/handoff";
import { BOTS } from "../../bots/map";
import type { Character, Settings } from "../../core/types";
import { figurePhase } from "../../secretary/pose";
import { getBridge } from "../bridge";
import { monogramUrl } from "../monogram";
import { PORTRAITS } from "../portraits";
import { useSecretary } from "../useSecretary";
import { PoppFigure } from "./PoppFigure";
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
  const figure = figurePhase(desk.state.pose);
  const portrait = bot ? (PORTRAITS[bot.id] ?? monogramUrl(name, accent)) : "";

  useEffect(() => {
    document.title = "Popp Bot";
    const float = !settingsOpen;
    document.documentElement.dataset.overlay = float ? "float" : "panel";
    void bridge.setOverlayLayout(float ? "character" : "panel");
    void bridge.setOverlayInteractive(!float);
  }, [bridge, settingsOpen]);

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
    <main className={`secretary${settingsOpen ? " is-interactive" : ""}`} data-pose={desk.state.pose} data-phase={desk.state.phase} style={{ ["--accent" as string]: accent }}>
      <div className="secretary-stage">
        {desk.state.botId === POPP_BOT_ID ? (
          <PoppFigure
            phase={figure.phase}
            onCall={false}
            lineSpeaking={figure.lineSpeaking}
            asleep={false}
            levelRef={desk.levelRef}
          />
        ) : (
          <img className={`secretary-portrait is-${desk.state.pose}`} src={portrait} alt="" />
        )}
        <p className="secretary-name">{name}</p>
        <p className="secretary-pose">
          {desk.state.pose === "talking"
            ? "Talking"
            : desk.state.pose === "listening"
              ? "Listening"
              : desk.state.pose === "connecting"
                ? "Connecting"
                : "Idle"}
          {desk.state.hangupIn != null ? ` · ${desk.state.hangupIn}s` : ""}
        </p>
        {desk.note ? <p className="secretary-note">{desk.note}</p> : null}
        {!desk.micReady ? <p className="secretary-note">The microphone is not available.</p> : null}
      </div>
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
