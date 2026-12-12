import type Database from "better-sqlite3";
import { parseCaamlBulletins, type RegionBulletin } from "@/lib/avalanche-caaml";

/**
 * Archivio storico dei bollettini valanghe (mai cancellato): una riga per (micro-regione, data, fonte).
 * Si archiviano solo i fornitori con licenza CC BY 4.0 verificata (vedi nota in `avalanche-bulletin.ts`):
 * il testo dei bollettini non si salva, solo grado di pericolo, problemi valanghivi e metadati.
 * Per gli altri fornitori (FR, AT-03/04/05/06/08, DE-BY, SI, ES*, AD, Meteomont) non si archivia finché la licenza non è confermata.
 */
export const ARCHIVE_SOURCES: Record<string, { license: string; attribution: string }> = (() => {
  const ainevaLic = "CC BY 4.0";
  const aineva = (owner: string) =>
    `AINEVA e ${owner} (bollettini.aineva.it, dati aperti). Prodotto sinottico regionale: non sostituisce il bollettino ufficiale.`;
  const euregio = (owner: string) => `${owner} / Euregio via avalanche.report, CC BY 4.0. Contenuto invariato.`;
  return {
    "IT-21": { license: ainevaLic, attribution: aineva("Arpa Piemonte") },
    "IT-23": { license: ainevaLic, attribution: aineva("Regione Valle d'Aosta") },
    "IT-25": { license: ainevaLic, attribution: aineva("ARPA Lombardia") },
    "IT-34": { license: ainevaLic, attribution: aineva("ARPAV Veneto") },
    "IT-36": { license: ainevaLic, attribution: aineva("Regione Friuli Venezia Giulia") },
    "IT-57": { license: ainevaLic, attribution: aineva("Regione Marche") },
    "IT-32-BZ": { license: ainevaLic, attribution: euregio("Provincia autonoma di Bolzano") },
    "IT-32-TN": { license: ainevaLic, attribution: euregio("Provincia autonoma di Trento") },
    "AT-07": { license: ainevaLic, attribution: euregio("Land Tirol") },
    "AT-02": { license: ainevaLic, attribution: "Land Kärnten via avalanche.report, CC BY 4.0. Contenuto invariato." },
    CH: { license: ainevaLic, attribution: "WSL Institute for Snow and Avalanche Research SLF (www.slf.ch), CC BY 4.0. Contenuto invariato." },
  };
})();

export function isArchivable(providerId: string): boolean {
  return providerId in ARCHIVE_SOURCES;
}

export function migrateAvalancheArchive(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS avalanche_bulletin_daily (
      region_id TEXT NOT NULL,
      valid_date TEXT NOT NULL,
      source TEXT NOT NULL,
      region_name TEXT,
      max_danger INTEGER,
      rating_note TEXT,
      ratings_json TEXT NOT NULL,
      problems_json TEXT NOT NULL,
      publication_time TEXT,
      valid_from TEXT,
      valid_until TEXT,
      provider_name TEXT,
      license TEXT NOT NULL,
      attribution TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (region_id, valid_date, source)
    );
    CREATE INDEX IF NOT EXISTS idx_avalanche_bulletin_daily_date ON avalanche_bulletin_daily(valid_date);
  `);
}

/** Salva i bollettini di un file (fornitore + data del file). Upsert: vince la pubblicazione più recente. */
export function archiveBulletins(
  db: Database.Database,
  providerId: string,
  date: string,
  bulletins: RegionBulletin[],
  now = Date.now(),
): number {
  const meta = ARCHIVE_SOURCES[providerId];
  if (!meta || !bulletins.length) return 0;
  const stmt = db.prepare(
    `INSERT INTO avalanche_bulletin_daily (region_id, valid_date, source, region_name, max_danger, rating_note, ratings_json,
       problems_json, publication_time, valid_from, valid_until, provider_name, license, attribution, fetched_at)
     VALUES (@region_id, @valid_date, @source, @region_name, @max_danger, @rating_note, @ratings_json, @problems_json,
       @publication_time, @valid_from, @valid_until, @provider_name, @license, @attribution, @fetched_at)
     ON CONFLICT(region_id, valid_date, source) DO UPDATE SET
       region_name = excluded.region_name, max_danger = excluded.max_danger, rating_note = excluded.rating_note,
       ratings_json = excluded.ratings_json, problems_json = excluded.problems_json,
       publication_time = excluded.publication_time, valid_from = excluded.valid_from, valid_until = excluded.valid_until,
       provider_name = excluded.provider_name, license = excluded.license, attribution = excluded.attribution,
       fetched_at = excluded.fetched_at
     WHERE COALESCE(excluded.publication_time, '') >= COALESCE(avalanche_bulletin_daily.publication_time, '')`,
  );
  let n = 0;
  db.transaction(() => {
    for (const b of bulletins) {
      const res = stmt.run({
        region_id: b.regionId,
        valid_date: date,
        source: providerId,
        region_name: b.regionName,
        max_danger: b.maxDanger,
        rating_note: b.ratingNote,
        ratings_json: JSON.stringify(
          b.ratings.map((r) => ({ level: r.level, raw: r.raw, lower: r.elevation.lower, upper: r.elevation.upper, aspects: r.aspects, period: r.period })),
        ),
        problems_json: JSON.stringify(
          b.problems.map((p) => ({ type: p.type, aspects: p.aspects, lower: p.elevation.lower, upper: p.elevation.upper, size: p.size, period: p.period })),
        ),
        publication_time: b.publicationTime,
        valid_from: b.validFrom,
        valid_until: b.validUntil,
        provider_name: b.provider.name,
        license: meta.license,
        attribution: meta.attribution,
        fetched_at: now,
      });
      n += res.changes;
    }
  })();
  return n;
}

/** Archivia i file CAAML grezzi già scaricati (`{ providerId, date, json }`); ignora i fornitori non archiviabili. */
export function archiveFiles(
  db: Database.Database,
  files: { providerId: string; date: string; json: unknown }[],
  now = Date.now(),
): number {
  let n = 0;
  for (const f of files) {
    if (!isArchivable(f.providerId)) continue;
    n += archiveBulletins(db, f.providerId, f.date, parseCaamlBulletins(f.json), now);
  }
  return n;
}

export type ArchivedBulletinDay = {
  valid_date: string;
  max_danger: number | null;
  rating_note: string | null;
  problems: { type: string; aspects: string[]; lower: string | null; upper: string | null; size: number | null }[];
  provider_name: string | null;
  license: string;
  attribution: string;
};

/** Ultimi giorni archiviati per una micro-regione (più recenti prima di `toDate`, ordine cronologico). */
export function bulletinHistory(db: Database.Database, regionId: string, fromDate: string, toDate: string): ArchivedBulletinDay[] {
  const rows = db
    .prepare(
      `SELECT valid_date, max_danger, rating_note, problems_json, provider_name, license, attribution
         FROM avalanche_bulletin_daily WHERE region_id = ? AND valid_date BETWEEN ? AND ? ORDER BY valid_date`,
    )
    .all(regionId, fromDate, toDate) as (Omit<ArchivedBulletinDay, "problems"> & { problems_json: string })[];
  return rows.map(({ problems_json, ...r }) => ({ ...r, problems: safeJson(problems_json) }));
}

function safeJson(s: string): ArchivedBulletinDay["problems"] {
  try {
    return JSON.parse(s) as ArchivedBulletinDay["problems"];
  } catch {
    return [];
  }
}
