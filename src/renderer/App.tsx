import { useEffect, useState } from "react";
import { getBridge } from "./bridge";
import { parseCharacter } from "../core/characters";
import { activeCharacter } from "../core/characters";
import { parseSettings } from "../core/settings";
import type { Character, Settings } from "../core/types";
import leaderJson from "../../public/characters/popp-bot.json";
import { Onboarding } from "./components/Onboarding";
import { SecretaryOverlay } from "./components/SecretaryOverlay";
import { ShotStation } from "./components/Station";

const bundled = parseCharacter(leaderJson, "popp-bot.json");

export function App() {
  const params = new URLSearchParams(window.location.search);
  const shot = params.get("shot");
  if (shot === "idle" || shot === "listening" || shot === "talking" || shot === "thinking" || shot === "wave" || shot === "laugh" || shot === "salute" || shot === "sleep" || shot === "fly") {
    return <ShotStation character={bundled} shot={shot} chatOpen={params.get("chat") !== "closed"} />;
  }
  return <Boot />;
}

function Boot() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [character, setCharacter] = useState<Character | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const bridge = getBridge();
    document.documentElement.dataset.overlay = "panel";
    void bridge.setOverlayLayout("panel");
    void bridge.setOverlayInteractive(true);
    void bridge.getSettings().then((loaded) => setSettings(parseSettings(loaded)));
    void bridge.listCharacters().then((registry) => {
      const active = activeCharacter(registry.characters) ?? bundled;
      setCharacter(active);
      if (registry.errors.length) setProblem(registry.errors.map((error) => error.message).join(" "));
    }).catch(() => setCharacter(bundled));
  }, []);

  if (!settings || (!character && !problem)) {
    return (
      <main className="desk grid min-h-dvh place-items-center">
        <p className="text-xs tracking-[0.42em] text-[var(--accent)] uppercase">Grok Bot UI</p>
      </main>
    );
  }

  if (!character) {
    return (
      <main className="desk grid min-h-dvh place-items-center px-6 text-center">
        <div>
          <h1 className="font-display text-4xl">No character on duty</h1>
          <p className="mt-3 max-w-md text-white/65">{problem}</p>
        </div>
      </main>
    );
  }

  if (!settings.onboardingComplete) {
    return (
      <div className="secretary-panel">
        <Onboarding character={character} settings={settings} onDone={setSettings} />
      </div>
    );
  }

  return (
    <>
      {problem ? <p className="sr-only">{problem}</p> : null}
      <SecretaryOverlay character={character} settings={settings} onSettings={setSettings} />
    </>
  );
}
