import type { AgendaEvent, DashboardModel, EmailTriage, NoteFile, OfficeAlert, OfficeStatus } from "./types";
import { GOOGLE_SETUP, MICROSOFT_SETUP } from "./setup";

export const SHOT_DASHBOARD: DashboardModel = {
  weather: {
    label: "ChampionsGate / Celebration",
    tempF: 74,
    summary: "Partly cloudy",
    highF: 81,
    lowF: 63,
    rain: 20,
    error: "",
  },
  rate: { yield: 4.18, error: "" },
  orders: [
    { shop: "Popp Custom Creations", title: "Order 10442 · Elena · $86", at: "2026-12-15T14:10:00Z", source: "Etsy" },
    { shop: "Jesus Quest", title: "Order 10418 · due to ship", at: "2026-12-15T13:02:00Z", source: "Etsy" },
  ],
  connect: [{ id: "ebay", name: "eBay", detail: "Connect in Scans" }, { id: "shopify", name: "Shopify", detail: "Connect in Scans" }],
};

export const SHOT_AGENDA: AgendaEvent[] = [
  { id: "g:1", title: "Kiln load", start: "2026-12-15T14:00:00Z", end: "2026-12-15T15:00:00Z", location: "Shop", source: "google", allDay: false },
  { id: "m:2", title: "Call with Bob", start: "2026-12-15T20:00:00Z", end: "2026-12-15T20:30:00Z", location: "", source: "outlook", allDay: false },
  { id: "g:3", title: "Pickup window", start: "2026-12-15T22:30:00Z", end: "2026-12-15T23:00:00Z", location: "Celebration", source: "google", allDay: false },
];

export const SHOT_EMAIL: EmailTriage = {
  unread: 6,
  judgedBy: "grok-4.3",
  note: "",
  items: [
    { id: "g:1", from: "Bob Carter", subject: "Invoice 14 is due Friday", reason: "It asks for a payment.", needs: true },
    { id: "m:2", from: "Celebration HOA", subject: "Gate code change", reason: "Needs a reply from you today.", needs: true },
    { id: "g:3", from: "Etsy", subject: "Your shop stats", reason: "Left as unread", needs: false },
  ],
};

export const SHOT_NOTES: NoteFile[] = [
  { name: "glaze.md", title: "The glaze cracked on the left ear", at: "2026-12-15T15:04:00Z", preview: "Recheck after the next firing. Quote stays at 400." },
  { name: "quote.md", title: "Quote folder", at: "2026-12-14T18:12:00Z", preview: "Send the celebration order photo with the quote." },
];

export const SHOT_HEADS: OfficeAlert = { kind: "meeting", title: "In 10 min", body: "Call with Bob" };
export const SHOT_REMINDER: OfficeAlert = { kind: "reminder", title: "Reminder", body: "Call Bob" };

export const SHOT_STATUS: OfficeStatus = {
  google: { connected: false, account: "", clientId: "" },
  microsoft: { connected: true, account: "jamie@outlook.com", clientId: "saved" },
  prefs: {
    meetingLeadMin: 10,
    weatherLabel: "ChampionsGate / Celebration",
    weatherLat: 28.29,
    weatherLon: -81.58,
    notesDir: "",
    googleClientId: "",
    microsoftClientId: "",
    launchers: [
      { id: "bambu-studio", label: "Bambu Studio", kind: "app", target: "C:\\Program Files\\Bambu Studio\\bambu-studio.exe" },
      { id: "quotes", label: "Quotes", kind: "folder", target: "C:\\Users\\Jamie\\OneDrive\\Quotes" },
    ],
  },
  launchers: [
    { id: "bambu-studio", label: "Bambu Studio", kind: "app", target: "C:\\Program Files\\Bambu Studio\\bambu-studio.exe" },
    { id: "quotes", label: "Quotes", kind: "folder", target: "C:\\Users\\Jamie\\OneDrive\\Quotes" },
  ],
  reminders: [],
  dictate: false,
  setup: { google: GOOGLE_SETUP, microsoft: MICROSOFT_SETUP },
};
