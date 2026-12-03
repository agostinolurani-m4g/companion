import type Database from "better-sqlite3";
import type { IncidentActivity } from "@/lib/avalanche-incidents/types";

/**
 * Incidenti da valanga storici (SLF, camptocamp xreports se abilitati).
 * Licenza e attribuzione per riga; `description` solo se la licenza consente di riportare il testo.
 */
export function migrateAvalancheIncidents(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS avalanche_incidents (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      date TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      elevation REAL,
      aspect TEXT,
      danger_level INTEGER,
      caught INTEGER,
      buried INTEGER,
      killed INTEGER,
      activity TEXT,
      place TEXT,
      description TEXT,
      url TEXT NOT NULL,
      license TEXT NOT NULL,
      attribution TEXT NOT NULL,
      non_commercial INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_avalanche_incidents_latlng ON avalanche_incidents(lat, lng);
    CREATE INDEX IF NOT EXISTS idx_avalanche_incidents_date ON avalanche_incidents(date);
    CREATE INDEX IF NOT EXISTS idx_avalanche_incidents_source ON avalanche_incidents(source);
  `);
}

/** Riga pronta per l'inserimento (output dei parser in `sources/*`). */
export type IncidentRow = {
  source: string;
  extId: string;
  date: string;
  lat: number;
  lng: number;
  elevation: number | null;
  aspect: string | null;
  danger_level: number | null;
  caught: number | null;
  buried: number | null;
  killed: number | null;
  activity: IncidentActivity | null;
  place: string | null;
  description: string | null;
  url: string;
  license: string;
  attribution: string;
  non_commercial: boolean;
};

/** Upsert idempotente a lotti; ritorna il numero di righe scritte. */
export function upsertIncidents(db: Database.Database, rows: IncidentRow[], now = Date.now()): number {
  const stmt = db.prepare(
    `INSERT INTO avalanche_incidents (id, source, date, lat, lng, elevation, aspect, danger_level, caught, buried, killed,
       activity, place, description, url, license, attribution, non_commercial, updated_at)
     VALUES (@id, @source, @date, @lat, @lng, @elevation, @aspect, @danger_level, @caught, @buried, @killed,
       @activity, @place, @description, @url, @license, @attribution, @non_commercial, @updated_at)
     ON CONFLICT(id) DO UPDATE SET
       date = excluded.date, lat = excluded.lat, lng = excluded.lng, elevation = excluded.elevation,
       aspect = excluded.aspect, danger_level = excluded.danger_level, caught = excluded.caught,
       buried = excluded.buried, killed = excluded.killed, activity = excluded.activity, place = excluded.place,
       description = excluded.description, url = excluded.url, license = excluded.license,
       attribution = excluded.attribution, non_commercial = excluded.non_commercial, updated_at = excluded.updated_at`,
  );
  const tx = db.transaction((list: IncidentRow[]) => {
    for (const r of list) {
      stmt.run({
        id: `${r.source}:${r.extId}`,
        source: r.source,
        date: r.date,
        lat: r.lat,
        lng: r.lng,
        elevation: r.elevation,
        aspect: r.aspect,
        danger_level: r.danger_level,
        caught: r.caught,
        buried: r.buried,
        killed: r.killed,
        activity: r.activity,
        place: r.place,
        description: r.description,
        url: r.url,
        license: r.license,
        attribution: r.attribution,
        non_commercial: r.non_commercial ? 1 : 0,
        updated_at: now,
      });
    }
  });
  tx(rows);
  return rows.length;
}
