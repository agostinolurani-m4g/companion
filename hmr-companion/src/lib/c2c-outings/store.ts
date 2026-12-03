import type Database from "better-sqlite3";
import {
  C2C_OUTING_LICENSE,
  c2cPointWgs84,
  mercator3857ToWgs84,
  type C2cOutingDetail,
  type C2cOutingLocale,
  type C2cOutingSummary,
} from "@/lib/camptocamp";
import type { C2cOutingDto } from "@/lib/c2c-outings/types";

/**
 * Uscite camptocamp salvate in locale. Due livelli:
 * - riga da elenco (data, valutazione, quote, autore) — economica, per la mappa delle uscite recenti;
 * - dettaglio (`detail_at` valorizzato): testi originali, neve, segnali valanghe, traccia GPS, itinerari collegati.
 * Licenza per riga (oggi sempre CC-BY-NC-ND 3.0): i testi non vanno tradotti né riassunti.
 */
export function migrateC2cOutings(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS c2c_outings (
      id INTEGER PRIMARY KEY,
      date_start TEXT NOT NULL,
      date_end TEXT,
      activities TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      lang TEXT,
      author TEXT,
      lat REAL,
      lng REAL,
      condition_rating TEXT,
      elevation_max REAL,
      height_diff_up REAL,
      ski_rating TEXT,
      img_count INTEGER NOT NULL DEFAULT 0,
      has_track INTEGER NOT NULL DEFAULT 0,
      snow_quality TEXT,
      snow_quantity TEXT,
      avalanche_signs TEXT,
      snow_up_m REAL,
      snow_down_m REAL,
      access_condition TEXT,
      lift_status TEXT,
      frequentation TEXT,
      partial_trip INTEGER NOT NULL DEFAULT 0,
      conditions TEXT,
      weather TEXT,
      avalanches TEXT,
      track_geojson TEXT,
      license TEXT NOT NULL,
      license_url TEXT,
      detail_at INTEGER,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_c2c_outings_date ON c2c_outings(date_start);
    CREATE INDEX IF NOT EXISTS idx_c2c_outings_latlng ON c2c_outings(lat, lng);
    CREATE TABLE IF NOT EXISTS c2c_outing_routes (
      outing_id INTEGER NOT NULL,
      route_id INTEGER NOT NULL,
      PRIMARY KEY (outing_id, route_id)
    );
    CREATE INDEX IF NOT EXISTS idx_c2c_outing_routes_route ON c2c_outing_routes(route_id);
  `);
}

type OutingRow = {
  id: number;
  date_start: string;
  date_end: string | null;
  title: string;
  lang: string | null;
  author: string | null;
  condition_rating: string | null;
  elevation_max: number | null;
  height_diff_up: number | null;
  ski_rating: string | null;
  img_count: number;
  has_track: number;
  snow_quality: string | null;
  snow_quantity: string | null;
  avalanche_signs: string | null;
  snow_up_m: number | null;
  snow_down_m: number | null;
  access_condition: string | null;
  lift_status: string | null;
  frequentation: string | null;
  partial_trip: number;
  conditions: string | null;
  weather: string | null;
  avalanches: string | null;
  license: string;
  license_url: string | null;
  detail_at: number | null;
};

const LANG_PREF = ["it", "en", "fr", "de", "es", "ca", "eu", "sl", "zh"];

function pickLocale<T extends { lang: string }>(locales: T[]): T | null {
  for (const l of LANG_PREF) {
    const hit = locales.find((x) => x.lang === l);
    if (hit) return hit;
  }
  return locales[0] ?? null;
}

const clean = (s: string | null | undefined): string | null => {
  const t = s?.trim();
  return t ? t : null;
};

/** Upsert dal risultato di ricerca (non tocca i campi di dettaglio). */
export function upsertOutingSummary(db: Database.Database, o: C2cOutingSummary, now = Date.now()): void {
  const loc = pickLocale(o.locales ?? []);
  const pt = c2cPointWgs84(o.geometry?.geom);
  db.prepare(
    `INSERT INTO c2c_outings (id, date_start, date_end, activities, title, lang, author, lat, lng, condition_rating,
       elevation_max, height_diff_up, ski_rating, img_count, has_track, license, license_url, updated_at)
     VALUES (@id, @date_start, @date_end, @activities, @title, @lang, @author, @lat, @lng, @condition_rating,
       @elevation_max, @height_diff_up, @ski_rating, @img_count, @has_track, @license, @license_url, @updated_at)
     ON CONFLICT(id) DO UPDATE SET
       date_start = excluded.date_start, date_end = excluded.date_end, activities = excluded.activities,
       title = excluded.title, lang = excluded.lang, author = excluded.author, lat = excluded.lat, lng = excluded.lng,
       condition_rating = excluded.condition_rating, elevation_max = excluded.elevation_max,
       height_diff_up = excluded.height_diff_up, ski_rating = excluded.ski_rating, img_count = excluded.img_count,
       has_track = excluded.has_track, license = excluded.license, license_url = excluded.license_url,
       updated_at = excluded.updated_at`,
  ).run({
    id: o.document_id,
    date_start: o.date_start,
    date_end: o.date_end ?? null,
    activities: (o.activities ?? []).join(","),
    title: loc?.title ?? "",
    lang: loc?.lang ?? null,
    author: o.author?.name ?? null,
    lat: pt?.[1] ?? null,
    lng: pt?.[0] ?? null,
    condition_rating: o.condition_rating ?? null,
    elevation_max: o.elevation_max ?? null,
    height_diff_up: o.height_diff_up ?? null,
    ski_rating: o.ski_rating ?? null,
    img_count: o.img_count ?? 0,
    has_track: o.geometry?.has_geom_detail ? 1 : 0,
    license: o.license?.id ?? C2C_OUTING_LICENSE,
    license_url: o.license?.url ?? null,
    updated_at: now,
  });
}

/** Traccia camptocamp (EPSG:3857) → geometria WGS84 conservando i tratti separati. */
function trackGeometry(raw: string | null | undefined): GeoJSON.LineString | GeoJSON.MultiLineString | null {
  if (!raw) return null;
  let g: GeoJSON.Geometry;
  try {
    g = JSON.parse(raw) as GeoJSON.Geometry;
  } catch {
    return null;
  }
  const conv = (line: GeoJSON.Position[]) => line.filter((c) => c.length >= 2).map((c) => mercator3857ToWgs84(c[0], c[1]));
  if (g.type === "LineString") {
    const c = conv(g.coordinates);
    return c.length >= 2 ? { type: "LineString", coordinates: c } : null;
  }
  if (g.type === "MultiLineString") {
    const lines = g.coordinates.map(conv).filter((l) => l.length >= 2);
    return lines.length ? { type: "MultiLineString", coordinates: lines } : null;
  }
  return null;
}

/** Upsert del dettaglio completo + itinerari collegati. */
export function upsertOutingDetail(db: Database.Database, o: C2cOutingDetail, now = Date.now()): void {
  const loc = pickLocale<C2cOutingLocale>(o.locales ?? []);
  const track = trackGeometry(o.geometry?.geom_detail);
  const author = o.author?.name ?? o.associations?.users?.[0]?.name ?? null;
  upsertOutingSummary(
    db,
    {
      ...o,
      author: author ? { name: author } : null,
      locales: o.locales ?? [],
      geometry: { geom: o.geometry?.geom ?? null, has_geom_detail: !!track },
    },
    now,
  );
  db.prepare(
    `UPDATE c2c_outings SET snow_quality = @snow_quality, snow_quantity = @snow_quantity,
       avalanche_signs = @avalanche_signs, snow_up_m = @snow_up_m, snow_down_m = @snow_down_m,
       access_condition = @access_condition, lift_status = @lift_status, frequentation = @frequentation,
       partial_trip = @partial_trip, conditions = @conditions, weather = @weather, avalanches = @avalanches,
       track_geojson = @track_geojson, detail_at = @now
     WHERE id = @id`,
  ).run({
    id: o.document_id,
    snow_quality: o.snow_quality ?? null,
    snow_quantity: o.snow_quantity ?? null,
    avalanche_signs: o.avalanche_signs?.length ? o.avalanche_signs.join(",") : null,
    snow_up_m: o.elevation_up_snow ?? null,
    snow_down_m: o.elevation_down_snow ?? null,
    access_condition: o.access_condition ?? null,
    lift_status: o.lift_status ?? null,
    frequentation: o.frequentation ?? null,
    partial_trip: o.partial_trip ? 1 : 0,
    conditions: clean(loc?.conditions),
    weather: clean(loc?.weather),
    avalanches: clean(loc?.avalanches),
    track_geojson: track ? JSON.stringify(track) : null,
    now,
  });
  const ins = db.prepare(`INSERT OR IGNORE INTO c2c_outing_routes (outing_id, route_id) VALUES (?, ?)`);
  for (const r of o.associations?.routes ?? []) ins.run(o.document_id, r.document_id);
}

export function outingDetailAt(db: Database.Database, id: number): number | null {
  const r = db.prepare(`SELECT detail_at FROM c2c_outings WHERE id = ?`).get(id) as { detail_at: number | null } | undefined;
  return r?.detail_at ?? null;
}

function toDto(r: OutingRow): C2cOutingDto {
  return {
    id: r.id,
    date: r.date_start,
    date_end: r.date_end && r.date_end !== r.date_start ? r.date_end : null,
    title: r.title,
    lang: r.lang,
    author: r.author,
    condition_rating: r.condition_rating,
    snow_quality: r.snow_quality,
    snow_quantity: r.snow_quantity,
    avalanche_signs: r.avalanche_signs ? r.avalanche_signs.split(",") : [],
    snow_up_m: r.snow_up_m,
    snow_down_m: r.snow_down_m,
    elevation_max_m: r.elevation_max,
    height_diff_up_m: r.height_diff_up,
    ski_rating: r.ski_rating,
    access_condition: r.access_condition,
    lift_status: r.lift_status,
    frequentation: r.frequentation,
    partial_trip: !!r.partial_trip,
    conditions: r.conditions,
    weather: r.weather,
    avalanches: r.avalanches,
    has_track: !!r.has_track,
    img_count: r.img_count,
    url: `https://www.camptocamp.org/outings/${r.id}`,
    license: r.license,
    license_url: r.license_url,
  };
}

const DTO_COLS = `o.id, o.date_start, o.date_end, o.title, o.lang, o.author, o.condition_rating, o.elevation_max,
  o.height_diff_up, o.ski_rating, o.img_count, o.has_track, o.snow_quality, o.snow_quantity, o.avalanche_signs,
  o.snow_up_m, o.snow_down_m, o.access_condition, o.lift_status, o.frequentation, o.partial_trip, o.conditions,
  o.weather, o.avalanches, o.license, o.license_url, o.detail_at`;

/** Uscite per id, nell'ordine dato (le mancanti sono saltate). */
export function outingsByIds(db: Database.Database, ids: number[]): C2cOutingDto[] {
  if (!ids.length) return [];
  const rows = db
    .prepare(`SELECT ${DTO_COLS} FROM c2c_outings o WHERE o.id IN (${ids.map(() => "?").join(",")})`)
    .all(...ids) as OutingRow[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [toDto(r)] : [];
  });
}

/** Uscite salvate collegate a un itinerario camptocamp, più recenti prima. */
export function outingsForRoute(db: Database.Database, c2cRouteId: number, limit = 10): C2cOutingDto[] {
  const rows = db
    .prepare(
      `SELECT ${DTO_COLS} FROM c2c_outing_routes j JOIN c2c_outings o ON o.id = j.outing_id
       WHERE j.route_id = ? ORDER BY o.date_start DESC LIMIT ?`,
    )
    .all(c2cRouteId, limit) as OutingRow[];
  return rows.map(toDto);
}

/** Traccia GPS di un'uscita (WGS84) o null. */
export function outingTrack(db: Database.Database, id: number): GeoJSON.LineString | GeoJSON.MultiLineString | null {
  const r = db.prepare(`SELECT track_geojson FROM c2c_outings WHERE id = ?`).get(id) as
    | { track_geojson: string | null }
    | undefined;
  if (!r?.track_geojson) return null;
  try {
    return JSON.parse(r.track_geojson) as GeoJSON.LineString | GeoJSON.MultiLineString;
  } catch {
    return null;
  }
}

export type RecentOutingPoint = {
  id: number;
  lat: number;
  lng: number;
  date: string;
  title: string;
  condition_rating: string | null;
  activities: string;
};

/** Uscite con posizione in un bbox WGS84, dal `since` (YYYY-MM-DD) in poi. */
export function recentOutingsInBbox(
  db: Database.Database,
  bbox: { west: number; south: number; east: number; north: number },
  since: string,
  limit = 2000,
): RecentOutingPoint[] {
  return db
    .prepare(
      `SELECT id, lat, lng, date_start AS date, title, condition_rating, activities FROM c2c_outings
       WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? AND date_start >= ?
       ORDER BY date_start DESC LIMIT ?`,
    )
    .all(bbox.south, bbox.north, bbox.west, bbox.east, since, limit) as RecentOutingPoint[];
}
