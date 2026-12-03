import type Database from "better-sqlite3";
import type { C2cWaypoint } from "./sources/camptocamp-waypoints";

/**
 * Waypoint camptocamp salvati in locale e associazioni itinerario↔waypoint.
 * - `c2c_waypoints`: un record per waypoint (coordinate/quota c2c, contatti, feature collegata o creata).
 * - `c2c_route_waypoints`: itinerario c2c ↔ waypoint (accessi, rifugi, vette…), per «dove si parte».
 * Idempotente: sicuro da chiamare a ogni avvio.
 */
export function migrateC2cWaypoints(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS c2c_waypoints (
      waypoint_id INTEGER PRIMARY KEY,
      waypoint_type TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      ele REAL,
      capacity INTEGER,
      phone TEXT,
      website TEXT,
      custodianship TEXT,
      public_transport TEXT,
      feature_id TEXT,
      match_kind TEXT,
      license TEXT NOT NULL DEFAULT 'CC BY-SA',
      detail_at INTEGER,
      fetched_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_c2c_waypoints_type ON c2c_waypoints(waypoint_type);
    CREATE INDEX IF NOT EXISTS idx_c2c_waypoints_feature ON c2c_waypoints(feature_id);

    CREATE TABLE IF NOT EXISTS c2c_route_waypoints (
      route_id INTEGER NOT NULL,
      waypoint_id INTEGER NOT NULL,
      waypoint_type TEXT NOT NULL,
      PRIMARY KEY (route_id, waypoint_id)
    );
    CREATE INDEX IF NOT EXISTS idx_c2c_route_waypoints_wp ON c2c_route_waypoints(waypoint_id);
    CREATE INDEX IF NOT EXISTS idx_c2c_route_waypoints_type ON c2c_route_waypoints(route_id, waypoint_type);
  `);
}

/** Inserisce/aggiorna il record waypoint; i campi del dettaglio non sovrascrivono valori già noti con null. */
export function upsertC2cWaypointRow(
  db: Database.Database,
  w: C2cWaypoint,
  featureId: string | null,
  matchKind: string | null,
): void {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(
    `INSERT INTO c2c_waypoints
       (waypoint_id, waypoint_type, name, lat, lng, ele, capacity, phone, website, custodianship,
        public_transport, feature_id, match_kind, license, detail_at, fetched_at)
     VALUES (@id, @type, @name, @lat, @lng, @ele, @capacity, @phone, @website, @custodianship,
        @pt, @featureId, @matchKind, @license, @detailAt, @now)
     ON CONFLICT(waypoint_id) DO UPDATE SET
       waypoint_type = excluded.waypoint_type,
       name = excluded.name, lat = excluded.lat, lng = excluded.lng, ele = excluded.ele,
       capacity = COALESCE(excluded.capacity, capacity),
       phone = COALESCE(excluded.phone, phone),
       website = COALESCE(excluded.website, website),
       custodianship = COALESCE(excluded.custodianship, custodianship),
       public_transport = COALESCE(excluded.public_transport, public_transport),
       feature_id = excluded.feature_id, match_kind = excluded.match_kind,
       license = excluded.license,
       detail_at = COALESCE(excluded.detail_at, detail_at),
       fetched_at = excluded.fetched_at`,
  ).run({
    id: w.id,
    type: w.type,
    name: w.name,
    lat: w.lat,
    lng: w.lng,
    ele: w.ele,
    capacity: w.capacity ?? w.capacityStaffed,
    phone: w.phone,
    website: w.website,
    custodianship: w.custodianship,
    pt: w.publicTransport,
    featureId,
    matchKind,
    license: w.license,
    detailAt: w.detailed ? now : null,
    now,
  });
}

/** Sostituisce le associazioni di un waypoint con quelle appena lette. */
export function replaceWaypointRoutes(
  db: Database.Database,
  waypointId: number,
  waypointType: string,
  routeIds: number[],
): void {
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM c2c_route_waypoints WHERE waypoint_id = ?`).run(waypointId);
    const ins = db.prepare(
      `INSERT OR REPLACE INTO c2c_route_waypoints (route_id, waypoint_id, waypoint_type) VALUES (?, ?, ?)`,
    );
    for (const r of routeIds) ins.run(r, waypointId, waypointType);
  });
  tx();
}

export type C2cRouteWaypointDto = {
  id: number;
  type: string;
  name: string;
  lat: number;
  lng: number;
  ele: number | null;
  capacity: number | null;
  phone: string | null;
  website: string | null;
  custodianship: string | null;
  publicTransport: string | null;
  featureId: string | null;
  url: string;
  license: string;
};

type WpRow = {
  waypoint_id: number;
  waypoint_type: string;
  name: string;
  lat: number;
  lng: number;
  ele: number | null;
  capacity: number | null;
  phone: string | null;
  website: string | null;
  custodianship: string | null;
  public_transport: string | null;
  feature_id: string | null;
  license: string;
};

function toDto(r: WpRow): C2cRouteWaypointDto {
  return {
    id: r.waypoint_id,
    type: r.waypoint_type,
    name: r.name,
    lat: r.lat,
    lng: r.lng,
    ele: r.ele,
    capacity: r.capacity,
    phone: r.phone,
    website: r.website,
    custodianship: r.custodianship,
    publicTransport: r.public_transport,
    featureId: r.feature_id,
    url: `https://www.camptocamp.org/waypoints/${r.waypoint_id}`,
    license: r.license,
  };
}

/** Waypoint collegati a un itinerario c2c, opzionalmente filtrati per tipo. */
export function waypointsForRoute(
  c2cRouteId: number,
  db: Database.Database,
  types?: string[],
): C2cRouteWaypointDto[] {
  const rows = db
    .prepare(
      `SELECT w.* FROM c2c_route_waypoints rw
       JOIN c2c_waypoints w ON w.waypoint_id = rw.waypoint_id
       WHERE rw.route_id = ? ORDER BY w.waypoint_type, w.ele, w.waypoint_id`,
    )
    .all(c2cRouteId) as WpRow[];
  const out = rows.map(toDto);
  return types?.length ? out.filter((w) => types.includes(w.type)) : out;
}

/** Punti di accesso («dove si parte») di un itinerario c2c, con coordinate e quota. */
export function accessPointsForRoute(c2cRouteId: number, db: Database.Database): C2cRouteWaypointDto[] {
  return waypointsForRoute(c2cRouteId, db, ["access"]);
}
