import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { POPP_BOT_ID } from "../../bots/handoff";
import { BOTS } from "../../bots/map";
import type { Character, Settings } from "../../core/types";
import { APP_VISIBLE_NAME } from "../../secretary/chrome";
import { Emblem } from "./Emblem";
import { getBridge } from "../bridge";
import { EmotePlayer } from "../emotes/EmotePlayer";
import { popbotLibrary } from "../emotes/library";
import { FUN_EMOTE_MS, pickFunEmote, resolveClip, resolveClipById } from "../emotes/manifest";
import { transferredAvatar } from "../../secretary/avatar";
import { bodyEmote, faceForCall, gateReaction, landingClip, stepMicHype, type MicHypeState } from "../../secretary/call-emote";
import { localIntent } from "../../secretary/intent";
import { deskPresence } from "../../secretary/call-signals";
import { dozeDue } from "../../secretary/doze";
import { monogramUrl } from "../monogram";
import { PORTRAITS } from "../portraits";
import sideSleepUrl from "../../../assets/popbot/side-sleep.mp4";
import { useSecretary } from "../useSecretary";
import { EmotePicker } from "./EmotePicker";
import { ScanDialog } from "./ScanDialog";
import { StatusPill } from "./StatusPill";
import { MIC_BAR_COUNT, micBarHeights } from "../../secretary/mic-wave";
import { initialMotion, motionMode, stepMotion, type MotionState } from "../avatar-motion";
import { funnyFromLine } from "../../secretary/funny";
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
  const [scansOpen, setScansOpen] = useState(false);
  const [focusKey, setFocusKey] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextAt, setContextAt] = useState<{ x: number; y: number } | null>(null);
  const [emotesOpen, setEmotesOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [version, setVersion] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [asleep, setAsleep] = useState(false);
  const [wakeClip, setWakeClip] = useState(false);
  const [popping, setPopping] = useState(false);
  const activityRef = useRef(Date.now());
  const asleepRef = useRef(false);
  const heardMark = useRef(0);
  const botMark = useRef(desk.state.botId);
  const faceMark = useRef("");
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const bot = BOTS.find((item) => item.id === desk.state.botId) ?? BOTS[0];
  const name = bot?.name ?? "Popp Bot";
  const accent = bot?.accent || character.accent;
  const library = popbotLibrary();
  const [reaction, setReaction] = useState<{ clips: string[]; index: number; fly: boolean } | null>(null);
  const reactionAt = useRef<number | null>(null);
  const phaseWas = useRef(desk.state.phase);
  const hypeRef = useRef<MicHypeState>({ since: null, previous: 0 });
  const heardReaction = useRef("");
  const reactionFace = reaction?.clips[reaction.index] ?? null;
  const face = reactionFace
    ? reactionFace
    : wakeClip
    ? "wave"
    : picked && !asleep
      ? picked
      : faceForCall({
          phase: desk.state.phase,
          connecting: desk.state.pose === "connecting",
          grokTalking: desk.callTalking,
          micTalking: desk.micLive,
          line: "",
          dozing: asleep || (desk.resting && desk.state.phase !== "calling" && desk.state.phase !== "waking"),
        });
  const popbotClipRaw = picked && !asleep && !wakeClip && !reaction
    ? resolveClipById(library.manifest, picked, library.urls)
    : resolveClip(library.manifest, bodyEmote(face), library.urls);
  const popbotClip = reaction ? { ...popbotClipRaw, loop: false } : popbotClipRaw;
  const avatar = transferredAvatar(desk.state.botId, PORTRAITS, PORTRAITS[POPP_BOT_ID] ?? monogramUrl(name, accent));
  const portrait = avatar.src;
  const resting = asleep || (desk.resting && desk.state.phase !== "calling" && desk.state.phase !== "waking");
  const [heardLabel, setHeardLabel] = useState<string | null>(null);
  const [connectingForSec, setConnectingForSec] = useState(0);
  const connectStart = useRef(0);
  const ringRef = useRef<HTMLDivElement>(null);
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const motionRef = useRef<MotionState>(initialMotion(1100, 700, 480, 640));
  const [motion, setMotion] = useState(motionRef.current);
  const saver = false;
  const smoothed = useRef(0);
  const funnyUntil = useRef(0);
  const demo = typeof location !== "undefined" ? new URLSearchParams(location.hash.replace(/^#/, "")).get("demo") : null;
  const statusMark = useRef("");
  const basePresence = deskPresence({
    phase: desk.state.phase,
    call: desk.callState,
    resting,
    botName: name,
    heard: null,
    connectingForSec,
  });
  const presence = heardLabel
    ? deskPresence({ phase: desk.state.phase, call: desk.callState, resting, botName: name, heard: heardLabel, connectingForSec })
    : basePresence;

  useEffect(() => {
    if (!desk.command) return;
    setHeardLabel(desk.command.text);
    const timer = window.setTimeout(() => setHeardLabel(null), 2000);
    return () => window.clearTimeout(timer);
  }, [desk.command]);

  useEffect(() => {
    if (basePresence.id !== "connecting") {
      connectStart.current = 0;
      setConnectingForSec(0);
      return;
    }
    if (!connectStart.current) connectStart.current = Date.now();
    const timer = window.setInterval(() => {
      setConnectingForSec(Math.floor((Date.now() - connectStart.current) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [basePresence.id]);

  useEffect(() => {
    const key = `${presence.id}:${presence.label}`;
    if (statusMark.current === key) return;
    statusMark.current = key;
    bridge.deskLog(`status ${presence.id} ${presence.label}`);
  }, [bridge, presence.id, presence.label]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const node = ringRef.current;
      if (node) {
        const target = desk.micReady ? Math.max(0, Math.min(1, desk.levelRef.current)) : desk.callTalking ? 0.7 : 0;
        smoothed.current += (target - smoothed.current) * 0.18;
        node.style.setProperty("--mic", smoothed.current.toFixed(3));
        node.dataset.listening = desk.micLive ? "true" : "false";
        if (desk.state.botId === POPP_BOT_ID && desk.state.phase === "calling" && !desk.state.actions.length) {
          const hype = stepMicHype(hypeRef.current, desk.levelRef.current, Date.now());
          hypeRef.current = hype.state;
          if (hype.clip && reactionAt.current != null && Date.now() - reactionAt.current < (settingsRef.current.reactionCooldownSec ?? 18) * 1000) {
            hypeRef.current = { since: null, previous: desk.levelRef.current };
          } else if (hype.clip) {
            reactionAt.current = Date.now();
            setReaction({ clips: [hype.clip], index: 0, fly: false });
            bridge.deskLog(`reaction ${hype.clip}`);
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [desk.levelRef, desk.micReady]);

  useEffect(() => {
    if (funnyFromLine(desk.heardLine) || demo === "laugh") funnyUntil.current = Date.now() + 2400;
  }, [demo, desk.heardLine]);

  useEffect(() => {
    let frame = 0;
    let painted = 0;
    const tick = (now: number) => {
      const funny = Date.now() < funnyUntil.current || demo === "laugh";
      const mode = demo === "settle" || demo === "listen" || demo === "talk" || demo === "mute" || demo === "walk" ? "settle" : demo === "sleep" ? "yawn" : demo === "wake" ? "hop" : demo === "transfer" ? "slide" : motionMode({
        roam: settings.roamAvatar,
        pinned: settings.roamPinned,
        saver,
        phase: desk.state.phase,
        listening: desk.micLive,
        talking: desk.callTalking,
        funny,
        waking: wakeClip || desk.state.phase === "waking",
        sleeping: asleep || presence.id === "sleeping",
        reactionFly: reaction?.fly === true,
      });
      const current = motionRef.current;
      if (current.mode !== mode) {
        current.mode = mode;
        current.started = now;
      }
      const stage = ringRef.current?.offsetParent instanceof HTMLElement ? ringRef.current.offsetParent : null;
      const width = stage?.clientWidth || window.innerWidth || 1100;
      const height = stage?.clientHeight || window.innerHeight || 700;
      const fittedH = Math.round(Math.min(height * 0.86, width * 0.72, 760));
      const fittedW = Math.round(fittedH * (240 / 320));
      motionRef.current = stepMotion(current, now, width, height, fittedW, fittedH);
      const jamieTalking = (desk.micLive || demo === "listen") && !(desk.muted || demo === "mute");
      const micLevel = jamieTalking ? (demo === "listen" ? 0.62 : Math.max(desk.levelRef.current, 0.2)) : 0;
      const node = ringRef.current;
      if (node) {
        node.style.width = `${fittedW}px`;
        node.style.height = `${fittedH}px`;
        node.style.left = `${motionRef.current.x}px`;
        node.style.top = `${motionRef.current.y}px`;
        node.style.transform = "none";
        node.dataset.motion = motionRef.current.mode;
      }
      const heights = micBarHeights(micLevel, now, jamieTalking);
      heights.forEach((height, index) => {
        const bar = barRefs.current[index];
        if (bar) bar.style.height = `${height.toFixed(1)}px`;
      });
      if (now - painted > 240) {
        painted = now;
        setMotion({ ...motionRef.current });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [asleep, demo, desk.callTalking, desk.micLive, desk.muted, desk.state.phase, presence.id, reaction?.fly, saver, settings.roamAvatar, settings.roamPinned, wakeClip]);

  useEffect(() => {
    document.title = APP_VISIBLE_NAME;
    document.documentElement.dataset.overlay = "panel";
    void bridge.appVersion().then(setVersion);
  }, [bridge]);

  useEffect(() => {
    void bridge.setAlwaysOnTop(settings.alwaysOnTop);
  }, [bridge, settings.alwaysOnTop]);

  useEffect(() => {
    const covered = desk.state.phase === "waking" || desk.state.phase === "calling" || desk.state.phase === "transferring" || desk.state.phase === "hanging-up";
    void bridge.setCallCover(covered && settings.stayAboveGrok);
  }, [bridge, desk.state.phase, settings.stayAboveGrok]);

  useEffect(() => {
    if (!picked) return;
    const clip = library.manifest.clips.find((item) => item.id === picked);
    const timer = window.setTimeout(() => setPicked(null), (clip?.durationMs ?? 4000) + 240);
    return () => window.clearTimeout(timer);
  }, [library.manifest.clips, picked]);

  useEffect(() => {
    if (faceMark.current === face) return;
    faceMark.current = face;
    bridge.deskLog(`emote ${face}`);
  }, [bridge, face]);

  useEffect(() => {
    if (botMark.current === desk.state.botId) return;
    botMark.current = desk.state.botId;
    setPopping(true);
    bridge.deskLog(`avatar ${desk.state.botId} ${avatar.source}`);
    const timer = window.setTimeout(() => setPopping(false), 480);
    return () => window.clearTimeout(timer);
  }, [avatar.source, bridge, desk.state.botId]);

  useEffect(() => {
    if (!wakeClip) return;
    const timer = window.setTimeout(() => setWakeClip(false), 1800);
    return () => window.clearTimeout(timer);
  }, [wakeClip]);

  useEffect(() => {
    if (desk.heard === heardMark.current) return;
    heardMark.current = desk.heard;
    activityRef.current = Date.now();
    if (!asleepRef.current) return;
    asleepRef.current = false;
    setAsleep(false);
    setWakeClip(true);
    bridge.deskLog("doze wake");
  }, [bridge, desk.heard]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const phase = desk.state.phase;
      const mic = desk.levelRef.current > 0.08 || desk.micLive;
      if (phase !== "idle" || mic) {
        activityRef.current = Date.now();
        if (asleepRef.current) {
          asleepRef.current = false;
          setAsleep(false);
          setWakeClip(true);
          bridge.deskLog("doze wake");
        }
        return;
      }
      if (dozeDue(activityRef.current, Date.now(), settings.dozeAfterSec, phase) && !asleepRef.current) {
        asleepRef.current = true;
        setAsleep(true);
        bridge.deskLog("doze asleep");
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [desk.levelRef, desk.micLive, desk.state.phase, settings.dozeAfterSec]);

  useEffect(() => {
    const line = desk.heardLine.trim();
    if (!line || line === heardReaction.current || desk.state.botId !== POPP_BOT_ID) return;
    heardReaction.current = line;
    const intent = localIntent(line);
    const gated = gateReaction({
      line,
      source: "jamie",
      intent: intent.type === "transfer" || intent.type === "hangup" ? intent.type : "none",
      now: Date.now(),
      lastAt: reactionAt.current,
      cooldownSec: settingsRef.current.reactionCooldownSec ?? 18,
    });
    reactionAt.current = gated.lastAt;
    if (!gated.reaction) return;
    setReaction({ clips: gated.reaction.clips, index: 0, fly: gated.reaction.fly });
    bridge.deskLog(`reaction ${gated.reaction.clips.join(" ")}`);
  }, [bridge, desk.heardLine, desk.state.botId]);

  useEffect(() => {
    const previous = phaseWas.current;
    phaseWas.current = desk.state.phase;
    if (desk.state.botId !== POPP_BOT_ID) return;
    const landing = landingClip(previous, desk.state.phase);
    if (!landing) return;
    setReaction({ clips: [landing], index: 0, fly: false });
    bridge.deskLog(`reaction ${landing}`);
  }, [bridge, desk.state.botId, desk.state.phase]);

  useEffect(() => {
    if (!settings.funEmotes || asleep) return;
    const timer = window.setInterval(() => {
      if (desk.state.pose !== "idle") return;
      const fun = pickFunEmote(library.manifest.clips);
      if (fun) setPicked(fun.id);
    }, FUN_EMOTE_MS);
    return () => window.clearInterval(timer);
  }, [asleep, desk.state.pose, library.manifest.clips, settings.funEmotes]);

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
    const openScans = () => {
      setScansOpen(true);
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
      bridge.onTrayScans(openScans),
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

  const menuOpenedAt = useRef(0);
  const closeMenus = () => {
    if (Date.now() - menuOpenedAt.current < 400) return;
    setMenuOpen(false);
    setContextAt(null);
  };

  return (
    <main
      className="popbot-shell"
      data-pose={desk.state.pose}
      data-phase={desk.state.phase}
      data-emote={face}
      data-doze={asleep ? "asleep" : "awake"}
      data-avatar={desk.state.botId}
      data-roam={settings.roamAvatar && !settings.roamPinned && !saver ? "on" : "off"}
      data-sleep={desk.state.botId === POPP_BOT_ID && demo !== "other" && (desk.muted || demo === "mute") ? "side" : "off"}
      onPointerDown={() => {
        activityRef.current = Date.now();
        if (!asleepRef.current) return;
        asleepRef.current = false;
        setAsleep(false);
        setWakeClip(true);
        bridge.deskLog("doze wake");
      }}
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
        <div
          className="popbot-drag"
          onContextMenu={(event) => {
            event.preventDefault();
          }}
        >
          <Emblem className="popp-portrait-mark" />
          <p className="popbot-word">{APP_VISIBLE_NAME}</p>
        </div>
        <div
          className="popbot-mic-control"
          data-testid="mic-wave"
          data-talking={desk.micLive || demo === "listen" ? "true" : "false"}
          data-muted={desk.muted || demo === "mute" ? "true" : "false"}
          onPointerDown={() => void bridge.setPointerPassthrough(false)}
        >
          <span className="mic-bars" aria-hidden="true">
            {Array.from({ length: MIC_BAR_COUNT }, (_, index) => (
              <span
                key={index}
                ref={(node) => {
                  barRefs.current[index] = node;
                }}
              />
            ))}
          </span>
          <button
            type="button"
            className={`popbot-mute${desk.muted || demo === "mute" ? " is-muted" : ""}`}
            data-testid="mute"
            data-state={desk.muted || demo === "mute" ? "muted" : "open"}
            aria-pressed={desk.muted || demo === "mute"}
            aria-label={desk.muted || demo === "mute" ? "Unmute" : "Mute"}
            title={desk.muted || demo === "mute" ? "Unmute" : "Mute"}
            onClick={() => desk.pressMute("toggle")}
          >
            {desk.muted || demo === "mute" ? <MutedMicIcon /> : <OpenMicIcon />}
          </button>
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
      {desk.note ? <p className="popbot-error-pill" data-testid="transfer-error">{desk.note}</p> : null}
      <section className="popbot-stage" onClick={closeMenus}>
        {desk.state.botId === POPP_BOT_ID && demo !== "other" && (desk.muted || demo === "mute") ? (
          <div className="popbot-side-sleep" data-frame="none" data-testid="avatar-popp" data-pose="side-sleep" data-media="video">
            <video src={sideSleepUrl} autoPlay loop muted playsInline data-testid="side-sleep-video" aria-label={APP_VISIBLE_NAME} />
          </div>
        ) : desk.state.botId === POPP_BOT_ID && demo !== "other" ? (
          <div
            className="popbot-avatar-wrap"
            ref={ringRef}
            data-listening={desk.micLive || demo === "listen" ? "true" : "false"}
            data-talking={desk.callTalking || demo === "talk" ? "true" : "false"}
            data-presence={presence.id}
            data-motion={motion.mode}
            data-frame="none"
            data-testid="avatar-popp"
            style={{ left: motion.x, top: motion.y }}
            onPointerEnter={() => void bridge.setPointerPassthrough(false)}
            onPointerLeave={() => void bridge.setPointerPassthrough(false)}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              menuOpenedAt.current = Date.now();
              setMenuOpen(false);
              const width = 300;
              const height = 360;
              const x = Math.max(12, Math.min(event.clientX, window.innerWidth - width - 12));
              const maxY = Math.min(window.innerHeight - height - 12, window.innerHeight - height - 150);
              const y = Math.max(64, Math.min(event.clientY, maxY));
              setContextAt({ x, y });
            }}
          >
            <div className="popbot-mic-ring" aria-hidden="true" />
            <div className="secretary-stage">
              <EmotePlayer clip={popbotClip} label={APP_VISIBLE_NAME} volume={settings.voiceVolume} onEnded={() => {
                setReaction((current) => {
                  if (!current) return null;
                  if (current.index + 1 < current.clips.length) return { ...current, index: current.index + 1 };
                  return null;
                });
                setPicked(null);
              }} />
            </div>
          </div>
        ) : (
          <div className="popbot-gif-stage" data-frame="gold" data-testid="avatar-other" data-bot={demo === "other" ? "homer" : desk.state.botId}>
            <img className={`secretary-portrait is-framed${popping ? " is-pop" : ""}`} src={demo === "other" ? PORTRAITS.homer : portrait} alt={name} />
          </div>
        )}
        <StatusPill id={presence.id} label={presence.label} />
      </section>
      {menuOpen || contextAt || emotesOpen || aboutOpen
        ? createPortal(
            <div className="popbot-overlay-root">
              {emotesOpen || aboutOpen ? (
                <button
                  type="button"
                  className="popbot-backdrop"
                  aria-label="Close"
                  onClick={() => {
                    setEmotesOpen(false);
                    setAboutOpen(false);
                  }}
                />
              ) : null}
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
                  onScans={() => {
                    setScansOpen(true);
                    setMenuOpen(false);
                  }}
                  onPatch={(partial) => void patch(partial)}
                  onQuit={() => void bridge.quit()}
                />
              ) : null}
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
                    onScans={() => {
                      setScansOpen(true);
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
                  <Emblem className="popp-portrait-about" />
                  <p className="popbot-kicker">About</p>
                  <h2>{APP_VISIBLE_NAME}</h2>
                  <p>Version {version || "2.4.2"}</p>
                  <p className="popbot-note">{APP_VISIBLE_NAME} listens and drives voice calls in the Grok Bot app. This window does not speak.</p>
                  <button type="button" className="popbot-action" onClick={() => setAboutOpen(false)}>
                    Close
                  </button>
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
      <ScanDialog open={scansOpen} onOpenChange={setScansOpen} />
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
  onScans: () => void;
  onPatch: (partial: Partial<Settings>) => void;
  onQuit: () => void;
}

function MenuList({ settings, onSettings, onKey, onEmotes, onAbout, onScans, onPatch, onQuit }: MenuProps) {
  return (
    <>
      <button type="button" role="menuitem" onClick={onSettings}>
        <MenuIcon name="settings" />
        <span>Settings</span>
      </button>
      <button type="button" role="menuitem" data-testid="menu-scans" onClick={onScans}>
        <MenuIcon name="scans" />
        <span>Scans</span>
      </button>
      <button type="button" role="menuitem" data-testid="menu-key" onClick={onKey}>
        <MenuIcon name="key" />
        <span>xAI key</span>
      </button>
      <button type="button" role="menuitem" data-testid="menu-emotes" onClick={onEmotes}>
        <MenuIcon name="emotes" />
        <span>Emotes</span>
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.alwaysOnTop} onClick={() => onPatch({ alwaysOnTop: !settings.alwaysOnTop })}>
        <MenuIcon name="pin" />
        <span>Always on top</span>
        <Switch on={settings.alwaysOnTop} />
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.stayAboveGrok} onClick={() => onPatch({ stayAboveGrok: !settings.stayAboveGrok })}>
        <MenuIcon name="pin" />
        <span>Keep Popp Bot above Grok Bot</span>
        <Switch on={settings.stayAboveGrok} />
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.launchAtStartup} onClick={() => onPatch({ launchAtStartup: !settings.launchAtStartup })}>
        <MenuIcon name="windows" />
        <span>Start with Windows</span>
        <Switch on={settings.launchAtStartup} />
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={settings.funEmotes} onClick={() => onPatch({ funEmotes: !settings.funEmotes })}>
        <MenuIcon name="spark" />
        <span>Random fun emote while idle</span>
        <Switch on={settings.funEmotes} />
      </button>
      <button type="button" role="menuitem" data-testid="menu-about" onClick={onAbout}>
        <MenuIcon name="about" />
        <span>About</span>
      </button>
      <button type="button" role="menuitem" className="is-quit" onClick={onQuit}>
        <MenuIcon name="quit" />
        <span>Quit</span>
      </button>
    </>
  );
}

function Switch({ on }: { on: boolean }) {
  return (
    <span className="popbot-switch" data-on={on ? "true" : "false"}>
      <span />
    </span>
  );
}

function MenuIcon({ name }: { name: "settings" | "scans" | "key" | "emotes" | "pin" | "windows" | "spark" | "about" | "quit" }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (name === "settings") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />
      </svg>
    );
  }
  if (name === "scans") {
    return (
      <svg {...common}>
        <circle cx="11" cy="11" r="6" />
        <path d="M16 16l4 4M8 11h6M11 8v6" />
      </svg>
    );
  }
  if (name === "key") {
    return (
      <svg {...common}>
        <circle cx="8" cy="14" r="3.2" />
        <path d="M11 14h10l-2 2M17 14l2-2" />
      </svg>
    );
  }
  if (name === "emotes") {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    );
  }
  if (name === "pin") {
    return (
      <svg {...common}>
        <path d="M9 4h6l-1 6h3l-7 10 1.2-6H8L9 4z" />
      </svg>
    );
  }
  if (name === "windows") {
    return (
      <svg {...common}>
        <rect x="4" y="5" width="16" height="12" rx="1.5" />
        <path d="M4 9h16" />
      </svg>
    );
  }
  if (name === "spark") {
    return (
      <svg {...common}>
        <path d="M12 3l1.4 5.2L18 10l-4.6 1.8L12 17l-1.4-5.2L6 10l4.6-1.8L12 3zM18 15l.6 2 2 .6-2 .6-.6 2-.6-2-2-.6 2-.6.6-2z" />
      </svg>
    );
  }
  if (name === "about") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 11v5M12 8h.01" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function OpenMicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 14.2a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5.2a3 3 0 0 0 3 3Z" />
      <path fill="currentColor" d="M7 11.2a1 1 0 1 1 2 0 3 3 0 0 0 6 0 1 1 0 1 1 2 0 5 5 0 0 1-4 4.9V19h2.2a1 1 0 1 1 0 2H8.8a1 1 0 1 1 0-2H11v-2.9a5 5 0 0 1-4-4.9Z" />
    </svg>
  );
}

function MutedMicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 14.2a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5.2a3 3 0 0 0 3 3Z" />
      <path fill="currentColor" d="M7 11.2a1 1 0 1 1 2 0 3 3 0 0 0 6 0 1 1 0 1 1 2 0 5 5 0 0 1-4 4.9V19h2.2a1 1 0 1 1 0 2H8.8a1 1 0 1 1 0-2H11v-2.9a5 5 0 0 1-4-4.9Z" />
      <path d="M4 4 20 20" stroke="#041018" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M4 4 20 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
