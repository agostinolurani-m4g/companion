import { SNOW_PROVIDERS } from "@/lib/snow-stations/types";
import {
  cleanHs,
  cleanTa,
  fetchJson,
  mergeByTime,
  pushPoint,
  sleep,
  summarizeSeries,
  type SeriesPoint,
  type SnowObservation,
  type StationMeta,
} from "@/lib/snow-stations/providers/shared";

/** SLF IMIS (Svizzera, CC BY 4.0). Stazioni di piano (SNOW_FLAT): HS e temperatura aria a 30 min. */
const BASE = "https://measurement-api.slf.ch/public/api/imis";
const P = SNOW_PROVIDERS.slf;
/** Oltre questa soglia di stazioni conviene l'endpoint cumulativo (solo ultime 24 h). */
const BULK_THRESHOLD = 15;

type SlfStation = { code: string; label: string; lon: number; lat: number; elevation: number | null; type: string };
type SlfRow = { station_code?: string; measure_date: string; HS: number | null; TA_30MIN_MEAN: number | null };

export function parseSlfStations(json: unknown): StationMeta[] {
  if (!Array.isArray(json)) return [];
  const out: StationMeta[] = [];
  for (const s of json as SlfStation[]) {
    if (s.type !== "SNOW_FLAT" || !Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
    out.push({
      provider: "slf",
      code: s.code,
      name: s.label,
      lat: s.lat,
      lng: s.lon,
      elevationM: Number.isFinite(s.elevation) ? s.elevation : null,
      license: P.license,
      attribution: P.attribution,
      sourceUrl: P.sourceUrl,
    });
  }
  return out;
}

/** Serie per stazione dalle righe (singola stazione o cumulativo). `fallbackCode` per l'endpoint per-stazione. */
export function parseSlfSeries(json: unknown, fallbackCode?: string): Map<string, SeriesPoint[]> {
  const map = new Map<string, SeriesPoint[]>();
  if (!Array.isArray(json)) return map;
  for (const r of json as SlfRow[]) {
    const code = r.station_code ?? fallbackCode;
    const t = Date.parse(r.measure_date.endsWith("Z") ? r.measure_date : `${r.measure_date}Z`);
    if (!code || !Number.isFinite(t)) continue;
    pushPoint(map, code, { t, hs: cleanHs(r.HS), ta: cleanTa(r.TA_30MIN_MEAN) });
  }
  for (const [k, v] of map) map.set(k, mergeByTime(v));
  return map;
}

export async function fetchSlfStations(): Promise<StationMeta[]> {
  return parseSlfStations(await fetchJson(`${BASE}/stations`));
}

export async function fetchSlfObservations(codes: string[]): Promise<SnowObservation[]> {
  const out: SnowObservation[] = [];
  if (codes.length > BULK_THRESHOLD) {
    const series = parseSlfSeries(await fetchJson(`${BASE}/measurements`, { timeoutMs: 60_000 }));
    for (const code of codes) {
      const o = summarizeSeries("slf", code, series.get(code) ?? []);
      if (o) out.push(o);
    }
    return out;
  }
  for (const code of codes) {
    try {
      const rows = await fetchJson(`${BASE}/station/${encodeURIComponent(code)}/measurements?period_in_days=3`);
      const o = summarizeSeries("slf", code, parseSlfSeries(rows, code).get(code) ?? []);
      if (o) out.push(o);
    } catch {
      /* stazione non raggiungibile: si salta */
    }
    await sleep(500);
  }
  return out;
}
