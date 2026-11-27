import { useEffect, useState } from "react";
import { getBridge } from "./bridge";
import { parseCharacter } from "../core/characters";
import { activeCharacter } from "../core/characters";
import { parseSettings } from "../core/settings";
import type { Character, Settings } from "../core/types";
import leaderJson from "../../public/characters/supreme-leader.json";
import { Onboarding } from "./components/Onboarding";
import { LiveStation, ShotStation } from "./components/Station";

const bundled = parseCharacter(leaderJson, "supreme-leader.json");

export function App() {
  const shot = new URLSearchParams(window.location.search).get("shot");
  if (shot === "idle" || shot === "listening" || shot === "talking") {
    return <ShotStation character={bundled} shot={shot} />;
  }
  return <Boot />;
}

function Boot() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [character, setCharacter] = useState<Character | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const bridge = getBridge();
    void bridge.getSettings().then((loaded) => setSettings(parseSettings(loaded)));
    void bridge.listCharacters().then((registry) => {
      const active = activeCharacter(registry.characters);
      if (!active) {
        setProblem(registry.errors[0]?.message ?? "No character is enabled. Add a character file and turn enabled on.");
        setCharacter(null);
        return;
      }
      setCharacter(active);
      if (registry.errors.length) setProblem(registry.errors.map((error) => error.message).join(" "));
    });
  }, []);

  if (!settings || (!character && !problem)) {
    return (
      <main className="desk grid min-h-dvh place-items-center">
        <p className="text-xs tracking-[0.42em] text-[var(--accent)] uppercase">Jarvis Desk</p>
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
    return <Onboarding character={character} settings={settings} onDone={setSettings} />;
  }

  return (
    <>
      {problem ? <p className="sr-only">{problem}</p> : null}
      <LiveStation character={character} settings={settings} onSettings={setSettings} />
    </>
  );
}
