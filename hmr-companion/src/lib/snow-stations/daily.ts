import type Database from "better-sqlite3";
import { seriesSink, stationId, type SeriesPoint } from "@/lib/snow-stations/providers/shared";
import type { SnowProviderId } from "@/lib/snow-stations/types";

/**
 * Storico giornaliero per stazione (`snow_station_daily`), MAI cancellato: base per grafici di stagione e previsione.
 *
 * Semantica delle colonne (giorno = data civile Europe/Rome, YYYY-MM-DD):
 *  - hs_cm   : altezza neve MEDIA del giorno (media dei campioni validi) se `hs_kind` = "mean";
 *              valore giornaliero unico pubblicato dalla fonte (es. MeteoSvizzera htoautd0, GeoSphere sh) se `hs_kind` = "daily".
 *  - hs_max  : massimo dei campioni del giorno (= hs_cm per le fonti solo-giornaliere)
 *  - hn24_cm : neve fresca del giorno stimata come massima risalita dell'HS entro il giorno (mediane orarie, soglia 1 cm);
 *              null per le fonti solo-giornaliere
 *  - ta_min / ta_max : temperatura aria minima / massima del giorno (°C)
 *  - samples : numero di campioni (una riga con più campioni non viene sovrascritta da una con meno: giorni parziali)
 */
export function migrateSnowDaily(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS snow_station_daily (
      station_id TEXT NOT NULL,
      day TEXT NOT NULL,
      hs_cm REAL,
      hs_max REAL,
      hn24_cm REAL,
      ta_min REAL,
      ta_max REAL,
      samples INTEGER NOT NULL DEFAULT 0,
      hs_kind TEXT NOT NULL DEFAULT 'mean',
      source TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (station_id, day)
    );
    CREATE INDEX IF NOT EXISTS idx_snow_station_daily_day ON snow_station_daily(day);
    CREATE TABLE IF NOT EXISTS snow_backfill_progress (
      provider TEXT NOT NULL,
      station_code TEXT NOT NULL,
      done_through TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (provider, station_code)
    );
  `);
}

export type DailyAgg = {
  day: string;
  hsCm: number | null;
  hsMax: number | null;
  hn24Cm: number | null;
  taMin: number | null;
  taMax: number | null;
  samples: number;
  hsKind: "mean" | "daily";
};

const HOUR = 3_600_000;
let romeFmt: Intl.DateTimeFormat | null = null;

/** Data civile Europe/Rome (YYYY-MM-DD) di un istante UTC. */
export function romeDay(t: number): string {
  romeFmt ??= new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" });
  return romeFmt.format(new Date(t));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Aggrega una serie sub-giornaliera in righe giornaliere (una per giorno Rome presente nella serie). */
export function aggregateDaily(series: SeriesPoint[]): DailyAgg[] {
  const byDay = new Map<string, SeriesPoint[]>();
  for (const p of series) {
    if (p.hs == null && p.ta == null) continue;
    const d = romeDay(p.t);
    const arr = byDay.get(d);
    if (arr) arr.push(p);
    else byDay.set(d, [p]);
  }
  const out: DailyAgg[] = [];
  for (const [day, pts] of [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const hs = pts.filter((p) => p.hs != null);
    const ta = pts.filter((p) => p.ta != null).map((p) => p.ta as number);
    let hn: number | null = null;
    if (hs.length >= 2) {
      const hourly = new Map<number, number[]>();
      for (const p of hs) {
        const k = Math.floor(p.t / HOUR);
        const a = hourly.get(k);
        if (a) a.push(p.hs as number);
        else hourly.set(k, [p.hs as number]);
      }
      const meds = [...hourly.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => median(v));
      let min = meds[0];
      let rise = 0;
      for (const m of meds) {
        min = Math.min(min, m);
        rise = Math.max(rise, m - min);
      }
      hn = rise < 1 ? 0 : Math.round(rise);
    }
    out.push({
      day,
      hsCm: hs.length ? r1(hs.reduce((s, p) => s + (p.hs as number), 0) / hs.length) : null,
      hsMax: hs.length ? Math.max(...hs.map((p) => p.hs as number)) : null,
      hn24Cm: hn,
      taMin: ta.length ? r1(Math.min(...ta)) : null,
      taMax: ta.length ? r1(Math.max(...ta)) : null,
      samples: pts.length,
      hsKind: "mean",
    });
  }
  return out;
}

/** Upsert idempotente: una riga esistente con più campioni non viene peggiorata da una parziale. */
export function upsertDaily(
  db: Database.Database,
  provider: SnowProviderId,
  code: string,
  rows: DailyAgg[],
  now = Date.now(),
): void {
  if (!rows.length) return;
  const stmt = db.prepare(
    `INSERT INTO snow_station_daily (station_id, day, hs_cm, hs_max, hn24_cm, ta_min, ta_max, samples, hs_kind, source, updated_at)
     VALUES (@station_id, @day, @hs_cm, @hs_max, @hn24_cm, @ta_min, @ta_max, @samples, @hs_kind, @source, @updated_at)
     ON CONFLICT(station_id, day) DO UPDATE SET
       hs_cm = excluded.hs_cm, hs_max = excluded.hs_max, hn24_cm = excluded.hn24_cm,
       ta_min = COALESCE(excluded.ta_min, snow_station_daily.ta_min),
       ta_max = COALESCE(excluded.ta_max, snow_station_daily.ta_max),
       samples = excluded.samples, hs_kind = excluded.hs_kind, source = excluded.source, updated_at = excluded.updated_at
     WHERE excluded.samples >= snow_station_daily.samples`,
  );
  const id = stationId(provider, code);
  db.transaction(() => {
    for (const r of rows) {
      stmt.run({
        station_id: id,
        day: r.day,
        hs_cm: r.hsCm,
        hs_max: r.hsMax,
        hn24_cm: r.hn24Cm,
        ta_min: r.taMin,
        ta_max: r.taMax,
        samples: r.samples,
        hs_kind: r.hsKind,
        source: provider,
        updated_at: now,
      });
    }
  })();
}

/** Aggrega e salva una serie sub-giornaliera. */
export function upsertDailyFromSeries(db: Database.Database, provider: SnowProviderId, code: string, series: SeriesPoint[]): void {
  upsertDaily(db, provider, code, aggregateDaily(series));
}

/** Installa l'hook: ogni serie scaricata dai provider alimenta lo storico giornaliero. Idempotente. */
export function installDailySink(db: Database.Database): void {
  seriesSink.current = (provider, code, series) => upsertDailyFromSeries(db, provider, code, series);
}

/**
 * Travasa le letture già presenti in `snow_observations` (che si cancellano dopo 7 giorni) nello storico giornaliero.
 * Una riga per giorno con HS medio/max e T min/max dei punti salvati; non sovrascrive aggregati migliori.
 */
export function rollupObservationsToDaily(db: Database.Database, now = Date.now()): number {
  const rows = db
    .prepare(`SELECT station_id, observed_at, hs_cm, hn24_cm, ta_c FROM snow_observations ORDER BY station_id, observed_at`)
    .all() as { station_id: string; observed_at: number; hs_cm: number | null; hn24_cm: number | null; ta_c: number | null }[];
  const groups = new Map<string, { id: string; day: string; hs: number[]; ta: number[]; hn: number | null }>();
  for (const r of rows) {
    const day = romeDay(r.observed_at);
    const k = `${r.station_id}|${day}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { id: r.station_id, day, hs: [], ta: [], hn: null }));
    if (r.hs_cm != null) g.hs.push(r.hs_cm);
    if (r.ta_c != null) g.ta.push(r.ta_c);
    if (r.hn24_cm != null) g.hn = Math.max(g.hn ?? 0, r.hn24_cm);
  }
  const stmt = db.prepare(
    `INSERT INTO snow_station_daily (station_id, day, hs_cm, hs_max, hn24_cm, ta_min, ta_max, samples, hs_kind, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'mean', ?, ?)
     ON CONFLICT(station_id, day) DO NOTHING`,
  );
  let n = 0;
  db.transaction(() => {
    for (const g of groups.values()) {
      if (!g.hs.length && !g.ta.length) continue;
      const res = stmt.run(
        g.id,
        g.day,
        g.hs.length ? r1(g.hs.reduce((a, b) => a + b, 0) / g.hs.length) : null,
        g.hs.length ? Math.max(...g.hs) : null,
        g.hn,
        g.ta.length ? r1(Math.min(...g.ta)) : null,
        g.ta.length ? r1(Math.max(...g.ta)) : null,
        g.hs.length + g.ta.length,
        g.id.split(":")[0],
        now,
      );
      n += res.changes;
    }
  })();
  return n;
}

export type DailyRow = {
  day: string;
  hs_cm: number | null;
  hs_max: number | null;
  hn24_cm: number | null;
  ta_min: number | null;
  ta_max: number | null;
  samples: number;
};

/** Righe giornaliere di una stazione tra due date incluse (YYYY-MM-DD), ordinate per giorno. */
export function dailyForStation(db: Database.Database, id: string, fromDay: string, toDay: string): DailyRow[] {
  return db
    .prepare(
      `SELECT day, hs_cm, hs_max, hn24_cm, ta_min, ta_max, samples FROM snow_station_daily
       WHERE station_id = ? AND day BETWEEN ? AND ? ORDER BY day`,
    )
    .all(id, fromDay, toDay) as DailyRow[];
}

/** Primo giorno della stagione invernale corrente (1 ottobre). */
export function seasonStartDay(now = Date.now()): string {
  const d = romeDay(now);
  const y = Number(d.slice(0, 4));
  return Number(d.slice(5, 7)) >= 10 ? `${y}-10-01` : `${y - 1}-10-01`;
}
