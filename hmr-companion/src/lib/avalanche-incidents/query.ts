import type Database from "better-sqlite3";
import {
  summarizeIncidents,
  type AvalancheIncidentDto,
  type IncidentActivity,
  type IncidentSummary,
} from "@/lib/avalanche-incidents/types";

type Row = {
  id: string;
  source: string;
  date: string;
  lat: number;
  lng: number;
  elevation: number | null;
  aspect: string | null;
  danger_level: number | null;
  caught: number | null;
  buried: number | null;
  killed: number | null;
  activity: string | null;
  place: string | null;
  description: string | null;
  url: string;
  license: string;
  attribution: string;
  non_commercial: number;
};

export type IncidentQueryOpts = {
  /** Include le fonti a licenza non commerciale (default: solo se env `C2C_XREPORTS=1`). */
  includeNonCommercial?: boolean;
  limit?: number;
};

export function nonCommercialEnabled(): boolean {
  return process.env.C2C_XREPORTS === "1";
}

function toDto(r: Row, distance_km?: number): AvalancheIncidentDto {
  return {
    id: r.id,
    source: r.source,
    date: r.date,
    lat: r.lat,
    lng: r.lng,
    elevation_m: r.elevation,
    aspect: r.aspect,
    danger_level: r.danger_level,
    caught: r.caught,
    buried: r.buried,
    killed: r.killed,
    activity: (r.activity as IncidentActivity | null) ?? null,
    place: r.place,
    description: r.description,
    url: r.url,
    license: r.license,
    attribution: r.attribution,
    non_commercial: r.non_commercial === 1,
    ...(distance_km != null ? { distance_km } : {}),
  };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0088;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Incidenti nel riquadro WGS84 (più recenti prima). */
export function incidentsInBbox(
  db: Database.Database,
  west: number,
  south: number,
  east: number,
  north: number,
  opts: IncidentQueryOpts = {},
): AvalancheIncidentDto[] {
  const nc = opts.includeNonCommercial ?? nonCommercialEnabled();
  const rows = db
    .prepare(
      `SELECT * FROM avalanche_incidents
       WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? ${nc ? "" : "AND non_commercial = 0"}
       ORDER BY date DESC LIMIT ?`,
    )
    .all(south, north, west, east, opts.limit ?? 500) as Row[];
  return rows.map((r) => toDto(r));
}

/** Incidenti entro `radiusKm` da un punto (più vicini prima). */
export function incidentsNear(
  db: Database.Database,
  lat: number,
  lng: number,
  radiusKm: number,
  opts: IncidentQueryOpts = {},
): AvalancheIncidentDto[] {
  const dLat = radiusKm / 111.32;
  const dLng = radiusKm / (111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  const box = incidentsInBbox(db, lng - dLng, lat - dLat, lng + dLng, lat + dLat, { ...opts, limit: 5000 });
  return box
    .map((i) => ({ ...i, distance_km: Math.round(haversineKm(lat, lng, i.lat, i.lng) * 10) / 10 }))
    .filter((i) => i.distance_km <= radiusKm)
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, opts.limit ?? 500);
}

/** Aggregati semplici (per esposizione, fascia di quota, attività) su un elenco già filtrato. */
export function incidentAggregates(list: AvalancheIncidentDto[]): IncidentSummary {
  return summarizeIncidents(list);
}
