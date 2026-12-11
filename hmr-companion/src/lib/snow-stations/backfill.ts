import type Database from "better-sqlite3";
import { parseBolzanoSeries } from "@/lib/snow-stations/providers/bolzano";
import { parseLombardiaSeries, sensorIndex } from "@/lib/snow-stations/providers/arpa-lombardia";
import { parseSlfSeries } from "@/lib/snow-stations/providers/slf";
import { splitCsvLine } from "@/lib/snow-stations/providers/meteoswiss";
import { aggregateDaily, romeDay, upsertDaily, type DailyAgg } from "@/lib/snow-stations/daily";
import {
  cleanHs,
  cleanTa,
  fetchJson,
  fetchText,
  romeLocalToUtc,
  sleep,
  type SeriesPoint,
} from "@/lib/snow-stations/providers/shared";
import { haversineKm } from "@/lib/snow-stations/types";
import { stationCodes } from "@/lib/snow-stations/store";
import type { SnowProviderId } from "@/lib/snow-stations/types";

/**
 * Backfill storico (idempotente, riprendibile, con rate limit) dello storico giornaliero.
 *
 * Copertura per provider (verificata il 2026-12-11):
 *  - geosphere     : dataset `klima-v2-1d` (GeoSphere Austria, CC BY 4.0): `sh` altezza neve giornaliera + T min/max, decenni di storia.
 *  - meteoswiss    : file giornalieri `ogd-smn_*_d_recent|historical.csv` (OGD-CH, CC BY 4.0): htoautd0 + tre200dn/dx.
 *  - arpa-lombardia: dataset Socrata `647i-nhxk` (CC0), serie a 10 min dal 2023-05-30.
 *  - bolzano       : Open Data Hub mobility API con intervallo di date (CC0), 10 min.
 *  - slf           : l'API pubblica IMIS espone al massimo 7 giorni: nessuno storico più lungo (serve richiesta ai dati SLF).
 *  - meteotrentino : nessuna API storica aperta (solo ultime ~38 h): non supportato.
 */
export type BackfillProviderId = Exclude<SnowProviderId, "meteotrentino">;

export const BACKFILL_LICENSE: Record<BackfillProviderId, string> = {
  geosphere: "CC BY 4.0 - GeoSphere Austria (dataset klima-v2-1d)",
  meteoswiss: "CC BY 4.0 (OGD-CH) - MeteoSwiss (ogd-smn, dati giornalieri)",
  "arpa-lombardia": "CC0 1.0 - ARPA Lombardia (dati.lombardia.it, 647i-nhxk)",
  bolzano: "CC0 1.0 - Provincia autonoma di Bolzano (Open Data Hub)",
  slf: "CC BY 4.0 - SLF IMIS (solo ultimi 7 giorni via API pubblica)",
};

const PAUSE_MS = 600;
const DAY = 86_400_000;
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Inizio (UTC) del giorno civile Rome `day`. */
export function dayStartUtc(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return romeLocalToUtc(y, m, d, 0, 0);
}
export function addDays(day: string, n: number): string {
  return ymd(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + n * DAY);
}

type RangeFetcher = {
  /** Stazioni per richiesta. */
  chunk: number;
  /** Giorni per richiesta. */
  windowDays: number;
  fetch: (codes: string[], from: string, to: string, ctx: FetchCtx) => Promise<Map<string, DailyAgg[]>>;
};

type FetchCtx = { coords: (code: string) => { lat: number; lng: number; ele: number | null } | null };

type KlimaStation = { id: number; lat: number; lon: number; altitude: number | null };
let klimaMeta: KlimaStation[] | null = null;

/** I codici TAWES non coincidono con quelli del dataset climatico: si abbina per posizione (< 400 m) e quota (< 60 m). */
async function klimaIdFor(code: string, ctx: FetchCtx): Promise<number | null> {
  const c = ctx.coords(code);
  if (!c) return null;
  klimaMeta ??= ((await fetchJson("https://dataset.api.hub.geosphere.at/v1/station/historical/klima-v2-1d/metadata", { timeoutMs: 60_000 })) as { stations: KlimaStation[] }).stations;
  let best: { id: number; d: number } | null = null;
  for (const k of klimaMeta) {
    const d = haversineKm(c.lat, c.lng, k.lat, k.lon);
    if (d > 0.4 || (c.ele != null && k.altitude != null && Math.abs(c.ele - k.altitude) > 60)) continue;
    if (!best || d < best.d) best = { id: k.id, d };
  }
  return best?.id ?? null;
}

function fromSeries(series: Map<string, SeriesPoint[]>, from: string, to: string): Map<string, DailyAgg[]> {
  const t0 = dayStartUtc(from);
  const t1 = dayStartUtc(addDays(to, 1));
  const out = new Map<string, DailyAgg[]>();
  for (const [code, pts] of series) out.set(code, aggregateDaily(pts.filter((p) => p.t >= t0 && p.t < t1)));
  return out;
}

const FETCHERS: Record<BackfillProviderId, RangeFetcher> = {
  geosphere: {
    chunk: 100,
    windowDays: 366,
    async fetch(codes, from, to, ctx) {
      const klimaToCode = new Map<string, string>();
      for (const c of codes) {
        const k = await klimaIdFor(c, ctx);
        if (k != null) klimaToCode.set(String(k), c);
      }
      if (!klimaToCode.size) return new Map();
      const url =
        `https://dataset.api.hub.geosphere.at/v1/station/historical/klima-v2-1d?parameters=sh,tlmin,tlmax` +
        `&station_ids=${[...klimaToCode.keys()].join(",")}&start=${from}&end=${to}`;
      const json = (await fetchJson(url, { timeoutMs: 90_000 })) as {
        timestamps?: string[];
        features?: { properties?: { station?: string | number; parameters?: Record<string, { data?: (number | null)[] }> } }[];
      };
      const out = new Map<string, DailyAgg[]>();
      const days = (json.timestamps ?? []).map((s) => s.slice(0, 10));
      for (const f of json.features ?? []) {
        const code = f.properties?.station != null ? (klimaToCode.get(String(f.properties.station)) ?? null) : null;
        if (!code) continue;
        const p = f.properties?.parameters ?? {};
        const rows: DailyAgg[] = [];
        days.forEach((day, i) => {
          const hs = cleanHs(p.sh?.data?.[i]);
          const tmin = cleanTa(p.tlmin?.data?.[i]);
          const tmax = cleanTa(p.tlmax?.data?.[i]);
          if (hs == null && tmin == null && tmax == null) return;
          rows.push({ day, hsCm: hs, hsMax: hs, hn24Cm: null, taMin: tmin, taMax: tmax, samples: 1, hsKind: "daily" });
        });
        out.set(code, rows);
      }
      return out;
    },
  },
  meteoswiss: {
    chunk: 1,
    windowDays: 100_000,
    async fetch(codes, from, to) {
      const out = new Map<string, DailyAgg[]>();
      for (const code of codes) {
        const a = code.toLowerCase().replace(/[^a-z0-9]/g, "");
        const base = `https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/${a}/ogd-smn_${a}_d_`;
        const files = from < `${new Date().getUTCFullYear()}-01-01` ? ["historical", "recent"] : ["recent"];
        const rows = new Map<string, DailyAgg>();
        for (const kind of files) {
          let text: string;
          try {
            text = await fetchText(`${base}${kind}.csv`, { encoding: "windows-1252", timeoutMs: 90_000 });
          } catch {
            continue; // file assente (es. stazione nuova senza historical)
          }
          const lines = text.split(/\r?\n/).filter(Boolean);
          const h = splitCsvLine(lines[0] ?? "");
          const [iT, iHs, iMin, iMax] = ["reference_timestamp", "htoautd0", "tre200dn", "tre200dx"].map((c) => h.indexOf(c));
          if (iT < 0 || iHs < 0) continue;
          for (const line of lines.slice(1)) {
            const f = splitCsvLine(line);
            const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(f[iT] ?? "");
            if (!m) continue;
            const day = `${m[3]}-${m[2]}-${m[1]}`;
            if (day < from || day > to) continue;
            const hs = cleanHs(f[iHs]);
            const tmin = iMin >= 0 ? cleanTa(f[iMin]) : null;
            const tmax = iMax >= 0 ? cleanTa(f[iMax]) : null;
            if (hs == null && tmin == null && tmax == null) continue;
            rows.set(day, { day, hsCm: hs, hsMax: hs, hn24Cm: null, taMin: tmin, taMax: tmax, samples: 1, hsKind: "daily" });
          }
          await sleep(PAUSE_MS);
        }
        out.set(code, [...rows.values()].sort((x, y) => x.day.localeCompare(y.day)));
      }
      return out;
    },
  },
  "arpa-lombardia": {
    chunk: 12,
    windowDays: 5,
    async fetch(codes, from, to) {
      const HOST = "https://www.dati.lombardia.it/resource";
      const clean = (c: string) => `'${c.replace(/[^0-9A-Za-z_-]/g, "")}'`;
      const sensors = await fetchJson(
        `${HOST}/nf78-nj6b.json?` +
          new URLSearchParams({
            $where: `idstazione in(${codes.map(clean).join(",")}) and tipologia in('Altezza Neve','Temperatura')`,
            $limit: "5000",
          }),
      );
      const index = sensorIndex(sensors);
      if (!index.size) return new Map();
      const ids = [...index.keys()].map(clean).join(",");
      // il dataset è in ora solare UTC+1 (naive)
      const fmt = (t: number) => new Date(t + 3_600_000).toISOString().slice(0, 19);
      const lo = fmt(dayStartUtc(from));
      const hi = fmt(dayStartUtc(addDays(to, 1)));
      const all: unknown[] = [];
      for (let offset = 0; ; offset += 50_000) {
        const page = (await fetchJson(
          `${HOST}/647i-nhxk.json?` +
            new URLSearchParams({
              $where: `idsensore in(${ids}) and data >= '${lo}' and data < '${hi}'`,
              $order: "data",
              $limit: "50000",
              $offset: String(offset),
            }),
          { timeoutMs: 90_000 },
        )) as unknown[];
        all.push(...page);
        if (page.length < 50_000) break;
        await sleep(PAUSE_MS);
      }
      return fromSeries(parseLombardiaSeries(all, index), from, to);
    },
  },
  bolzano: {
    chunk: 10,
    windowDays: 5,
    async fetch(codes, from, to) {
      const a = new Date(dayStartUtc(from)).toISOString();
      const b = new Date(dayStartUtc(addDays(to, 1))).toISOString();
      const where = `scode.in.(${codes.map((c) => c.replace(/[^0-9A-Za-z_-]/g, "")).join(",")}),mvalue.neq.null`;
      const url =
        `https://mobility.api.opendatahub.com/v2/flat/MeteoStation/snow-level,air-temperature/${a}/${b}?` +
        `where=${encodeURIComponent(where)}&select=scode,tname,mvalue,mvalidtime&limit=-1&shownull=false`;
      return fromSeries(parseBolzanoSeries(await fetchJson(url, { timeoutMs: 120_000, retries: 5 })), from, to);
    },
  },
  slf: {
    chunk: 1,
    windowDays: 100_000, // l'API restituisce comunque solo gli ultimi 7 giorni
    async fetch(codes, from, to) {
      const out = new Map<string, DailyAgg[]>();
      for (const code of codes) {
        const rows = await fetchJson(`https://measurement-api.slf.ch/public/api/imis/station/${encodeURIComponent(code)}/measurements?period_in_days=7`);
        for (const [k, v] of fromSeries(parseSlfSeries(rows, code), from, to)) out.set(k, v);
        await sleep(PAUSE_MS);
      }
      return out;
    },
  },
};

export type BackfillOpts = {
  provider: BackfillProviderId;
  /** YYYY-MM-DD (default: inizio stagione corrente). */
  from: string;
  /** YYYY-MM-DD (default: ieri). */
  to?: string;
  /** Limita il numero di stazioni (test). */
  maxStations?: number;
  /** Ignora il progresso salvato. */
  force?: boolean;
  log?: (msg: string) => void;
};

export type BackfillResult = { provider: string; stations: number; days: number; requests: number; skipped: number; errors: number };

/** Stagione di partenza per i dati: l'1 ottobre. */
export function defaultFrom(now = Date.now()): string {
  const d = romeDay(now);
  const y = Number(d.slice(0, 4));
  return Number(d.slice(5, 7)) >= 10 ? `${y}-10-01` : `${y - 1}-10-01`;
}

export async function runBackfill(db: Database.Database, opts: BackfillOpts): Promise<BackfillResult> {
  const f = FETCHERS[opts.provider];
  const log = opts.log ?? (() => {});
  const to = opts.to ?? addDays(romeDay(Date.now()), -1);
  const res: BackfillResult = { provider: opts.provider, stations: 0, days: 0, requests: 0, skipped: 0, errors: 0 };
  let codes = stationCodes(db, opts.provider as SnowProviderId);
  if (opts.maxStations) codes = codes.slice(0, opts.maxStations);
  res.stations = codes.length;
  const coordStmt = db.prepare(`SELECT lat, lng, elevation_m AS ele FROM snow_stations WHERE id = ?`);
  const ctx: FetchCtx = { coords: (code) => (coordStmt.get(`${opts.provider}:${code}`) as ReturnType<FetchCtx["coords"]>) ?? null };
  const prog = db.prepare(`SELECT station_code, done_through FROM snow_backfill_progress WHERE provider = ?`);
  const setProg = db.prepare(
    `INSERT INTO snow_backfill_progress (provider, station_code, done_through, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(provider, station_code) DO UPDATE SET done_through = excluded.done_through, updated_at = excluded.updated_at
     WHERE excluded.done_through > snow_backfill_progress.done_through OR ? = 1`,
  );
  const done = new Map((prog.all(opts.provider) as { station_code: string; done_through: string }[]).map((r) => [r.station_code, r.done_through]));
  // raggruppa le stazioni per punto di ripartenza così le richieste restano a blocchi
  const startOf = (c: string) => {
    const d = done.get(c);
    if (opts.force || !d) return opts.from;
    const next = addDays(d, 1);
    return next > opts.from ? next : opts.from;
  };
  const pending = codes.filter((c) => startOf(c) <= to);
  res.skipped = codes.length - pending.length;
  for (let i = 0; i < pending.length; i += f.chunk) {
    const chunk = pending.slice(i, i + f.chunk);
    let start = chunk.map(startOf).sort()[0];
    while (start <= to) {
      const end = [addDays(start, f.windowDays - 1), to].sort()[0];
      try {
        const data = await f.fetch(chunk, start, end, ctx);
        res.requests++;
        for (const code of chunk) {
          const rows = data.get(code) ?? [];
          upsertDaily(db, opts.provider as SnowProviderId, code, rows);
          res.days += rows.length;
          setProg.run(opts.provider, code, end, Date.now(), opts.force ? 1 : 0);
        }
        log(`${opts.provider}: ${chunk.length} stazioni ${start}..${end} -> ${[...data.values()].reduce((n, r) => n + r.length, 0)} giorni`);
      } catch (e) {
        res.errors++;
        log(`${opts.provider}: errore ${start}..${end}: ${e instanceof Error ? e.message : e}`);
        break; // il progresso non avanza: al prossimo lancio riparte da qui
      }
      start = addDays(end, 1);
      await sleep(PAUSE_MS);
    }
  }
  return res;
}
