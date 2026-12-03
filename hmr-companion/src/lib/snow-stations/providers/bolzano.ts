import { SNOW_PROVIDERS } from "@/lib/snow-stations/types";
import {
  cleanHs,
  cleanTa,
  fetchJson,
  mergeByTime,
  pushPoint,
  summarizeSeries,
  type SeriesPoint,
  type SnowObservation,
  type StationMeta,
} from "@/lib/snow-stations/providers/shared";

/**
 * Provincia di Bolzano: stazioni meteo del Servizio meteorologico via Open Data Hub (mobility API, CC0).
 * Tipi di dato: "snow-level" (altezza neve al suolo, cm) e "air-temperature".
 * La mobility API non ha la quota: si prende dall'elenco stazioni del Servizio meteo (api-weather.services.siag.it,
 * dataset open data "Wetter- und Pegelstationen" su data.civis.bz.it, CC0), che usa gli stessi codici stazione.
 */
const BASE = "https://mobility.api.opendatahub.com/v2/flat/MeteoStation";
const P = SNOW_PROVIDERS.bolzano;
/** Si importano le stazioni che hanno trasmesso HS negli ultimi 18 mesi (le altre sono dismesse). */
const ACTIVE_WINDOW_MS = 540 * 86_400_000;

type OdhRow = {
  scode: string;
  sname?: string;
  tname?: string;
  mvalue?: number | null;
  mvalidtime?: string;
  scoordinate?: { x?: number; y?: number };
};

/** "2026-12-03 11:00:00.000+0000" → ms epoch. */
export function parseOdhTime(s: string): number {
  return Date.parse(s.replace(" ", "T").replace(/\+0000$/, "Z"));
}

/** Anagrafica dall'ultimo valore snow-level di ogni stazione; `activeSince` filtra le stazioni mute. */
export function parseBolzanoStations(json: unknown, activeSince = 0): StationMeta[] {
  const data = (json as { data?: OdhRow[] } | null)?.data;
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: StationMeta[] = [];
  for (const r of data) {
    const x = r.scoordinate?.x;
    const y = r.scoordinate?.y;
    if (seen.has(r.scode) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (activeSince && (!r.mvalidtime || parseOdhTime(r.mvalidtime) < activeSince)) continue;
    seen.add(r.scode);
    out.push({
      provider: "bolzano",
      code: r.scode,
      name: r.sname ?? r.scode,
      lat: y as number,
      lng: x as number,
      elevationM: null,
      license: P.license,
      attribution: P.attribution,
      sourceUrl: P.sourceUrl,
    });
  }
  return out;
}

export function parseBolzanoSeries(json: unknown): Map<string, SeriesPoint[]> {
  const map = new Map<string, SeriesPoint[]>();
  const data = (json as { data?: OdhRow[] } | null)?.data;
  if (!Array.isArray(data)) return map;
  for (const r of data) {
    if (!r.mvalidtime || r.mvalue == null) continue;
    const t = parseOdhTime(r.mvalidtime);
    if (!Number.isFinite(t)) continue;
    if (r.tname === "snow-level") pushPoint(map, r.scode, { t, hs: cleanHs(r.mvalue), ta: null });
    else if (r.tname === "air-temperature") pushPoint(map, r.scode, { t, hs: null, ta: cleanTa(r.mvalue) });
  }
  for (const [k, v] of map) map.set(k, mergeByTime(v));
  return map;
}

/** Mappa codice stazione → quota (m) dalle righe dell'elenco stazioni SIAG (`{ rows: [{ code, altitude }] }`). */
export function parseSiagAltitudes(json: unknown): Map<string, number> {
  const map = new Map<string, number>();
  const rows = (json as { rows?: Array<{ code?: string; altitude?: number | null }> } | null)?.rows;
  if (!Array.isArray(rows)) return map;
  for (const r of rows) {
    if (r.code && typeof r.altitude === "number" && Number.isFinite(r.altitude) && r.altitude > 0) map.set(r.code, r.altitude);
  }
  return map;
}

/** Aggiunge la quota alle stazioni che hanno un codice noto (le altre restano null). */
export function applyBolzanoElevations(stations: StationMeta[], altitudes: Map<string, number>): StationMeta[] {
  return stations.map((s) => (s.elevationM == null && altitudes.has(s.code) ? { ...s, elevationM: altitudes.get(s.code) as number } : s));
}

const SIAG = "https://api-weather.services.siag.it/api/v2/station";

/** Quote da SIAG: categoria 1 = stazioni meteo, 3 = stazioni neve/valanghe. Un errore non blocca l'import. */
async function fetchBolzanoAltitudes(): Promise<Map<string, number>> {
  const all = new Map<string, number>();
  for (const cat of [3, 1]) {
    try {
      const json = await fetchJson(`${SIAG}?categoryId=${cat}&lang=it&format=json`, { timeoutMs: 60_000 });
      for (const [k, v] of parseSiagAltitudes(json)) if (!all.has(k)) all.set(k, v);
    } catch {
      /* quota non disponibile da questa categoria */
    }
  }
  return all;
}

export async function fetchBolzanoStations(now = Date.now()): Promise<StationMeta[]> {
  const json = await fetchJson(
    `${BASE}/snow-level/latest?limit=-1&select=scode,sname,mvalidtime,scoordinate`,
    { timeoutMs: 60_000 },
  );
  return applyBolzanoElevations(parseBolzanoStations(json, now - ACTIVE_WINDOW_MS), await fetchBolzanoAltitudes());
}

export async function fetchBolzanoObservations(codes: string[], now = Date.now()): Promise<SnowObservation[]> {
  if (!codes.length) return [];
  const out: SnowObservation[] = [];
  const CHUNK = 40;
  for (let i = 0; i < codes.length; i += CHUNK) {
    const chunk = codes.slice(i, i + CHUNK);
    const from = new Date(now - 4 * 86_400_000).toISOString();
    const to = new Date(now + 3_600_000).toISOString();
    const where = `scode.in.(${chunk.map((c) => c.replace(/[^0-9A-Za-z_-]/g, "")).join(",")}),mvalue.neq.null`;
    const url =
      `${BASE}/snow-level,air-temperature/${from}/${to}?` +
      `where=${encodeURIComponent(where)}&select=scode,tname,mvalue,mvalidtime&limit=-1&shownull=false`;
    const series = parseBolzanoSeries(await fetchJson(url, { timeoutMs: 60_000 }));
    for (const code of chunk) {
      const o = summarizeSeries("bolzano", code, series.get(code) ?? []);
      if (o) out.push(o);
    }
  }
  return out;
}
