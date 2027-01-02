import * as React from "react";

export interface RoomTheme {
  id: string;
  label: string;
  wallTop: string;
  wallBottom: string;
  horizon: string;
  gridLine: string;
  gridGlow: string;
  accent: string;
  floorBase: string;
}

export interface RoomStageProps {
  botId: string;
  badgeId: "idle" | "sleeping" | "live" | "muted";
  clip?: string;
  speakingLevel?: number;
  talking?: boolean;
  listening?: boolean;
  children: React.ReactNode;
}

const THEMES: Record<string, RoomTheme> = {
  "popp-bot": {
    id: "popp-bot",
    label: "Popp Bot Grid",
    wallTop: "#040916",
    wallBottom: "#09172e",
    horizon: "#22d3ee",
    gridLine: "#22d3ee",
    gridGlow: "#67e8f9",
    accent: "#f5b942",
    floorBase: "#030813",
  },
  homer: {
    id: "homer",
    label: "Springfield Den",
    wallTop: "#1a1206",
    wallBottom: "#3b2a10",
    horizon: "#fbbf24",
    gridLine: "#2dd4bf",
    gridGlow: "#5eead4",
    accent: "#f59e0b",
    floorBase: "#0a1a1b",
  },
  marge: {
    id: "marge",
    label: "Indigo Lounge",
    wallTop: "#0d0a26",
    wallBottom: "#241a55",
    horizon: "#a78bfa",
    gridLine: "#22d3ee",
    gridGlow: "#67e8f9",
    accent: "#2dd4bf",
    floorBase: "#080620",
  },
  bart: {
    id: "bart",
    label: "Skate Lot",
    wallTop: "#0b1220",
    wallBottom: "#1e293b",
    horizon: "#fb923c",
    gridLine: "#22d3ee",
    gridGlow: "#38bdf8",
    accent: "#f97316",
    floorBase: "#070d18",
  },
  lisa: {
    id: "lisa",
    label: "Midnight Jazz",
    wallTop: "#050b24",
    wallBottom: "#0f2257",
    horizon: "#3b82f6",
    gridLine: "#60a5fa",
    gridGlow: "#93c5fd",
    accent: "#facc15",
    floorBase: "#040918",
  },
  "comic-book-guy": {
    id: "comic-book-guy",
    label: "Retro Arcade",
    wallTop: "#14041f",
    wallBottom: "#2e0a45",
    horizon: "#e879f9",
    gridLine: "#d946ef",
    gridGlow: "#22d3ee",
    accent: "#22d3ee",
    floorBase: "#0d0316",
  },
  krusty: {
    id: "krusty",
    label: "Showstage",
    wallTop: "#1c0509",
    wallBottom: "#4a0d1a",
    horizon: "#f43f5e",
    gridLine: "#e11d48",
    gridGlow: "#fb7185",
    accent: "#fbbf24",
    floorBase: "#12030a",
  },
  moe: {
    id: "moe",
    label: "Tavern",
    wallTop: "#0e1116",
    wallBottom: "#232a33",
    horizon: "#f59e0b",
    gridLine: "#d97706",
    gridGlow: "#fbbf24",
    accent: "#fbbf24",
    floorBase: "#0a0c10",
  },
  ned: {
    id: "ned",
    label: "Emerald Porch",
    wallTop: "#03150f",
    wallBottom: "#0b3a2a",
    horizon: "#34d399",
    gridLine: "#10b981",
    gridGlow: "#6ee7b7",
    accent: "#fbbf24",
    floorBase: "#020e0a",
  },
  frink: {
    id: "frink",
    label: "Science Lab",
    wallTop: "#031518",
    wallBottom: "#0a3a40",
    horizon: "#2dd4bf",
    gridLine: "#a3e635",
    gridGlow: "#bef264",
    accent: "#a3e635",
    floorBase: "#020f12",
  },
  "mr-burns": {
    id: "mr-burns",
    label: "Obsidian Office",
    wallTop: "#030504",
    wallBottom: "#0b1a14",
    horizon: "#10b981",
    gridLine: "#059669",
    gridGlow: "#34d399",
    accent: "#e5b53d",
    floorBase: "#020403",
  },
  "chief-wiggum": {
    id: "chief-wiggum",
    label: "Precinct",
    wallTop: "#050b1e",
    wallBottom: "#10265e",
    horizon: "#3b82f6",
    gridLine: "#2563eb",
    gridGlow: "#ef4444",
    accent: "#ef4444",
    floorBase: "#040817",
  },
};

const ALIASES: Record<string, string> = {
  popp: "popp-bot",
  poppbot: "popp-bot",
  burns: "mr-burns",
  mrburns: "mr-burns",
  wiggum: "chief-wiggum",
  chiefwiggum: "chief-wiggum",
  comicbookguy: "comic-book-guy",
  cbg: "comic-book-guy",
};

function normalizeId(botId: string): string {
  const n = (botId || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return ALIASES[n] ?? n;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function roomThemeForBot(botId: string): RoomTheme {
  const id = normalizeId(botId);
  const known = THEMES[id];
  if (known) return known;
  const hue = hashString(id || "bot") % 360;
  return {
    id: `auto-${hue}`,
    label: "Holo Room",
    wallTop: `hsl(${hue} 55% 6%)`,
    wallBottom: `hsl(${hue} 50% 15%)`,
    horizon: `hsl(${hue} 90% 62%)`,
    gridLine: `hsl(${(hue + 20) % 360} 85% 58%)`,
    gridGlow: `hsl(${hue} 90% 70%)`,
    accent: `hsl(${(hue + 160) % 360} 85% 62%)`,
    floorBase: `hsl(${hue} 50% 5%)`,
  };
}

/* ---- SVG geometry (viewBox 1600 x 900; horizon at 58% = 522) ---- */
const VB_W = 1600;
const VB_H = 900;
const HORIZON_Y = 522;
const VP_X = VB_W / 2;
const RADIAL_COUNT = 16;
const RADIAL_STEP = 170;
const DEPTH_LINES = 14;

const RADIAL_XS: number[] = [];
for (let i = -RADIAL_COUNT; i <= RADIAL_COUNT; i++) RADIAL_XS.push(VP_X + i * RADIAL_STEP);

const DEPTH_YS: number[] = [];
for (let k = 1; k <= DEPTH_LINES; k++) {
  const t = k / DEPTH_LINES;
  DEPTH_YS.push(HORIZON_Y + (VB_H - HORIZON_Y) * t * t);
}

const WALL_VLINES: number[] = [];
for (let x = 100; x < VB_W; x += 100) WALL_VLINES.push(x);
const WALL_HLINES: number[] = [];
for (let y = 60; y < HORIZON_Y; y += 60) WALL_HLINES.push(y);

const ARC_CX = VP_X;
const ARC_CY = 270;

function arcPath(r: number, startDeg: number, endDeg: number): string {
  const a0 = (startDeg * Math.PI) / 180;
  const a1 = (endDeg * Math.PI) / 180;
  const x0 = ARC_CX + r * Math.cos(a0);
  const y0 = ARC_CY + r * Math.sin(a0);
  const x1 = ARC_CX + r * Math.cos(a1);
  const y1 = ARC_CY + r * Math.sin(a1);
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

const SWAP_MS = 480;

export function RoomStage(props: RoomStageProps) {
  const { botId, badgeId, clip, speakingLevel, talking, listening, children } = props;
  const theme = React.useMemo(() => roomThemeForBot(botId), [botId]);

  const [swapping, setSwapping] = React.useState<boolean>(false);
  const prevBotId = React.useRef<string>(botId);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (prevBotId.current !== botId) {
      prevBotId.current = botId;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      setSwapping(true);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setSwapping(false);
      }, SWAP_MS);
    }
  }, [botId]);

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const level = clamp01(speakingLevel ?? 0);
  const baseEnergy =
    badgeId === "sleeping" ? 0.35 : badgeId === "live" ? 1 : badgeId === "muted" ? 0.6 : 0.75;
  // Keep room lighting steady when talking so glow stays strictly on Popp Bot (no room spill).
  const energy = baseEnergy;

  const sleeping = clip === "sleep" || badgeId === "sleeping";
  const uid = `rs-${theme.id.replace(/[^a-zA-Z0-9]/g, "")}`;

  // Root fills the .popbot-stage box completely (absolute, inset 0, 100% x 100%).
  // The previous inline `position: "relative"` without a height caused the zero-height collapse.
  const rootStyle = {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    overflow: "hidden",
    background: theme.wallBottom,
    "--room-wall-top": theme.wallTop,
    "--room-wall-bottom": theme.wallBottom,
    "--room-horizon": theme.horizon,
    "--room-grid": theme.gridLine,
    "--room-glow": theme.gridGlow,
    "--room-accent": theme.accent,
    "--room-floor": theme.floorBase,
    "--room-energy": energy.toFixed(3),
    "--room-speaking": level.toFixed(3),
  } as React.CSSProperties;

  const shadowStyle: React.CSSProperties = {
    position: "absolute",
    left: "50%",
    bottom: "7%",
    width: sleeping ? "52%" : "34%",
    height: sleeping ? "9%" : "6%",
    transform: "translateX(-50%)",
    borderRadius: "50%",
    background:
      "radial-gradient(ellipse at center, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0.35) 45%, rgba(0,0,0,0) 72%)",
    filter: sleeping ? "blur(18px)" : "blur(10px)",
    opacity: sleeping ? 0.7 : 0.9,
    pointerEvents: "none",
    zIndex: 1,
    transition: "width 480ms ease, height 480ms ease, filter 480ms ease, opacity 480ms ease",
  };

  const veilStyle: React.CSSProperties = {
    position: "absolute",
    inset: 0,
    zIndex: 3,
    pointerEvents: "none",
    opacity: swapping ? 1 : 0,
    transform: swapping ? "translateX(0)" : "translateX(-12%)",
    transition: `opacity ${SWAP_MS / 2}ms ease, transform ${SWAP_MS}ms ease`,
    background: `linear-gradient(100deg, transparent 0%, ${theme.gridGlow}33 38%, ${theme.accent}55 50%, ${theme.gridGlow}33 62%, transparent 100%)`,
    mixBlendMode: "screen",
  };

  const actorStyle: React.CSSProperties = {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    zIndex: 2,
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "center",
  };

  const corner = (x: number, y: number, sx: number, sy: number): string =>
    `M ${x} ${y + sy * 60} L ${x} ${y} L ${x + sx * 60} ${y}`;

  return (
    <div
      className="room-stage"
      data-testid="room-stage"
      data-room={botId}
      data-room-state={badgeId}
      data-room-theme={theme.id}
      data-clip={clip ?? "idle"}
      data-swapping={swapping ? "true" : "false"}
      data-talking={talking ? "true" : "false"}
      data-listening={listening ? "true" : "false"}
      style={rootStyle}
    >
      <svg
        className="room-backdrop"
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        focusable="false"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
      >
        <defs>
          <linearGradient id={`${uid}-wall`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={theme.wallTop} />
            <stop offset="1" stopColor={theme.wallBottom} />
          </linearGradient>
          <linearGradient id={`${uid}-floor`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={theme.wallBottom} />
            <stop offset="0.25" stopColor={theme.floorBase} />
            <stop offset="1" stopColor={theme.floorBase} />
          </linearGradient>
          <linearGradient id={`${uid}-fade`} x1="0" y1={HORIZON_Y} x2="0" y2={VB_H} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="0.35" stopColor="#fff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#fff" stopOpacity="1" />
          </linearGradient>
          <mask id={`${uid}-gridmask`} maskUnits="userSpaceOnUse" x="0" y={HORIZON_Y} width={VB_W} height={VB_H - HORIZON_Y}>
            <rect x="0" y={HORIZON_Y} width={VB_W} height={VB_H - HORIZON_Y} fill={`url(#${uid}-fade)`} />
          </mask>
          <radialGradient id={`${uid}-glow`} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor={theme.horizon} stopOpacity="0.5" />
            <stop offset="1" stopColor={theme.horizon} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${uid}-hline`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor={theme.horizon} stopOpacity="0" />
            <stop offset="0.2" stopColor={theme.horizon} stopOpacity="0.9" />
            <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="0.8" stopColor={theme.horizon} stopOpacity="0.9" />
            <stop offset="1" stopColor={theme.horizon} stopOpacity="0" />
          </linearGradient>
          <filter id={`${uid}-blur`} x="-10%" y="-400%" width="120%" height="900%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>

        {/* Back wall */}
        <rect x="0" y="0" width={VB_W} height={HORIZON_Y} fill={`url(#${uid}-wall)`} />
        <ellipse cx={VP_X} cy={HORIZON_Y} rx="760" ry="230" fill={`url(#${uid}-glow)`} opacity="0.55" />

        {/* Faint telemetry grid */}
        <g stroke={theme.gridLine} strokeWidth="1" opacity="0.07" shapeRendering="crispEdges">
          {WALL_VLINES.map((x) => (
            <line key={`wv${x}`} x1={x} y1="0" x2={x} y2={HORIZON_Y} />
          ))}
          {WALL_HLINES.map((y) => (
            <line key={`wh${y}`} x1="0" y1={y} x2={VB_W} y2={y} />
          ))}
        </g>

        {/* JARVIS HUD arcs */}
        <g fill="none" strokeLinecap="round">
          <circle cx={ARC_CX} cy={ARC_CY} r="150" stroke={theme.gridLine} strokeWidth="1" opacity="0.12" />
          <path d={arcPath(210, 200, 340)} stroke={theme.accent} strokeWidth="2" opacity="0.35" />
          <path d={arcPath(210, 20, 160)} stroke={theme.accent} strokeWidth="2" opacity="0.22" />
          <path d={arcPath(270, 215, 325)} stroke={theme.gridGlow} strokeWidth="1.5" opacity="0.25" strokeDasharray="4 10" />
          <path d={arcPath(330, 160, 380)} stroke={theme.gridLine} strokeWidth="1" opacity="0.2" strokeDasharray="2 8" />
          <path d={arcPath(390, 190, 350)} stroke={theme.accent} strokeWidth="1" opacity="0.14" />
        </g>

        {/* Corner brackets */}
        <g fill="none" stroke={theme.accent} strokeWidth="2.5" strokeLinecap="square" opacity="0.55">
          <path d={corner(40, 40, 1, 1)} />
          <path d={corner(VB_W - 40, 40, -1, 1)} />
          <path d={corner(40, HORIZON_Y - 40, 1, -1)} />
          <path d={corner(VB_W - 40, HORIZON_Y - 40, -1, -1)} />
        </g>

        {/* Floor */}
        <rect x="0" y={HORIZON_Y} width={VB_W} height={VB_H - HORIZON_Y} fill={`url(#${uid}-floor)`} />
        <g mask={`url(#${uid}-gridmask)`} fill="none">
          <g stroke={theme.gridLine} strokeWidth="1.6" opacity="0.8">
            {RADIAL_XS.map((x, i) => (
              <line key={`r${i}`} x1={VP_X} y1={HORIZON_Y} x2={VP_X + (x - VP_X) * 1.0} y2={VB_H} />
            ))}
            {DEPTH_YS.map((y, i) => (
              <line key={`d${i}`} x1="0" y1={y} x2={VB_W} y2={y} />
            ))}
          </g>
          <g stroke={theme.gridGlow} strokeWidth="0.6" opacity="0.55">
            {RADIAL_XS.map((x, i) => (
              <line key={`rg${i}`} x1={VP_X} y1={HORIZON_Y} x2={x} y2={VB_H} />
            ))}
          </g>
        </g>

        {/* Luminous horizon */}
        <rect
          x="0"
          y={HORIZON_Y - 3}
          width={VB_W}
          height="6"
          fill={`url(#${uid}-hline)`}
          filter={`url(#${uid}-blur)`}
          opacity="0.9"
        />
        <line x1="0" y1={HORIZON_Y} x2={VB_W} y2={HORIZON_Y} stroke={`url(#${uid}-hline)`} strokeWidth="2" />
      </svg>

      <div className="room-contact-shadow" data-sleeping={sleeping ? "true" : "false"} style={shadowStyle} />

      <div className="room-actor" style={{ ...actorStyle, zIndex: undefined }}>
        {children}
      </div>

      <div className="room-swap-veil" aria-hidden="true" style={veilStyle} />
    </div>
  );
}

export default RoomStage;
