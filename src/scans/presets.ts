import type { HttpWatchView, WatchModule, XaiMode } from "../core/scan-types";
import type { Schedule } from "./schedule";

export interface StayWithBot {
  bot: string;
  name: string;
  reason: string;
}

/** Shop ids from the Etsy monitor. They are public shop numbers, not tokens. */
export const ETSY_SHOP_IDS = {
  "Popp Custom Creations": "60740248",
  "Jesus Quest": "69067489",
} as const;

export const APP_USER_AGENT = "PoppBot/2.4.0 (personal scans; https://github.com/jamiepopp12/grok-bot-ui)";

export function botSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function scheduleFromWatch(watch: { cron?: string; crons?: string[]; everyMinutes?: number } | undefined, fallbackMinutes = 30): Schedule {
  const crons = [...(watch?.crons ?? [])];
  if (watch?.cron) crons.unshift(watch.cron);
  const expressions = crons.map((row) => row.trim()).filter(Boolean);
  if (expressions.length) return { kind: "cron", everyMs: 0, expressions };
  return { kind: "interval", everyMs: Math.max(60_000, (watch?.everyMinutes ?? fallbackMinutes) * 60_000), expressions: [] };
}

function watch(partial: Partial<HttpWatchView> & Pick<HttpWatchView, "id" | "name" | "bot">): HttpWatchView {
  const row: HttpWatchView = {
    url: "",
    jsonPath: "",
    keyword: "",
    everyMinutes: 60,
    enabled: true,
    wakeBot: partial.bot,
    cron: "",
    crons: [],
    xai: false,
    xaiMode: "off",
    module: "http",
    ...partial,
  };
  if (partial.xai === undefined && row.xaiMode !== "off") row.xai = true;
  return row;
}

const PARK = [
  ["disney", "Disney Parks Blog", "https://disneyparksblog.com/feed/"],
  ["wdwnt", "WDW News Today", "https://wdwnt.com/feed/"],
  ["itm", "Inside the Magic", "https://insidethemagic.net/feed/"],
  ["attractions", "Attractions Magazine", "https://attractionsmagazine.com/feed/"],
] as const;

export function builtinWatches(): HttpWatchView[] {
  const park = (bot: string, idPrefix: string, keyword: string, cron: string, mode: XaiMode): HttpWatchView[] =>
    PARK.map(([slug, name, url]) =>
      watch({
        id: `${idPrefix}-${slug}`,
        name: `${name}`,
        bot,
        url,
        keyword,
        cron,
        everyMinutes: 1440,
        xaiMode: mode,
      }),
    );
  return [
    watch({ id: "apu-snorerx", name: "SnoreRx price", bot: "Apu", url: "https://snorerx.com/", keyword: "", cron: "0 8,20 * * *", everyMinutes: 720, module: "http", xaiMode: "summary" }),
    watch({ id: "hibbert", name: "Health weather", bot: "Dr. Hibbert", cron: "0 7 * * *", everyMinutes: 1440, module: "health", xaiMode: "summary" }),
    watch({ id: "brockman-severe", name: "Hurricane and extreme weather", bot: "Kent Brockman", cron: "0 8,14,20 * * *", everyMinutes: 360, module: "weather" }),
    watch({ id: "brockman-rain", name: "Rain heads-up", bot: "Kent Brockman", cron: "0,30 7-21 * * *", everyMinutes: 30, module: "weather" }),
    watch({
      id: "reaper-deadline",
      name: "Deadline obituaries",
      bot: "Grim Reaper",
      url: "https://deadline.com/category/obituaries/feed/",
      keyword: "died, dies, dead, obituary, obituaries",
      cron: "*/15 * * * *",
      everyMinutes: 15,
      xai: true,
      xaiMode: "us-famous",
    }),
    watch({
      id: "reaper-variety",
      name: "Variety obituaries",
      bot: "Grim Reaper",
      url: "https://variety.com/v/obituaries/feed/",
      keyword: "died, dies, dead, obituary, obituaries",
      cron: "0 9,19 * * *",
      everyMinutes: 600,
      xai: true,
      xaiMode: "us-famous",
    }),
    watch({
      id: "quimby-playbook",
      name: "Florida Playbook",
      bot: "Mayor Quimby",
      url: "https://rss.politico.com/florida-playbook.xml",
      keyword: "DeSantis, Legislature, tariff, Florida",
      cron: "0 8,18 * * *",
      everyMinutes: 600,
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-wesh",
      name: "WESH",
      bot: "Chief Wiggum",
      url: "https://www.wesh.com/topstories-rss",
      keyword: "ChampionsGate, Celebration, Kissimmee, I-4, US-27, recall, shooting, crash",
      cron: "0 8 * * *",
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-wftv",
      name: "WFTV",
      bot: "Chief Wiggum",
      url: "https://www.wftv.com/topstories-rss",
      keyword: "ChampionsGate, Celebration, Kissimmee, I-4, US-27, recall",
      cron: "0 8 * * *",
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-clickorlando",
      name: "ClickOrlando",
      bot: "Chief Wiggum",
      url: "https://www.clickorlando.com/arc/outboundfeeds/rss/",
      keyword: "ChampionsGate, Celebration, Kissimmee, I-4, US-27, recall",
      cron: "0 8 * * *",
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-tbt",
      name: "Tampa Bay Times",
      bot: "Chief Wiggum",
      url: "https://www.tampabay.com/feeds/rss/",
      keyword: "ChampionsGate, Celebration, Kissimmee, I-4, US-27, recall",
      cron: "0 8 * * *",
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-weekly",
      name: "Orlando Weekly",
      bot: "Chief Wiggum",
      url: "https://www.orlandoweekly.com/orlando/Rss.xml",
      keyword: "ChampionsGate, Celebration, Kissimmee, recall",
      cron: "0 8 * * *",
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-cpsc",
      name: "CPSC recalls",
      bot: "Chief Wiggum",
      url: "https://www.saferproducts.gov/RestWebServices/Recall?format=json",
      keyword: "recall",
      cron: "0 8 * * *",
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-snopes",
      name: "Snopes",
      bot: "Chief Wiggum",
      url: "https://www.snopes.com/feed/",
      keyword: "false, rumor, hoax",
      cron: "0 8 * * *",
      xaiMode: "summary",
    }),
    ...park("Moe", "moe", "cocktail, drink, margarita, menu", "0 9 * * 4", "summary"),
    ...park("Luigi", "luigi", "food, menu, snack, festival", "0 9 * * 4", "summary"),
    ...park("Park Scout", "park", "event, opening, refurbishment, closing", "0 9 * * *", "summary"),
    watch({
      id: "park-celebrity",
      name: "Celebrity sightings",
      bot: "Park Scout",
      url: "https://news.google.com/rss/search?q=celebrity+Disney+OR+Universal+Orlando&hl=en-US&gl=US&ceid=US:en",
      keyword: "celebrity, spotted, appearance",
      cron: "0 9 * * *",
      xaiMode: "summary",
    }),
    watch({ id: "burns-brief", name: "Morning rates", bot: "Mr. Burns", cron: "0 9 * * 1-5", everyMinutes: 1440, module: "rates", xaiMode: "summary" }),
    watch({ id: "burns-alert", name: "Big-event alert", bot: "Mr. Burns", crons: ["35 14 * * 1-5", "20 16 * * 1-5"], everyMinutes: 120, module: "rates", xaiMode: "summary" }),
    watch({
      id: "freelancer",
      name: "Freelancer jobs",
      bot: "Freelancer",
      url: "https://www.freelancer.com/rss.xml",
      keyword: "electrical, CAD, controls, drafting",
      cron: "0 9 * * 1-5",
      xaiMode: "summary",
    }),
    watch({ id: "canvas-skinner", name: "Canvas homework", bot: "Seymour Skinner", cron: "0 12-16 * * 1-5", everyMinutes: 60, enabled: false, module: "canvas" }),
    watch({ id: "canvas-edna", name: "Canvas morning sheet", bot: "Edna Krabappel", cron: "45 8 * * 1-5", everyMinutes: 1440, enabled: false, module: "canvas" }),
    watch({ id: "imap-school", name: "School mail", bot: "Edna Krabappel", cron: "0 8 * * 1-5", everyMinutes: 1440, enabled: false, module: "imap" }),
    watch({ id: "imap-speech", name: "Speech therapy mail", bot: "Smithers", cron: "0 8 * * *", everyMinutes: 1440, enabled: false, module: "imap" }),
    watch({ id: "shopify", name: "Shopify orders", bot: "Shopify", cron: "*/30 * * * *", everyMinutes: 30, enabled: false, module: "shopify" }),
  ];
}

export const STAYS_WITH_BOT: StayWithBot[] = [
  { bot: "Betsy", name: "Shop Manager stats, ads, and A/B tests", reason: "The Etsy API cannot see them. They stay in the signed-in browser." },
  { bot: "Betsy", name: "Monday trends", reason: "Needs a signed-in browser and a judgment call." },
  { bot: "Popp Custom Creations", name: "TikTok Shop orders", reason: "Seller Center is a signed-in browser." },
  { bot: "Mickey", name: "Price suggestions and relists", reason: "Those are judgment and write actions. Orders stay on the eBay stub until a token exists." },
  { bot: "Sideshow Bob", name: "TikTok comments", reason: "Signed-in TikTok, and it takes actions." },
  { bot: "Upwork", name: "Job scout", reason: "Needs the Upwork sign-in. Job fit stays with the bot." },
  { bot: "Cad Crowd", name: "Weekday job scan", reason: "The listing page is rendered in the browser." },
];

export function keywordList(raw: string): string[] {
  return raw.split(/[,|\n]/).map((part) => part.trim()).filter(Boolean);
}

export function matchesKeyword(text: string, raw: string): boolean {
  const keys = keywordList(raw);
  if (!keys.length) return true;
  const hay = text.toLowerCase();
  return keys.some((key) => hay.includes(key.toLowerCase()));
}

export function moduleOf(id: string): WatchModule {
  return builtinWatches().find((row) => row.id === id)?.module ?? "http";
}
