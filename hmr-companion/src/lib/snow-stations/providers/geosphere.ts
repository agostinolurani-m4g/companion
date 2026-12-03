import { SNOW_PROVIDERS } from "@/lib/snow-stations/types";
import {
  cleanHs,
  cleanTa,
  fetchJson,
  summarizeSeries,
  type SeriesPoint,
  type SnowObservation,
  type StationMeta,
} from "@/lib/snow-stations/providers/shared";

/** GeoSphere Austria Data Hub, dataset TAWES 10 min (CC BY 4.0): SCHNEE = altezza neve (cm), TL = temperatura aria. */
const BASE = "https://dataset.api.hub.geosphere.at/v1/station";
const DATASET = "tawes-v1-10min";
const P = SNOW_PROVIDERS.geosphere;
/** Stazioni per richiesta (URL non troppo lungo). */
const CHUNK = 150;

type GsMeta = {
  stations?: { id: string; name: string; lat: number; lon: number; altitude: number | null; is_active?: boolean }[];
};
type GsSeries = {
  timestamps?: string[];
  features?: {
    properties?: { station?: string; parameters?: Record<string, { data?: (number | null)[] }> };
  }[];
};

/** Anagrafica delle stazioni attive (tutte: il filtro "misura la neve" si fa sui dati, vedi fetchGeosphereStations). */
export function parseGeosphereMeta(json: unknown): StationMeta[] {
  const stations = (json as GsMeta | null)?.stations;
  if (!Array.isArray(stations)) return [];
  return stations
    .filter((s) => s.is_active !== false && Number.isFinite(s.lat) && Number.isFinite(s.lon))
    .map((s) => ({
      provider: "geosphere" as const,
      code: String(s.id),
      name: s.name,
      lat: s.lat,
      lng: s.lon,
      elevationM: Number.isFinite(s.altitude as number) ? (s.altitude as number) : null,
      license: P.license,
      attribution: P.attribution,
      sourceUrl: P.sourceUrl,
    }));
}

export function parseGeosphereSeries(json: unknown): Map<string, SeriesPoint[]> {
  const map = new Map<string, SeriesPoint[]>();
  const j = json as GsSeries | null;
  const ts = j?.timestamps;
  if (!Array.isArray(ts) || !Array.isArray(j?.features)) return map;
  const times = ts.map((s) => Date.parse(s));
  for (const f of j.features ?? []) {
    const code = f.properties?.station;
    const hs = f.properties?.parameters?.SCHNEE?.data ?? [];
    const ta = f.properties?.parameters?.TL?.data ?? [];
    if (!code) continue;
    const pts: SeriesPoint[] = [];
    for (let i = 0; i < times.length; i++) {
      if (!Number.isFinite(times[i])) continue;
      const h = cleanHs(hs[i]);
      const t = cleanTa(ta[i]);
      if (h != null || t != null) pts.push({ t: times[i], hs: h, ta: t });
    }
    map.set(String(code), pts);
  }
  return map;
}

function isoMinute(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16);
}

async function fetchSeries(codes: string[], now: number): Promise<Map<string, SeriesPoint[]>> {
  const all = new Map<string, SeriesPoint[]>();
  for (let i = 0; i < codes.length; i += CHUNK) {
    const ids = codes.slice(i, i + CHUNK).join(",");
    const url =
      `${BASE}/historical/${DATASET}?parameters=SCHNEE,TL&station_ids=${ids}` +
      `&start=${isoMinute(now - 4 * 86_400_000)}&end=${isoMinute(now)}`;
    for (const [k, v] of parseGeosphereSeries(await fetchJson(url, { timeoutMs: 60_000 }))) all.set(k, v);
  }
  return all;
}

/** Solo le stazioni che negli ultimi giorni hanno almeno un valore di altezza neve. */
export async function fetchGeosphereStations(now = Date.now()): Promise<StationMeta[]> {
  const meta = parseGeosphereMeta(await fetchJson(`${BASE}/current/${DATASET}/metadata`));
  const series = await fetchSeries(
    meta.map((m) => m.code),
    now,
  );
  return meta.filter((m) => series.get(m.code)?.some((p) => p.hs != null));
}

export async function fetchGeosphereObservations(codes: string[], now = Date.now()): Promise<SnowObservation[]> {
  if (!codes.length) return [];
  const series = await fetchSeries(codes, now);
  const out: SnowObservation[] = [];
  for (const code of codes) {
    const o = summarizeSeries("geosphere", code, series.get(code) ?? []);
    if (o) out.push(o);
  }
  return out;
}
