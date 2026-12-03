/**
 * Client API camptocamp.org v6 — scialpinismo.
 * Bbox in EPSG:3857 (Web Mercator), come richiesto dall'API.
 */

const C2C_BASE = "https://api.camptocamp.org";
const USER_AGENT = "hmr-companion/0.1 (POC; contact via repo)";

export type C2cBbox3857 = {
  west: number;
  south: number;
  east: number;
  north: number;
};

export type C2cRouteSummary = {
  document_id: number;
  locales: { lang: string; title: string; summary?: string | null }[];
  geometry?: {
    geom?: string;
    geom_detail?: string | null;
    has_geom_detail?: boolean;
  };
  height_diff_up?: number;
  height_diff_down?: number;
  elevation_max?: number;
  elevation_min?: number;
  ski_rating?: string;
  ski_exposition?: string;
  labande_global_rating?: string;
  labande_ski_rating?: string;
  orientations?: string[];
};

export type C2cLocale = {
  lang: string;
  title: string;
  title_prefix?: string | null;
  summary?: string | null;
  description?: string | null;
  remarks?: string | null;
  gear?: string | null;
  slope?: string | null;
};

export type C2cAssociatedWaypoint = {
  document_id: number;
  waypoint_type?: string;
  elevation?: number | null;
  locales?: { lang: string; title: string }[];
  geometry?: { geom?: string | null };
};

export type C2cRouteDetail = C2cRouteSummary & {
  locales: C2cLocale[];
  /** Durata in GIORNI (stringhe «1», «2»…), non in ore. */
  durations?: string[] | null;
  calculated_duration?: number | null;
  route_types?: string[] | null;
  lift_access?: boolean | null;
  glacier_gear?: string | null;
  associations?: { waypoints?: C2cAssociatedWaypoint[] };
  areas?: { area_type?: string; locales?: { lang: string; title: string }[] }[];
};

/** Testo di un campo nella prima lingua disponibile secondo la preferenza (default it → en → fr). */
export function pickLocaleText(
  locales: C2cLocale[],
  field: "summary" | "description" | "remarks" | "gear",
  prefer: string[] = ["it", "en", "fr"],
): { text: string; lang: string } | null {
  const order = [...prefer, ...locales.map((l) => l.lang).filter((l) => !prefer.includes(l))];
  for (const lang of order) {
    const v = locales.find((l) => l.lang === lang)?.[field];
    if (typeof v === "string" && v.trim()) return { text: v.trim(), lang };
  }
  return null;
}

function parseGeom(raw: string | undefined | null): GeoJSON.Geometry | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GeoJSON.Geometry;
  } catch {
    return null;
  }
}

/** Web Mercator (EPSG:3857) → WGS84 [lng, lat]. */
export function mercator3857ToWgs84(x: number, y: number): [number, number] {
  const lng = (x / 6378137) * (180 / Math.PI);
  const lat = (Math.atan(Math.sinh(y / 6378137)) * 180) / Math.PI;
  return [lng, lat];
}

function flattenCoords(
  geom: GeoJSON.Geometry,
): [number, number][] {
  const out: [number, number][] = [];
  const push = (c: number[]) => {
    if (c.length >= 2) out.push(mercator3857ToWgs84(c[0], c[1]));
  };
  if (geom.type === "LineString") {
    for (const c of geom.coordinates) push(c as number[]);
  } else if (geom.type === "MultiLineString") {
    for (const line of geom.coordinates) {
      for (const c of line) push(c as number[]);
    }
  } else if (geom.type === "Point") {
    push(geom.coordinates as number[]);
  }
  return out;
}

export function routeLineWgs84(detail: C2cRouteDetail): [number, number][] | null {
  const geomDetail = parseGeom(detail.geometry?.geom_detail);
  if (geomDetail && (geomDetail.type === "LineString" || geomDetail.type === "MultiLineString")) {
    const coords = flattenCoords(geomDetail);
    return coords.length >= 2 ? coords : null;
  }
  const geom = parseGeom(detail.geometry?.geom);
  if (geom && (geom.type === "LineString" || geom.type === "MultiLineString")) {
    const coords = flattenCoords(geom);
    return coords.length >= 2 ? coords : null;
  }
  return null;
}

export function pickLocaleTitle(
  locales: { lang: string; title: string; title_prefix?: string | null }[],
  prefer: string[] = ["it", "fr", "de", "en"],
): string {
  for (const lang of prefer) {
    const loc = locales.find((l) => l.lang === lang);
    if (loc?.title) {
      const prefix = loc.title_prefix?.trim();
      return prefix ? `${prefix} — ${loc.title}` : loc.title;
    }
  }
  return locales[0]?.title ?? "Itinerario scialpinismo";
}

export function bboxToParam(b: C2cBbox3857): string {
  return `${b.west},${b.south},${b.east},${b.north}`;
}

async function c2cFetch<T>(path: string): Promise<T> {
  // Ritenta 429/5xx ed errori di rete con attesa crescente: gli import completi fanno decine di migliaia di richieste.
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(`${C2C_BASE}${path}`, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      if (attempt >= 3) throw e;
    }
    if (res?.ok) return (await res.json()) as T;
    if (res && res.status !== 429 && res.status < 500) throw new Error(`camptocamp ${path}: HTTP ${res.status}`);
    if (attempt >= 3) throw new Error(`camptocamp ${path}: HTTP ${res?.status ?? "rete"}`);
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
}

/** Attività camptocamp → sport dell'app. */
export const C2C_ACTIVITY_MAP = {
  hiking: "hike",
  mountain_biking: "mtb",
  via_ferrata: "ferrata",
  snowshoeing: "snowshoe",
  mountain_climbing: "alpinism",
} as const;

export type C2cActivity = keyof typeof C2C_ACTIVITY_MAP | "skitouring";

export async function searchRoutes(
  act: C2cActivity,
  bbox: C2cBbox3857,
  opts?: { limit?: number; offset?: number },
): Promise<{ documents: (C2cRouteSummary & Record<string, unknown>)[]; total: number }> {
  const q = new URLSearchParams({
    act,
    bbox: bboxToParam(bbox),
    limit: String(opts?.limit ?? 100),
    offset: String(opts?.offset ?? 0),
  });
  return c2cFetch(`/routes?${q}`);
}

export async function searchSkiRoutes(
  bbox: C2cBbox3857,
  opts?: { limit?: number; offset?: number },
): Promise<{ documents: C2cRouteSummary[]; total: number }> {
  const limit = opts?.limit ?? 100;
  const offset = opts?.offset ?? 0;
  const q = new URLSearchParams({
    act: "skitouring",
    bbox: bboxToParam(bbox),
    limit: String(limit),
    offset: String(offset),
  });
  return c2cFetch(`/routes?${q}`);
}

export async function getRoute(id: number): Promise<C2cRouteDetail> {
  return c2cFetch(`/routes/${id}`);
}

/** Bbox Lombardia + Alpi occidentali/centrali (EPSG:3857). Usata per gli arricchimenti puntuali. */
export const ALPS_IMPORT_BBOXES: C2cBbox3857[] = [
  { west: 650_000, south: 5_700_000, east: 1_150_000, north: 5_950_000 },
  { west: 900_000, south: 5_750_000, east: 1_200_000, north: 6_000_000 },
];

/** WGS84 [ovest, sud, est, nord] → bbox EPSG:3857. */
export function wgs84BboxTo3857(w: number, s: number, e: number, n: number): C2cBbox3857 {
  const R = 6378137;
  const x = (lng: number) => ((lng * Math.PI) / 180) * R;
  const y = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return { west: Math.round(x(w)), south: Math.round(y(s)), east: Math.round(x(e)), north: Math.round(y(n)) };
}

/** Aree coperte dagli import completi: arco alpino intero, Pirenei, Appennini + Corsica. */
export const C2C_COVERAGE_BBOXES: { label: string; bbox: C2cBbox3857 }[] = [
  { label: "Alpi", bbox: wgs84BboxTo3857(4.5, 43.5, 16.5, 48.5) },
  { label: "Pirenei", bbox: wgs84BboxTo3857(-2.0, 41.8, 3.4, 43.5) },
  { label: "Appennini e Corsica", bbox: wgs84BboxTo3857(7.5, 37.5, 18.6, 44.5) },
];

/** L'API rifiuta offset + limit > 10 000: ogni riquadro deve restare sotto questa soglia. */
export const C2C_MAX_WINDOW = 10_000;

/** Divide in quattro un bbox. */
export function splitBbox4(b: C2cBbox3857): C2cBbox3857[] {
  const mx = Math.round((b.west + b.east) / 2);
  const my = Math.round((b.south + b.north) / 2);
  return [
    { west: b.west, south: b.south, east: mx, north: my },
    { west: mx, south: b.south, east: b.east, north: my },
    { west: b.west, south: my, east: mx, north: b.north },
    { west: mx, south: my, east: b.east, north: b.north },
  ];
}

/**
 * Riquadri non sovrapposti che coprono `bbox` con al massimo `maxTotal` documenti ciascuno
 * (divisione ricorsiva in quadranti). `count` restituisce il totale dell'API per un bbox.
 * I bordi condivisi possono restituire lo stesso documento due volte: chi importa deduplica.
 */
export async function tileBbox(
  bbox: C2cBbox3857,
  count: (b: C2cBbox3857) => Promise<number>,
  maxTotal = C2C_MAX_WINDOW - 100,
  depth = 0,
): Promise<{ bbox: C2cBbox3857; total: number }[]> {
  const total = await count(bbox);
  if (total === 0) return [];
  if (total <= maxTotal || depth >= 8) return [{ bbox, total }];
  const out: { bbox: C2cBbox3857; total: number }[] = [];
  for (const q of splitBbox4(bbox)) out.push(...(await tileBbox(q, count, maxTotal, depth + 1)));
  return out;
}

/* ───────────────────────────── Uscite (outings) ───────────────────────────── */

/** Licenza delle uscite camptocamp: diversa dagli itinerari (niente uso commerciale, niente opere derivate). */
export const C2C_OUTING_LICENSE = "CC-BY-NC-ND-3.0";

export type C2cOutingLocale = {
  lang: string;
  title: string;
  summary?: string | null;
  description?: string | null;
  conditions?: string | null;
  weather?: string | null;
  avalanches?: string | null;
  route_description?: string | null;
  access_comment?: string | null;
  timing?: string | null;
};

export type C2cOutingSummary = {
  document_id: number;
  locales: { lang: string; title: string; summary?: string | null }[];
  geometry?: { geom?: string | null; has_geom_detail?: boolean };
  activities?: string[];
  condition_rating?: string | null;
  date_start: string;
  date_end?: string | null;
  elevation_max?: number | null;
  height_diff_up?: number | null;
  ski_rating?: string | null;
  labande_global_rating?: string | null;
  img_count?: number;
  author?: { document_id?: number; name?: string | null } | null;
  license?: { id?: string; url?: string; attribution_url?: string } | null;
};

export type C2cOutingDetail = Omit<C2cOutingSummary, "locales" | "geometry"> & {
  locales: C2cOutingLocale[];
  geometry?: { geom?: string | null; geom_detail?: string | null };
  snow_quality?: string | null;
  snow_quantity?: string | null;
  avalanche_signs?: string[] | null;
  elevation_up_snow?: number | null;
  elevation_down_snow?: number | null;
  elevation_min?: number | null;
  height_diff_down?: number | null;
  length_total?: number | null;
  access_condition?: string | null;
  lift_status?: string | null;
  frequentation?: string | null;
  glacier_rating?: string | null;
  partial_trip?: boolean | null;
  participant_count?: number | null;
  associations?: {
    routes?: { document_id: number }[];
    users?: { document_id: number; name?: string | null; forum_username?: string | null }[];
  };
};

export async function searchOutings(params: {
  act?: C2cActivity;
  bbox?: C2cBbox3857;
  routeId?: number;
  /** "YYYY-MM-DD,YYYY-MM-DD" */
  date?: string;
  limit?: number;
  offset?: number;
}): Promise<{ documents: C2cOutingSummary[]; total: number }> {
  const q = new URLSearchParams({ limit: String(params.limit ?? 100), offset: String(params.offset ?? 0) });
  if (params.act) q.set("act", params.act);
  if (params.bbox) q.set("bbox", bboxToParam(params.bbox));
  if (params.routeId != null) q.set("r", String(params.routeId));
  if (params.date) q.set("date", params.date);
  return c2cFetch(`/outings?${q}`);
}

export async function getOuting(id: number): Promise<C2cOutingDetail> {
  return c2cFetch(`/outings/${id}`);
}

/** Geometria camptocamp (stringa GeoJSON in EPSG:3857) → linea WGS84, o null. */
export function c2cLineWgs84(raw: string | null | undefined): [number, number][] | null {
  const g = parseGeom(raw);
  if (!g || (g.type !== "LineString" && g.type !== "MultiLineString")) return null;
  const coords = flattenCoords(g);
  return coords.length >= 2 ? coords : null;
}

/** Punto camptocamp (EPSG:3857) → [lng, lat] WGS84, o null. */
export function c2cPointWgs84(raw: string | null | undefined): [number, number] | null {
  const g = parseGeom(raw);
  if (!g || g.type !== "Point") return null;
  const c = g.coordinates as number[];
  return c.length >= 2 ? mercator3857ToWgs84(c[0], c[1]) : null;
}

/* ───────────────────────────── Waypoint (rifugi, vette, passi, accessi…) ───────────────────────────── */

/** Tipi waypoint camptocamp (campo `waypoint_type`) usati dall'app. */
export type C2cWaypointType =
  | "hut"
  | "gite"
  | "shelter"
  | "camp_site"
  | "summit"
  | "pass"
  | "access"
  | "climbing_outdoor"
  | "lake"
  | "waterfall";

export type C2cWaypointSummary = {
  document_id: number;
  locales?: { lang: string; title: string; summary?: string | null }[];
  geometry?: { geom?: string | null };
  waypoint_type?: string;
  elevation?: number | null;
  quality?: string | null;
  hut_category?: string | null;
  public_transportation_rating?: string | null;
  license?: { id?: string; url?: string; attribution_url?: string } | null;
};

export type C2cWaypointLocale = {
  lang: string;
  title: string;
  summary?: string | null;
  description?: string | null;
  access?: string | null;
  access_period?: string | null;
};

export type C2cWaypointDetail = C2cWaypointSummary & {
  locales?: C2cWaypointLocale[];
  capacity?: number | null;
  capacity_staffed?: number | null;
  url?: string | null;
  phone?: string | null;
  phone_custodian?: string | null;
  custodianship?: string | null;
  matress_unstaffed?: boolean | null;
  blanket_unstaffed?: boolean | null;
  gas_unstaffed?: boolean | null;
  heating_unstaffed?: boolean | null;
  associations?: {
    /** Tutti gli itinerari collegati (con `activities`), già completi: una sola richiesta per waypoint. */
    all_routes?: { total?: number; documents?: { document_id: number; activities?: string[] }[] };
    waypoints?: C2cWaypointSummary[];
  };
};

export async function searchWaypoints(
  type: C2cWaypointType | string,
  bbox: C2cBbox3857,
  opts?: { limit?: number; offset?: number },
): Promise<{ documents: C2cWaypointSummary[]; total: number }> {
  const q = new URLSearchParams({
    wtyp: type,
    bbox: bboxToParam(bbox),
    limit: String(opts?.limit ?? 100),
    offset: String(opts?.offset ?? 0),
  });
  return c2cFetch(`/waypoints?${q}`);
}

export async function getWaypoint(id: number): Promise<C2cWaypointDetail> {
  return c2cFetch(`/waypoints/${id}`);
}

/** Itinerari (solo id + attività) collegati a un waypoint, paginati: usato se `all_routes` è troncato. */
export async function searchRoutesByWaypoint(
  waypointId: number,
  opts?: { limit?: number; offset?: number },
): Promise<{ documents: { document_id: number; activities?: string[] }[]; total: number }> {
  const q = new URLSearchParams({
    w: String(waypointId),
    limit: String(opts?.limit ?? 100),
    offset: String(opts?.offset ?? 0),
  });
  return c2cFetch(`/routes?${q}`);
}
