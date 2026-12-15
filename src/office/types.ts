import type { OfficeLauncher } from "../core/types";

export type OfficeProvider = "google" | "microsoft";

export type OfficeCommand =
  | { type: "agenda" }
  | { type: "dashboard" }
  | { type: "email" }
  | { type: "reminder"; at: string; text: string }
  | { type: "timer"; minutes: number; label: string }
  | { type: "reminders-list" }
  | { type: "reminder-cancel"; query: string }
  | { type: "note"; text: string }
  | { type: "dictate-start" }
  | { type: "dictate-stop" }
  | { type: "dictate-line"; text: string }
  | { type: "notes-list" }
  | { type: "open"; query: string }
  | { type: "lead"; minutes: number }
  | { type: "accounts" };

export interface Reminder {
  id: string;
  kind: "reminder" | "timer";
  text: string;
  at: string;
  createdAt: string;
  fired: boolean;
}

export interface AgendaEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  location: string;
  source: "google" | "outlook";
  allDay: boolean;
}

export interface StoredAccount {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
  account: string;
}

export interface TokenStore {
  get(provider: OfficeProvider): Promise<StoredAccount | null>;
  set(provider: OfficeProvider, token: StoredAccount): Promise<void>;
  clear(provider: OfficeProvider): Promise<void>;
}

export interface OrderRow {
  shop: string;
  title: string;
  at: string;
  source: string;
}

export interface ConnectRow {
  id: string;
  name: string;
  detail: string;
}

export interface WeatherBoard {
  label: string;
  tempF: number | null;
  summary: string;
  highF: number | null;
  lowF: number | null;
  rain: number | null;
  error: string;
}

export interface RateBoard {
  yield: number | null;
  error: string;
}

export interface DashboardModel {
  weather: WeatherBoard;
  rate: RateBoard;
  orders: OrderRow[];
  connect: ConnectRow[];
}

export interface MailMessage {
  id: string;
  provider: "gmail" | "outlook";
  from: string;
  subject: string;
  preview: string;
  at: string;
  flagged: boolean;
}

export interface TriageItem {
  id: string;
  from: string;
  subject: string;
  reason: string;
  needs: boolean;
}

export interface EmailTriage {
  items: TriageItem[];
  unread: number;
  judgedBy: "grok-4.3" | "heuristic";
  note: string;
}

export interface NoteFile {
  name: string;
  title: string;
  at: string;
  preview: string;
}

export interface OfficeAlert {
  kind: "reminder" | "timer" | "meeting";
  title: string;
  body: string;
}

export type OfficeView = "dashboard" | "agenda" | "email" | "notes" | "accounts";

export interface OfficeResult {
  ok: boolean;
  speech: string;
  view: OfficeView | null;
  alert: OfficeAlert | null;
  dashboard: DashboardModel | null;
  agenda: AgendaEvent[];
  email: EmailTriage | null;
  notes: NoteFile[];
  dictate: boolean;
  reminders: Reminder[];
}

export interface OfficePrefs {
  meetingLeadMin: number;
  weatherLabel: string;
  weatherLat: number;
  weatherLon: number;
  notesDir: string;
  googleClientId: string;
  microsoftClientId: string;
  launchers: OfficeLauncher[];
}

export interface OfficeStatus {
  google: { connected: boolean; account: string; clientId: string };
  microsoft: { connected: boolean; account: string; clientId: string };
  prefs: OfficePrefs;
  launchers: OfficeLauncher[];
  reminders: Reminder[];
  dictate: boolean;
  setup: { google: string; microsoft: string };
}

export interface OrderSource {
  id: string;
  name: string;
  kind: string;
  phase: string;
  items: { id: string; type: string; title: string; at: string; shop?: string }[];
}

export const OFFICE_TIME_ZONE = "America/New_York";
