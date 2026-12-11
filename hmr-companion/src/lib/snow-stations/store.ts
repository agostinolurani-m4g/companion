import type Database from "better-sqlite3";
import { haversineKm, type SnowProviderId, type SnowStationDto } from "@/lib/snow-stations/types";
import { migrateSnowDaily } from "@/lib/snow-stations/daily";
import { stationId, type SnowObservation, type StationMeta } from "@/lib/snow-stations/providers/shared";

/**
 * Stazioni nivo-meteo automatiche (anagrafica) e loro letture recenti.
 * Licenza, attribuzione e URL fonte sono salvati per stazione. Le letture tengono 7 giorni di storia
 * per (stazione, istante); la lettura "attuale" è la più recente.
 */
export function migrateSnowStations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS snow_stations (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      elevation_m REAL,
      license TEXT NOT NULL,
      attribution TEXT NOT NULL,
      source_url TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_snow_stations_latlng ON snow_stations(lat, lng);
    CREATE INDEX IF NOT EXISTS idx_snow_stations_provider ON snow_stations(provider);
    CREATE TABLE IF NOT EXISTS snow_observations (
      station_id TEXT NOT NULL,
      observed_at INTEGER NOT NULL,
      hs_cm REAL,
      hn24_cm REAL,
      hn72_cm REAL,
      ta_c REAL,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (station_id, observed_at)
    );
  `);
  // storico giornaliero a lungo termine (mai cancellato): le letture sopra si potano a 7 giorni
  migrateSnowDaily(db);
}

const HISTORY_MS = 7 * 86_400_000;

export function upsertSnowStations(db: Database.Database, stations: StationMeta[], now = Date.now()): void {
  const stmt = db.prepare(
    `INSERT INTO snow_stations (id, provider, code, name, lat, lng, elevation_m, license, attribution, source_url, updated_at)
     VALUES (@id, @provider, @code, @name, @lat, @lng, @elevation_m, @license, @attribution, @source_url, @updated_at)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, lat = excluded.lat, lng = excluded.lng, elevation_m = excluded.elevation_m,
       license = excluded.license, attribution = excluded.attribution, source_url = excluded.source_url,
       updated_at = excluded.updated_at`,
  );
  db.transaction(() => {
    for (const s of stations) {
      stmt.run({
        id: stationId(s.provider, s.code),
        provider: s.provider,
        code: s.code,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        elevation_m: s.elevationM,
        license: s.license,
        attribution: s.attribution,
        source_url: s.sourceUrl,
        updated_at: now,
      });
    }
  })();
}

export function upsertSnowObservations(db: Database.Database, obs: SnowObservation[], now = Date.now()): void {
  const ins = db.prepare(
    `INSERT INTO snow_observations (station_id, observed_at, hs_cm, hn24_cm, hn72_cm, ta_c, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(station_id, observed_at) DO UPDATE SET
       hs_cm = excluded.hs_cm, hn24_cm = excluded.hn24_cm, hn72_cm = excluded.hn72_cm,
       ta_c = excluded.ta_c, fetched_at = excluded.fetched_at`,
  );
  const prune = db.prepare(`DELETE FROM snow_observations WHERE station_id = ? AND observed_at < ?`);
  db.transaction(() => {
    for (const o of obs) {
      const id = stationId(o.provider, o.code);
      ins.run(id, o.observedAt, o.hsCm, o.hn24Cm, o.hn72Cm, o.taC, now);
      prune.run(id, o.observedAt - HISTORY_MS);
    }
  })();
}

type Row = {
  id: string;
  provider: SnowProviderId;
  code: string;
  name: string;
  lat: number;
  lng: number;
  elevation_m: number | null;
  license: string;
  attribution: string;
  source_url: string;
  observed_at: number | null;
  hs_cm: number | null;
  hn24_cm: number | null;
  hn72_cm: number | null;
  ta_c: number | null;
};

/** Stazioni entro `radiusKm` da un punto, ordinate per distanza, con l'ultima lettura salvata. */
export function stationsNear(
  db: Database.Database,
  lat: number,
  lng: number,
  radiusKm: number,
  limit: number,
): SnowStationDto[] {
  const dLat = radiusKm / 111.2;
  const dLng = radiusKm / (111.2 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const rows = db
    .prepare(
      `SELECT s.id, s.provider, s.code, s.name, s.lat, s.lng, s.elevation_m, s.license, s.attribution, s.source_url,
              o.observed_at, o.hs_cm, o.hn24_cm, o.hn72_cm, o.ta_c
         FROM snow_stations s
         LEFT JOIN snow_observations o
           ON o.station_id = s.id
          AND o.observed_at = (SELECT MAX(observed_at) FROM snow_observations WHERE station_id = s.id)
        WHERE s.lat BETWEEN ? AND ? AND s.lng BETWEEN ? AND ?`,
    )
    .all(lat - dLat, lat + dLat, lng - dLng, lng + dLng) as Row[];
  return rows
    .map((r) => ({
      id: r.id,
      provider: r.provider,
      code: r.code,
      name: r.name,
      lat: r.lat,
      lng: r.lng,
      elevation_m: r.elevation_m,
      distance_km: Math.round(haversineKm(lat, lng, r.lat, r.lng) * 10) / 10,
      license: r.license,
      attribution: r.attribution,
      source_url: r.source_url,
      hs_cm: r.hs_cm,
      hn24_cm: r.hn24_cm,
      hn72_cm: r.hn72_cm,
      ta_c: r.ta_c,
      observed_at: r.observed_at,
    }))
    .filter((s) => s.distance_km <= radiusKm)
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, limit);
}

/** Codici delle stazioni di un provider (per scaricare le letture in blocco). */
export function stationCodes(db: Database.Database, provider: SnowProviderId): string[] {
  return (db.prepare(`SELECT code FROM snow_stations WHERE provider = ?`).all(provider) as { code: string }[]).map(
    (r) => r.code,
  );
}

export function countStations(db: Database.Database, provider: SnowProviderId): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM snow_stations WHERE provider = ?`).get(provider) as { n: number }).n;
}
