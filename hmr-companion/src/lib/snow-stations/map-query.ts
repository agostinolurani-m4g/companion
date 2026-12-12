import type Database from "better-sqlite3";
import { incidentsInBbox } from "@/lib/avalanche-incidents/query";
import { romeDay, seasonStartDay } from "@/lib/snow-stations/daily";

export type ObsPeriod = "7d" | "30d" | "season";

export function periodStartDay(period: ObsPeriod, now = Date.now()): string {
  if (period === "season") return seasonStartDay(now);
  return romeDay(now - (period === "7d" ? 7 : 30) * 86_400_000);
}

type StRow = {
  id: string;
  provider: string;
  name: string;
  lat: number;
  lng: number;
  elevation_m: number | null;
  observed_at: number | null;
  hs_cm: number | null;
  hn24_cm: number | null;
  ta_c: number | null;
  d_day: string | null;
  d_hs: number | null;
  d_hn: number | null;
};

/** Etichetta mappa "120 cm · +15" (HS · neve fresca 24 h). */
export function stationLabel(hs: number | null, hn24: number | null): string {
  if (hs == null) return "";
  return `${Math.round(hs)} cm${hn24 != null && hn24 >= 1 ? ` · +${Math.round(hn24)}` : ""}`;
}

/**
 * GeoJSON leggero per la mappa: stazioni (ultima lettura, o ultimo giorno storico se manca) e incidenti da valanga
 * (filtrati per periodo). Gli incidenti a licenza non commerciale restano esclusi (vedi `nonCommercialEnabled`).
 */
export function observationsGeoJson(
  db: Database.Database,
  bbox: [number, number, number, number],
  period: ObsPeriod,
  now = Date.now(),
): GeoJSON.FeatureCollection {
  const [w, s, e, n] = bbox;
  const stations = db
    .prepare(
      `SELECT st.id, st.provider, st.name, st.lat, st.lng, st.elevation_m,
              o.observed_at, o.hs_cm, o.hn24_cm, o.ta_c,
              d.day AS d_day, d.hs_cm AS d_hs, d.hn24_cm AS d_hn
         FROM snow_stations st
         LEFT JOIN snow_observations o ON o.station_id = st.id
          AND o.observed_at = (SELECT MAX(observed_at) FROM snow_observations WHERE station_id = st.id)
         LEFT JOIN snow_station_daily d ON d.station_id = st.id
          AND d.day = (SELECT MAX(day) FROM snow_station_daily WHERE station_id = st.id AND hs_cm IS NOT NULL)
        WHERE st.lat BETWEEN ? AND ? AND st.lng BETWEEN ? AND ? LIMIT 4000`,
    )
    .all(s, n, w, e) as StRow[];
  const features: GeoJSON.Feature[] = [];
  for (const r of stations) {
    const fromObs = r.hs_cm != null;
    const hs = fromObs ? r.hs_cm : r.d_hs;
    if (hs == null) continue; // senza alcuna misura non c'è nulla da mostrare
    const hn = fromObs ? r.hn24_cm : r.d_hn;
    const observedAt = fromObs ? r.observed_at : r.d_day ? Date.parse(`${r.d_day}T12:00:00Z`) : null;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [r.lng, r.lat] },
      properties: {
        kind: "station",
        id: r.id,
        name: r.name,
        provider: r.provider,
        ele: r.elevation_m,
        hs: Math.round(hs as number),
        hn24: hn != null ? Math.round(hn) : null,
        ta: fromObs ? r.ta_c : null,
        t: observedAt,
        stale: observedAt == null || now - observedAt > 48 * 3_600_000 ? 1 : 0,
        label: stationLabel(hs, hn),
      },
    });
  }
  const since = periodStartDay(period, now);
  for (const i of incidentsInBbox(db, w, s, e, n, { limit: 3000 })) {
    if (i.date < since) continue;
    const ageDays = Math.max(0, Math.round((now - Date.parse(`${i.date}T12:00:00Z`)) / 86_400_000));
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [i.lng, i.lat] },
      properties: {
        kind: "incident",
        id: i.id,
        date: i.date,
        age: ageDays,
        ele: i.elevation_m,
        aspect: i.aspect,
        danger: i.danger_level,
        caught: i.caught,
        killed: i.killed,
        activity: i.activity,
        place: i.place,
        source: i.source,
        license: i.license,
        attribution: i.attribution,
        url: i.url,
      },
    });
  }
  return { type: "FeatureCollection", features };
}
