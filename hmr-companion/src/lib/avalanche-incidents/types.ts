/**
 * Incidenti da valanga storici: tipi ed etichette sicuri per il client (niente SQLite qui).
 * Dati storici a scopo di consapevolezza, non predittivi.
 */

export type IncidentActivity = "ski_touring" | "off_piste" | "snowshoe" | "climbing" | "road" | "building" | "other";

export type AvalancheIncidentDto = {
  /** `${source}:${extId}` */
  id: string;
  source: string;
  /** YYYY-MM-DD */
  date: string;
  lat: number;
  lng: number;
  elevation_m: number | null;
  /** Esposizione cardinale (N, NE, …) o null. */
  aspect: string | null;
  /** Pericolo previsto quel giorno (1-5) o null. */
  danger_level: number | null;
  caught: number | null;
  buried: number | null;
  killed: number | null;
  activity: IncidentActivity | null;
  place: string | null;
  /** Solo se la licenza consente di mostrare il testo (verbatim). */
  description: string | null;
  url: string;
  license: string;
  attribution: string;
  /** Licenza non commerciale (es. CC BY-NC-ND): solo se abilitata lato server. */
  non_commercial: boolean;
  /** Presente nelle query per vicinanza. */
  distance_km?: number;
};

export type IncidentSummary = {
  total: number;
  caught: number;
  buried: number;
  killed: number;
  byAspect: Record<string, number>;
  byElevationBand: Record<string, number>;
  byActivity: Record<string, number>;
};

export type AvalancheIncidentsPayload = {
  incidents: AvalancheIncidentDto[];
  total: number;
  summary: IncidentSummary;
};

export const ASPECTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export const ELEVATION_BANDS = ["<1500", "1500-2000", "2000-2500", "2500-3000", ">=3000", "n.d."] as const;

export const ACTIVITY_LABEL: Record<IncidentActivity, string> = {
  ski_touring: "scialpinismo",
  off_piste: "fuoripista",
  snowshoe: "ciaspole",
  climbing: "alpinismo / arrampicata",
  road: "via di comunicazione",
  building: "edificio",
  other: "altro",
};

export const ASPECT_LABEL: Record<string, string> = {
  N: "nord",
  NE: "nord-est",
  E: "est",
  SE: "sud-est",
  S: "sud",
  SW: "sud-ovest",
  W: "ovest",
  NW: "nord-ovest",
};

export const DANGER_LABEL: Record<number, string> = {
  1: "debole",
  2: "moderato",
  3: "marcato",
  4: "forte",
  5: "molto forte",
};

export function elevationBand(m: number | null | undefined): (typeof ELEVATION_BANDS)[number] {
  if (m == null || !Number.isFinite(m)) return "n.d.";
  if (m < 1500) return "<1500";
  if (m < 2000) return "1500-2000";
  if (m < 2500) return "2000-2500";
  if (m < 3000) return "2500-3000";
  return ">=3000";
}

/** Riepilogo aggregato (puro: usabile anche lato client). */
export function summarizeIncidents(list: Pick<AvalancheIncidentDto, "aspect" | "elevation_m" | "activity" | "caught" | "buried" | "killed">[]): IncidentSummary {
  const s: IncidentSummary = { total: list.length, caught: 0, buried: 0, killed: 0, byAspect: {}, byElevationBand: {}, byActivity: {} };
  for (const i of list) {
    s.caught += i.caught ?? 0;
    s.buried += i.buried ?? 0;
    s.killed += i.killed ?? 0;
    if (i.aspect) s.byAspect[i.aspect] = (s.byAspect[i.aspect] ?? 0) + 1;
    const b = elevationBand(i.elevation_m);
    s.byElevationBand[b] = (s.byElevationBand[b] ?? 0) + 1;
    if (i.activity) s.byActivity[i.activity] = (s.byActivity[i.activity] ?? 0) + 1;
  }
  return s;
}
