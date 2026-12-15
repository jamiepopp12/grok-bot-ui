import { useEffect, useState } from "react";
import type { ScanConfig, ScanSnapshot, ScanSourceView } from "../../core/scan-types";
import { botSlug } from "../../scans/presets";
import { getBridge } from "../bridge";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";

const PHASE: Record<ScanSourceView["phase"], string> = {
  ok: "OK",
  error: "Error",
  idle: "Waiting",
  disabled: "Off",
  not_configured: "Not configured",
  stub: "Not running",
};

export function ScanDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const bridge = getBridge();
  const [snapshot, setSnapshot] = useState<ScanSnapshot | null>(null);
  const [selected, setSelected] = useState("etsy");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");

  async function reload() {
    const next = await bridge.scansSnapshot();
    setSnapshot(next);
    setSelected((current) => (next.sources.some((source) => source.id === current) ? current : next.sources[0]?.id || "etsy"));
  }

  useEffect(() => {
    if (!open) return;
    setNote("");
    void reload();
    return bridge.onScansUpdated(() => void reload());
  }, [open, bridge]);

  const source = snapshot?.sources.find((row) => row.id === selected) ?? null;

  async function save(config: ScanConfig, message?: string) {
    const result = await bridge.scansSaveConfig(config);
    setNote(message || result.message);
    await reload();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="settings-sheet scan-sheet" style={{ ["--accent" as string]: "#3ddcff", ["--accent-2" as string]: "#2f6bff" }} data-testid="scan-dialog" footer={<p className="text-center text-sm text-white/70">{note || "Checks run in the app. A bot is woken only for an alert."}</p>}>
        <p className="text-[10px] tracking-[0.34em] text-[var(--accent)] uppercase">Popp Bot</p>
        <DialogTitle className="mt-1">Scans</DialogTitle>
        {snapshot ? (
          <p className="mt-2 text-sm text-[#f4f7fb]" data-testid="scan-spend">
            This month ${snapshot.xaiUsage.costUsd.toFixed(2)} of ${snapshot.xaiCapUsd.toFixed(2)} on grok-4.3
            <span className="setting-hint block">{snapshot.xaiUsage.tokensIn + snapshot.xaiUsage.tokensOut} tokens. Calls stop at the cap.</span>
            <span className="setting-hint block" data-testid="scan-estimate">About ${snapshot.xaiEstimateUsd.toFixed(2)} / month for new items.</span>
            <span className="setting-hint block" data-testid="scan-estimate-max">At most ${snapshot.xaiEstimateMaxUsd.toFixed(2)} / month if every run called grok-4.3 once.</span>
          </p>
        ) : null}
        <DialogDescription>Recurring checks run here and write files under Local AppData. A webhook fires only when something important is new.</DialogDescription>
        {snapshot ? (
          <div className="mt-5 space-y-4">
            <section className="settings-panel">
              <div className="setting-row">
                <div>
                  <p className="text-sm text-[#f4f7fb]">Optional summaries</p>
                  <p className="setting-hint">Off by default. Uses grok-4.3 only to summarize an alert. Importance stays in code.</p>
                </div>
                <Switch
                  checked={snapshot.summaries}
                  onCheckedChange={(checked) => void save({ ...configFrom(snapshot), summaries: checked })}
                  aria-label="Optional summaries"
                />
              </div>
              <SummaryKey saved={snapshot.xaiSaved} onNote={setNote} onSaved={() => void reload()} />
            </section>
            <div className="space-y-4">
              <label className="block space-y-2">
                <span className="text-sm text-[#f4f7fb]">Monthly xAI cap (USD)</span>
                <Input className="field" inputMode="decimal" defaultValue={String(snapshot.xaiCapUsd)} aria-label="Monthly xAI cap" onBlur={(event) => {
                  const cap = Number(event.target.value);
                  if (!Number.isFinite(cap)) return;
                  void save({ ...configFrom(snapshot), xaiCapUsd: Math.min(100, Math.max(0, cap)) }, "Cap saved.");
                }} />
                <p className="setting-hint">Editable. The default is $5. The amount spent this month is at the top of this menu.</p>
              </label>
              {groupSources(snapshot.sources).map((group) => (
                <section key={group.bot} className="space-y-2">
                  <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">{group.bot}</p>
                  {group.rows.map((row) => (
                <button key={row.id} type="button" className={`scan-row${row.id === selected ? " is-selected" : ""}`} data-testid={`scan-row-${row.id}`} onClick={() => setSelected(row.id)}>
                  <span>
                    <strong>{row.name}</strong>
                    <span className={`scan-pill is-${row.phase}`}>{PHASE[row.phase]}</span>
                  </span>
                  <span className="scan-meta">
                    {row.counts.new} new · {row.counts.important} important
                    <br />
                    Last {stamp(row.lastRunAt)} · Next {stamp(row.nextRunAt)}
                  </span>
                </button>
                  ))}
                </section>
              ))}
              {snapshot.stays.length ? (
                <section className="space-y-2">
                  <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">Stays with the bot</p>
                  {snapshot.stays.map((row) => (
                    <p key={`${row.bot}-${row.name}`} className="setting-hint"><span className="text-[#f4f7fb]">{row.bot}: {row.name}.</span> {row.reason}</p>
                  ))}
                </section>
              ) : null}
            </div>
            {source ? <SourceEditor source={source} snapshot={snapshot} busy={busy} onSave={save} onNote={setNote} onBusy={setBusy} onReload={() => void reload()} /> : null}
            <AddWatch snapshot={snapshot} onSave={save} />
          </div>
        ) : (
          <p className="mt-5 text-sm text-white/60">Loading scans…</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SourceEditor({
  source,
  snapshot,
  busy,
  onSave,
  onNote,
  onBusy,
  onReload,
}: {
  source: ScanSourceView;
  snapshot: ScanSnapshot;
  busy: string;
  onSave: (config: ScanConfig, message?: string) => Promise<void>;
  onNote: (note: string) => void;
  onBusy: (id: string) => void;
  onReload: () => void;
}) {
  const bridge = getBridge();
  const [minutes, setMinutes] = useState(String(source.everyMinutes ?? 5));
  const [cronText, setCronText] = useState(scheduleText(source));
  const [daily, setDaily] = useState(source.daily);
  const [thursday, setThursday] = useState(source.thursday);
  const [saturday, setSaturday] = useState(source.saturday);
  const [wakeBot, setWakeBot] = useState(source.wakeBot);
  const [wakeUrl, setWakeUrl] = useState("");
  const [wakeBearer, setWakeBearer] = useState("");

  useEffect(() => {
    setMinutes(String(source.everyMinutes ?? 5));
    setCronText(scheduleText(source));
    setDaily(source.daily);
    setThursday(source.thursday);
    setSaturday(source.saturday);
    setWakeBot(source.wakeBot);
    setWakeUrl("");
    setWakeBearer("");
  }, [source.id, source.everyMinutes, source.cron, source.crons, source.daily, source.thursday, source.saturday, source.wakeBot]);

  const config = configFrom(snapshot);

  return (
    <section className="settings-panel space-y-4" data-testid={`scan-detail-${source.id}`}>
      <div className="setting-row">
        <div>
          <p className="text-sm text-[#f4f7fb]">{source.name}</p>
          <p className="setting-hint">{source.notice || source.lastError || "No problems on the last run."}</p>
        </div>
        <Switch
          checked={source.enabled}
          data-testid={`scan-toggle-${source.id}`}
          aria-label={`Enable ${source.name}`}
          onCheckedChange={(checked) => {
            if (source.kind === "etsy") config.etsy.enabled = checked;
            if (source.kind === "publix") config.publix.enabled = checked;
            if (source.kind === "ebay") config.ebay.enabled = checked;
            if (source.watchId) {
              const watch = config.watches.find((row) => row.id === source.watchId);
              if (watch) watch.enabled = checked;
            }
            void onSave(config);
          }}
        />
      </div>
      {source.xaiMode !== "off" ? (
        <div className="setting-row">
          <div>
            <p className="text-sm text-[#f4f7fb]">xAI on this scan</p>
            <p className="setting-hint">{source.xaiMode === "us-famous" ? "On by default. grok-4.3 wakes only for a death widely known in the United States. With no key, or once the monthly cap is hit, new obituaries wait for one digest at 7 PM ET." : "On by default. grok-4.3 can summarize a keyword match before the wake. With no key, or once the cap is hit, matches wait for one digest at 7 PM ET."}</p>
          </div>
          <Switch checked={source.xai} aria-label={`xAI for ${source.name}`} onCheckedChange={(checked) => {
            const next = configFrom(snapshot);
            const watch = next.watches.find((row) => row.id === source.watchId);
            if (watch) watch.xai = checked;
            void onSave(next);
          }} />
        </div>
      ) : null}
      {source.summary ? <p className="setting-hint">{source.summary}</p> : null}
      {source.kind === "publix" ? (
        <PublixFields source={source} daily={daily} thursday={thursday} saturday={saturday} setDaily={setDaily} setThursday={setThursday} setSaturday={setSaturday} config={config} onSave={onSave} />
      ) : (
        <div className="space-y-2">
          <Label htmlFor={`every-${source.id}`}>Minutes between checks</Label>
          <Input id={`every-${source.id}`} className="field" inputMode="numeric" value={minutes} onChange={(event) => setMinutes(event.target.value)} />
          <Label htmlFor={`cron-${source.id}`}>Schedule (cron, America/New_York)</Label>
          <Textarea id={`cron-${source.id}`} className="min-h-16" value={cronText} onChange={(event) => setCronText(event.target.value)} placeholder="Leave blank to use the minutes field. One expression per line." />
          <p className="setting-hint">A cron line wins over the minutes field. Example for hourly 6 AM to 10 PM: 0 6-22 * * *</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            const every = clampMinutes(minutes);
            if (source.kind === "etsy") config.etsy.everyMinutes = every;
            if (source.kind === "ebay") config.ebay.everyMinutes = every;
            if (source.kind === "publix") {
              config.publix.daily = daily || "08:00";
              config.publix.thursday = thursday || "08:00";
              config.publix.saturday = saturday || "08:00";
            }
            if (source.watchId) {
              const watch = config.watches.find((row) => row.id === source.watchId);
              const lines = cronText.split(/\n/).map((line) => line.trim()).filter(Boolean);
              if (watch) {
                watch.everyMinutes = every;
                watch.cron = lines[0] ?? "";
                watch.crons = lines.slice(1);
              }
            }
            void onSave(config);
          }}
        >
          Save schedule
        </Button>
        <Button
          type="button"
          data-testid={`scan-run-${source.id}`}
          disabled={busy === source.id}
          onClick={() => {
            onBusy(source.id);
            void bridge.scansRun(source.id).then((result) => {
              onNote(result.message);
              onBusy("");
              onReload();
            });
          }}
        >
          {busy === source.id ? "Running…" : "Run now"}
        </Button>
      </div>
      {source.kind === "etsy" ? <EtsyFields source={source} config={config} saved={snapshot.etsy} onSave={onSave} onNote={onNote} onReload={onReload} /> : null}
      {source.kind === "ebay" ? <EbayFields onNote={onNote} onReload={onReload} saved={snapshot.ebay} /> : null}
      {source.kind === "canvas" || source.kind === "imap" ? <StubSecrets kind={source.kind} snapshot={snapshot} onNote={onNote} onReload={onReload} /> : null}
      {source.kind === "http" ? <HttpFields source={source} config={config} onSave={onSave} /> : null}
      <div className="space-y-2">
        <Label htmlFor={`wake-bot-${source.id}`}>Wake bot name</Label>
        <Input id={`wake-bot-${source.id}`} className="field" value={wakeBot} onChange={(event) => setWakeBot(event.target.value)} placeholder="Shown in the event file" />
        <Label htmlFor={`wake-url-${source.id}`}>Wake webhook URL</Label>
        <Input id={`wake-url-${source.id}`} className="field" type="password" autoComplete="new-password" value={wakeUrl} onChange={(event) => setWakeUrl(event.target.value)} placeholder={source.wakeSaved ? "Saved on this PC" : "https://…"} />
        <Label htmlFor={`wake-bearer-${source.id}`}>Bearer secret</Label>
        <Input id={`wake-bearer-${source.id}`} className="field" type="password" autoComplete="new-password" value={wakeBearer} onChange={(event) => setWakeBearer(event.target.value)} placeholder={source.wakeSaved ? "Saved on this PC" : "Bearer secret"} />
        <div className="flex gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              if (source.kind === "etsy") config.etsy.wakeBot = wakeBot;
              if (source.kind === "publix") config.publix.wakeBot = wakeBot;
              if (source.kind === "ebay") config.ebay.wakeBot = wakeBot;
              if (source.kind === "http") {
                const watch = config.watches.find((row) => row.id === source.id.slice(5));
                if (watch) watch.wakeBot = wakeBot;
              }
              void onSave(config, "Wake name saved.");
              void bridge.scansSaveSecrets({ kind: "wake", source: botSlug(wakeBot) || source.id, url: wakeUrl, bearer: wakeBearer }).then((result) => {
                onNote(result.message);
                setWakeUrl("");
                setWakeBearer("");
                onReload();
              });
            }}
          >
            Save wake target
          </Button>
          <Button type="button" variant="quiet" onClick={() => void bridge.scansSaveSecrets({ kind: "wake", source: botSlug(source.wakeBot) || source.id, clear: true }).then((result) => { onNote(result.message); onReload(); })}>
            Clear wake secret
          </Button>
        </div>
        <p className="setting-hint">{source.kind === "publix" ? "Publix defaults to the file and a desktop notification. Add a webhook only if a bot should wake." : "One POST per scan when something important is new. The URL and bearer stay in the secure store."}</p>
      </div>
      <ItemList source={source} />
    </section>
  );
}

function PublixFields({
  source,
  daily,
  thursday,
  saturday,
  setDaily,
  setThursday,
  setSaturday,
  config,
  onSave,
}: {
  source: ScanSourceView;
  daily: string;
  thursday: string;
  saturday: string;
  setDaily: (value: string) => void;
  setThursday: (value: string) => void;
  setSaturday: (value: string) => void;
  config: ScanConfig;
  onSave: (config: ScanConfig) => Promise<void>;
}) {
  const [codes, setCodes] = useState(source.postalCodes.join(", "));
  const [favorites, setFavorites] = useState(source.favorites.join("\n"));
  useEffect(() => {
    setCodes(source.postalCodes.join(", "));
    setFavorites(source.favorites.join("\n"));
  }, [source.id, source.postalCodes, source.favorites]);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="publix-daily">Every day</Label>
          <Input id="publix-daily" className="field" value={daily} onChange={(event) => setDaily(event.target.value)} />
        </div>
        <div>
          <Label htmlFor="publix-thu">Thursday morning</Label>
          <Input id="publix-thu" className="field" value={thursday} onChange={(event) => setThursday(event.target.value)} />
        </div>
        <div>
          <Label htmlFor="publix-sat">Saturday recheck</Label>
          <Input id="publix-sat" className="field" value={saturday} onChange={(event) => setSaturday(event.target.value)} disabled={!source.saturdayRecheck} />
        </div>
      </div>
      <div className="setting-row">
        <p className="text-sm text-[#f4f7fb]">Saturday recheck</p>
        <Switch checked={source.saturdayRecheck} aria-label="Saturday recheck" onCheckedChange={(checked) => void onSave({ ...config, publix: { ...config.publix, saturdayRecheck: checked } })} />
      </div>
      <Label htmlFor="publix-zip">Postal codes</Label>
      <Input id="publix-zip" className="field" value={codes} onChange={(event) => setCodes(event.target.value)} />
      <Label htmlFor="publix-fav">Favorites, one per line</Label>
      <Textarea id="publix-fav" className="min-h-28" value={favorites} onChange={(event) => setFavorites(event.target.value)} />
      <p className="setting-hint">Coffee ignores pods and K-Cups. A favorite is important only when it is on BOGO and the flyer dates cover today.</p>
      <Button
        type="button"
        variant="ghost"
        onClick={() =>
          void onSave({
            ...config,
            publix: {
              ...config.publix,
              daily: daily || "08:00",
              thursday: thursday || "08:00",
              saturday: saturday || "08:00",
              postalCodes: codes.split(/[,\s]+/).map((code) => code.trim()).filter(Boolean),
              favorites: favorites.split(/\n/).map((line) => line.trim()).filter(Boolean),
            },
          })
        }
      >
        Save Publix list
      </Button>
    </div>
  );
}

function EtsyFields({
  source,
  config,
  saved,
  onSave,
  onNote,
  onReload,
}: {
  source: ScanSourceView;
  config: ScanConfig;
  saved: ScanSnapshot["etsy"];
  onSave: (config: ScanConfig) => Promise<void>;
  onNote: (note: string) => void;
  onReload: () => void;
}) {
  const bridge = getBridge();
  const [shops, setShops] = useState(source.shops);
  const [keystring, setKeystring] = useState("");
  const [sharedSecret, setSharedSecret] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [dump, setDump] = useState("");
  useEffect(() => setShops(source.shops), [source.shops]);
  return (
    <div className="space-y-3">
      <p className="setting-hint">Popp Custom Creations and Jesus Quest are checked every cycle. Popp Industries stays off until you add its shop id and turn it on. Orders and reviews run on the interval. Inactive and sold-out listings run once a day.</p>
      {shops.map((shop, index) => (
        <div key={`${shop.name}-${index}`} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_8rem_auto]">
          <Input className="field" aria-label={`${shop.name} name`} value={shop.name} onChange={(event) => setShops(shops.map((row, rowIndex) => (rowIndex === index ? { ...row, name: event.target.value } : row)))} />
          <Input className="field" aria-label={`${shop.name} shop id`} value={shop.shopId} placeholder="Shop id" onChange={(event) => setShops(shops.map((row, rowIndex) => (rowIndex === index ? { ...row, shopId: event.target.value } : row)))} />
          <Switch checked={shop.enabled} aria-label={`Enable ${shop.name}`} onCheckedChange={(checked) => setShops(shops.map((row, rowIndex) => (rowIndex === index ? { ...row, enabled: checked } : row)))} />
        </div>
      ))}
      <div>
        <Button type="button" variant="ghost" onClick={() => void onSave({ ...config, etsy: { ...config.etsy, shops } })}>
          Save shops
        </Button>
      </div>
      <Label htmlFor="etsy-key">Keystring</Label>
      <Input id="etsy-key" className="field" type="password" autoComplete="new-password" value={keystring} placeholder={saved.keySaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setKeystring(event.target.value)} />
      <Label htmlFor="etsy-secret">Shared secret</Label>
      <Input id="etsy-secret" className="field" type="password" autoComplete="new-password" value={sharedSecret} placeholder={saved.secretSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setSharedSecret(event.target.value)} />
      <Label htmlFor="etsy-access">Access token</Label>
      <Input id="etsy-access" className="field" type="password" autoComplete="new-password" value={accessToken} placeholder={saved.accessSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setAccessToken(event.target.value)} />
      <Label htmlFor="etsy-refresh">Refresh token</Label>
      <Input id="etsy-refresh" className="field" type="password" autoComplete="new-password" value={refreshToken} placeholder={saved.refreshSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setRefreshToken(event.target.value)} />
      <div>
        <Button
          type="button"
          variant="ghost"
          onClick={() =>
            void bridge.scansSaveSecrets({ kind: "etsy", keystring, sharedSecret, accessToken, refreshToken }).then((result) => {
              onNote(result.message);
              setKeystring("");
              setSharedSecret("");
              setAccessToken("");
              setRefreshToken("");
              onReload();
            })
          }
        >
          Save Etsy secrets
        </Button>
      </div>
      <Label htmlFor="etsy-import">Import tokens</Label>
      <Textarea id="etsy-import" value={dump} onChange={(event) => setDump(event.target.value)} placeholder={'{"keystring":"","shared_secret":"","access_token":"","refresh_token":"","shop_id":"","shop_name":"Popp Custom Creations"}'} />
      <Button
        type="button"
        data-testid="etsy-import"
        onClick={() =>
          void bridge.scansSaveSecrets({ kind: "etsy-import", text: dump }).then((result) => {
            onNote(result.message);
            if (result.ok) setDump("");
            onReload();
          })
        }
      >
        Import tokens
      </Button>
    </div>
  );
}

function EbayFields({
  saved,
  onNote,
  onReload,
}: {
  saved: ScanSnapshot["ebay"];
  onNote: (note: string) => void;
  onReload: () => void;
}) {
  const bridge = getBridge();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  return (
    <div className="space-y-3">
      <p className="setting-hint">Not running yet. When keys exist, the later client will call Sell Fulfillment getOrders, Commerce Message conversations, and Post-Order inquiry, case, and return search. Nothing is called now.{saved.clientSaved ? " A client id is saved." : ""}</p>
      <Label htmlFor="ebay-id">Client id</Label>
      <Input id="ebay-id" className="field" type="password" autoComplete="new-password" value={clientId} placeholder={saved.clientSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setClientId(event.target.value)} />
      <Label htmlFor="ebay-secret">Client secret</Label>
      <Input id="ebay-secret" className="field" type="password" autoComplete="new-password" value={clientSecret} placeholder={saved.secretSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setClientSecret(event.target.value)} />
      <Label htmlFor="ebay-refresh">Refresh token</Label>
      <Input id="ebay-refresh" className="field" type="password" autoComplete="new-password" value={refreshToken} placeholder={saved.refreshSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setRefreshToken(event.target.value)} />
      <Button type="button" variant="ghost" onClick={() => void bridge.scansSaveSecrets({ kind: "ebay", clientId, clientSecret, refreshToken }).then((result) => { onNote(result.message); setClientId(""); setClientSecret(""); setRefreshToken(""); onReload(); })}>
        Save eBay secrets
      </Button>
    </div>
  );
}

function HttpFields({ source, config, onSave }: { source: ScanSourceView; config: ScanConfig; onSave: (config: ScanConfig) => Promise<void> }) {
  const id = source.id.slice(5);
  const [url, setUrl] = useState(source.url);
  const [jsonPath, setJsonPath] = useState(source.jsonPath);
  const [keyword, setKeyword] = useState(source.keyword);
  useEffect(() => {
    setUrl(source.url);
    setJsonPath(source.jsonPath);
    setKeyword(source.keyword);
  }, [source.id, source.url, source.jsonPath, source.keyword]);
  return (
    <div className="space-y-2">
      <Label htmlFor={`watch-url-${id}`}>URL</Label>
      <Input id={`watch-url-${id}`} className="field" value={url} onChange={(event) => setUrl(event.target.value)} />
      <Label htmlFor={`watch-json-${id}`}>JSON path</Label>
      <Input id={`watch-json-${id}`} className="field" value={jsonPath} placeholder="data.status" onChange={(event) => setJsonPath(event.target.value)} />
      <Label htmlFor={`watch-word-${id}`}>Keyword</Label>
      <Input id={`watch-word-${id}`} className="field" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
      <div className="flex gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={() =>
            void onSave({
              ...config,
              watches: config.watches.map((watch) => (watch.id === id ? { ...watch, url, jsonPath, keyword } : watch)),
            })
          }
        >
          Save watch
        </Button>
        <Button type="button" variant="danger" onClick={() => void onSave({ ...config, watches: config.watches.filter((watch) => watch.id !== id) })}>
          Remove watch
        </Button>
      </div>
      <p className="setting-hint">RSS and Atom alert on a new item. A JSON path or keyword alerts when that value changes. The first run only records a baseline.</p>
    </div>
  );
}

function AddWatch({ snapshot, onSave }: { snapshot: ScanSnapshot; onSave: (config: ScanConfig, message?: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  return (
    <section className="settings-panel space-y-2">
      <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">HTTP / RSS</p>
      <h3 className="font-display text-xl text-[#f4f7fb]">Add a web watch</h3>
      <Input className="field" aria-label="Watch name" placeholder="Name" value={name} onChange={(event) => setName(event.target.value)} />
      <Input className="field" aria-label="Watch URL" placeholder="https://…" value={url} onChange={(event) => setUrl(event.target.value)} />
      <Button
        type="button"
        data-testid="add-watch"
        onClick={() => {
          const config = configFrom(snapshot);
          config.watches.push({ id: `w${Date.now().toString(36)}`, name: name.trim() || "Web watch", bot: "Web", url: url.trim(), jsonPath: "", keyword: "", everyMinutes: 30, enabled: true, wakeBot: "", cron: "", crons: [], xai: false, xaiMode: "off", module: "http" });
          setName("");
          setUrl("");
          void onSave(config, "Watch added.");
        }}
      >
        Add watch
      </Button>
    </section>
  );
}

function StubSecrets({ kind, snapshot, onNote, onReload }: { kind: "canvas" | "imap"; snapshot: ScanSnapshot; onNote: (note: string) => void; onReload: () => void }) {
  const bridge = getBridge();
  const [token, setToken] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  if (kind === "canvas") {
    return (
      <div className="space-y-2">
        <Label htmlFor="canvas-token">Canvas read-only token</Label>
        <Input id="canvas-token" className="field" type="password" autoComplete="new-password" value={token} placeholder={snapshot.canvasSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setToken(event.target.value)} />
        <Button type="button" variant="ghost" onClick={() => void bridge.scansSaveSecrets({ kind: "canvas", token }).then((result) => { onNote(result.message); setToken(""); onReload(); })}>Save Canvas token</Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Label htmlFor="imap-user">Mailbox</Label>
      <Input id="imap-user" className="field" value={user} placeholder={snapshot.imapSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setUser(event.target.value)} />
      <Label htmlFor="imap-password">App password</Label>
      <Input id="imap-password" className="field" type="password" autoComplete="new-password" value={password} placeholder={snapshot.imapSaved ? "Saved on this PC" : "Not saved yet"} onChange={(event) => setPassword(event.target.value)} />
      <Button type="button" variant="ghost" onClick={() => void bridge.scansSaveSecrets({ kind: "imap", user, password }).then((result) => { onNote(result.message); setUser(""); setPassword(""); onReload(); })}>Save mailbox</Button>
    </div>
  );
}

function SummaryKey({ saved, onNote, onSaved }: { saved: boolean; onNote: (note: string) => void; onSaved: () => void }) {
  const bridge = getBridge();
  const [key, setKey] = useState("");
  return (
    <div className="mt-3 space-y-2">
      <Label htmlFor="scan-xai">xAI key for summaries</Label>
      <Input id="scan-xai" className="field" type="password" autoComplete="new-password" value={key} placeholder={saved ? "Saved on this PC. Empty uses the Popp Bot xAI key." : "Optional. Empty uses the Popp Bot xAI key."} onChange={(event) => setKey(event.target.value)} />
      <Button type="button" variant="ghost" onClick={() => void bridge.scansSaveSecrets({ kind: "xai", key, clear: !key.trim() && saved ? false : undefined }).then((result) => { onNote(result.message); setKey(""); onSaved(); })}>
        Save summary key
      </Button>
    </div>
  );
}

function ItemList({ source }: { source: ScanSourceView }) {
  return (
    <div className="space-y-3">
      <div>
        <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">Latest</p>
        {source.items.length ? (
          <ul className="mt-2 space-y-2">
            {source.items.slice(0, 12).map((item) => (
              <li key={item.id} className="text-sm text-[#f4f7fb]">
                {item.important ? "● " : "○ "}
                {item.title}
                <span className="setting-hint block">{item.reason}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="setting-hint mt-2">No items yet.</p>
        )}
      </div>
      <div>
        <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">Events</p>
        {source.events.length ? (
          <ul className="mt-2 space-y-2">
            {source.events.slice(0, 8).map((event) => (
              <li key={event.event_id} className="text-sm text-white/80">
                {event.title}
                <span className="setting-hint block">
                  {event.detected_at}
                  {event.woke_bot ? ` · woke ${event.woke_bot.bot}` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="setting-hint mt-2">No events yet.</p>
        )}
      </div>
    </div>
  );
}

function groupSources(sources: ScanSourceView[]): { bot: string; rows: ScanSourceView[] }[] {
  const groups: { bot: string; rows: ScanSourceView[] }[] = [];
  for (const source of sources) {
    const bot = source.bot || "Scans";
    const group = groups.find((row) => row.bot === bot);
    if (group) group.rows.push(source);
    else groups.push({ bot, rows: [source] });
  }
  return groups;
}

function configFrom(snapshot: ScanSnapshot): ScanConfig {
  const etsy = snapshot.sources.find((source) => source.kind === "etsy");
  const publix = snapshot.sources.find((source) => source.kind === "publix");
  const ebay = snapshot.sources.find((source) => source.kind === "ebay");
  return {
    summaries: snapshot.summaries,
    xaiCapUsd: snapshot.xaiCapUsd,
    etsy: {
      enabled: etsy?.enabled ?? true,
      everyMinutes: etsy?.everyMinutes ?? 5,
      wakeBot: etsy?.wakeBot ?? "Betsy",
      shops: etsy?.shops ?? [],
      shopWakes: [{ bot: "Popp Custom Creations", shop: "Popp Custom Creations" }],
    },
    publix: {
      enabled: publix?.enabled ?? true,
      daily: publix?.daily || "08:00",
      thursday: publix?.thursday || "08:00",
      saturday: publix?.saturday || "08:00",
      saturdayRecheck: publix?.saturdayRecheck ?? true,
      postalCodes: publix?.postalCodes ?? ["34747", "33896"],
      favorites: publix?.favorites ?? [],
      wakeBot: publix?.wakeBot ?? "",
    },
    ebay: { enabled: ebay?.enabled ?? false, everyMinutes: ebay?.everyMinutes ?? 15, wakeBot: ebay?.wakeBot ?? "" },
    watches: snapshot.sources
      .filter((source) => source.watchId)
      .map((source) => ({
        id: source.watchId,
        name: source.name,
        bot: source.bot,
        url: source.url,
        jsonPath: source.jsonPath,
        keyword: source.keyword,
        everyMinutes: source.everyMinutes ?? 60,
        enabled: source.enabled,
        wakeBot: source.wakeBot,
        cron: source.cron,
        crons: source.crons,
        xai: source.xai,
        xaiMode: source.xaiMode,
        module: source.module || "http",
      })),
  };
}

function scheduleText(source: ScanSourceView): string {
  return [source.cron, ...source.crons].filter(Boolean).join("\n");
}

function clampMinutes(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 10;
  return Math.min(1440, Math.max(1, Math.round(parsed)));
}

function stamp(value: string | null): string {
  if (!value) return "—";
  return value.slice(5, 16).replace("T", " ");
}
