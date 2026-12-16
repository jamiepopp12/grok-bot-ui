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

export const APP_USER_AGENT = "PoppBot/2.4.1 (personal scans; https://github.com/jamiepopp12/grok-bot-ui)";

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
  const park = (bot: string, idPrefix: string, keyword: string, mode: XaiMode): HttpWatchView[] =>
    PARK.map(([slug, name, url]) =>
      watch({
        id: `${idPrefix}-${slug}`,
        name: `${name}`,
        bot,
        url,
        keyword,
        everyMinutes: 15,
        xaiMode: mode,
      }),
    );
  return [
    watch({ id: "apu-snorerx", name: "SnoreRx price", bot: "Apu", url: "https://snorerx.com/", keyword: "", everyMinutes: 15, module: "http", xaiMode: "summary" }),
    watch({ id: "hibbert", name: "Health weather", bot: "Dr. Hibbert", cron: "0 6-22 * * *", everyMinutes: 60, module: "health", xaiMode: "summary" }),
    watch({ id: "brockman-nws", name: "NWS alerts", bot: "Kent Brockman", everyMinutes: 10, module: "weather" }),
    watch({ id: "brockman-severe", name: "NHC and SPC", bot: "Kent Brockman", everyMinutes: 30, module: "weather" }),
    watch({ id: "brockman-rain", name: "Rain heads-up", bot: "Kent Brockman", cron: "*/15 6-21 * * *", crons: ["0 22 * * *"], everyMinutes: 15, module: "weather" }),
    watch({
      id: "reaper-deadline",
      name: "Deadline obituaries",
      bot: "Grim Reaper",
      url: "https://deadline.com/category/obituaries/feed/",
      keyword: "died, dies, dead, obituary, obituaries",
      everyMinutes: 10,
      xai: true,
      xaiMode: "us-famous",
    }),
    watch({
      id: "reaper-variety",
      name: "Variety obituaries",
      bot: "Grim Reaper",
      url: "https://variety.com/t/obituaries/feed/",
      keyword: "died, dies, dead, obituary, obituaries",
      everyMinutes: 30,
      xai: true,
      xaiMode: "us-famous",
    }),
    watch({
      id: "quimby-playbook",
      name: "Florida Playbook",
      bot: "Mayor Quimby",
      url: "https://rss.politico.com/florida-playbook.xml",
      keyword: "DeSantis, Legislature, tariff, Florida",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-wesh",
      name: "WESH",
      bot: "Chief Wiggum",
      url: "https://www.wesh.com/topstories-rss",
      keyword: "ChampionsGate, Celebration, Kissimmee, I-4, US-27, recall, shooting, crash",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-wftv",
      name: "WFTV",
      bot: "Chief Wiggum",
      url: "https://www.wftv.com/arc/outboundfeeds/rss/?outputType=xml",
      keyword: "ChampionsGate, Celebration, Kissimmee, I-4, US-27, recall",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-clickorlando",
      name: "ClickOrlando",
      bot: "Chief Wiggum",
      url: "https://www.clickorlando.com/arc/outboundfeeds/rss/category/news/?outputType=xml",
      keyword: "ChampionsGate, Celebration, Kissimmee, I-4, US-27, recall",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-tbt",
      name: "Tampa Bay Times",
      bot: "Chief Wiggum",
      url: "https://www.tampabay.com/arc/outboundfeeds/rss/?outputType=xml",
      keyword: "ChampionsGate, Celebration, Kissimmee, I-4, US-27, recall",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-weekly",
      name: "Orlando Weekly",
      bot: "Chief Wiggum",
      url: "https://www.orlandoweekly.com/orlando/Rss.xml",
      keyword: "ChampionsGate, Celebration, Kissimmee, recall",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-cpsc",
      name: "CPSC recalls",
      bot: "Chief Wiggum",
      url: "https://www.saferproducts.gov/RestWebServices/Recall?format=json",
      keyword: "recall",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    watch({
      id: "wiggum-snopes",
      name: "Snopes",
      bot: "Chief Wiggum",
      url: "https://www.snopes.com/feed/",
      keyword: "false, rumor, hoax",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    ...park("Moe", "moe", "cocktail, drink, margarita, menu", "summary"),
    ...park("Luigi", "luigi", "food, menu, snack, festival", "summary"),
    ...park("Park Scout", "park", "event, opening, refurbishment, closing", "summary"),
    watch({
      id: "park-celebrity",
      name: "Celebrity sightings",
      bot: "Park Scout",
      url: "https://news.google.com/rss/search?q=celebrity+Disney+OR+Universal+Orlando&hl=en-US&gl=US&ceid=US:en",
      keyword: "celebrity, spotted, appearance",
      everyMinutes: 15,
      xaiMode: "summary",
    }),
    watch({ id: "burns-brief", name: "Rates and releases", bot: "Mr. Burns", cron: "0,30 8-16 * * 1-5", crons: ["0 17 * * 1-5"], everyMinutes: 30, module: "rates", xaiMode: "summary" }),
    watch({ id: "burns-alert", name: "Big-event alert", bot: "Mr. Burns", cron: "0,30 8-16 * * 1-5", crons: ["0 17 * * 1-5"], everyMinutes: 30, enabled: false, module: "rates", xaiMode: "summary" }),
    watch({
      id: "freelancer",
      name: "Freelancer jobs",
      bot: "Freelancer",
      url: "https://www.freelancer.com/rss.xml",
      keyword: "electrical, CAD, controls, drafting",
      everyMinutes: 15,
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
