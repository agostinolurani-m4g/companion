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
 * ARPA Lombardia via dati.lombardia.it (Socrata, CC0).
 * nf78-nj6b = anagrafica sensori (tipologia "Altezza Neve" / "Temperatura"), 647i-nhxk = dati sensori meteo.
 * Gli orari del dataset sono in ora solare (UTC+1 fisso).
 */
const HOST = "https://www.dati.lombardia.it/resource";
const SENSORS = `${HOST}/nf78-nj6b.json`;
const DATA = `${HOST}/647i-nhxk.json`;
const P = SNOW_PROVIDERS["arpa-lombardia"];

type LoSensor = {
  idsensore: string;
  tipologia: string;
  idstazione: string;
  nomestazione: string;
  quota?: string;
  lat?: string;
  lng?: string;
  storico?: string;
};
type LoValue = { idsensore: string; data: string; valore: string; stato?: string };

const q = (params: Record<string, string>) => new URLSearchParams(params).toString();

/** Una stazione per sensore neve attivo (storico = N). code = idstazione. */
export function parseLombardiaStations(json: unknown): StationMeta[] {
  if (!Array.isArray(json)) return [];
  const seen = new Set<string>();
  const out: StationMeta[] = [];
  for (const s of json as LoSensor[]) {
    if (s.tipologia !== "Altezza Neve" || s.storico === "S" || seen.has(s.idstazione)) continue;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    seen.add(s.idstazione);
    const quota = Number(s.quota);
    out.push({
      provider: "arpa-lombardia",
      code: s.idstazione,
      name: s.nomestazione,
      lat,
      lng,
      elevationM: s.quota != null && s.quota !== "" && Number.isFinite(quota) ? quota : null,
      license: P.license,
      attribution: P.attribution,
      sourceUrl: P.sourceUrl,
    });
  }
  return out;
}

/** "2026-12-03T12:40:00.000" (ora solare UTC+1) → ms epoch UTC. */
export function parseLombardiaTime(s: string): number {
  return Date.parse(`${s.slice(0, 19)}+01:00`);
}

/** Mappa idsensore → { idstazione, kind } per i sensori neve/temperatura di certe stazioni. */
export function sensorIndex(json: unknown): Map<string, { station: string; kind: "hs" | "ta" }> {
  const m = new Map<string, { station: string; kind: "hs" | "ta" }>();
  if (!Array.isArray(json)) return m;
  for (const s of json as LoSensor[]) {
    if (s.storico === "S") continue;
    if (s.tipologia === "Altezza Neve") m.set(s.idsensore, { station: s.idstazione, kind: "hs" });
    else if (s.tipologia === "Temperatura") m.set(s.idsensore, { station: s.idstazione, kind: "ta" });
  }
  return m;
}

/** Serie per stazione; si usano solo i valori validati (stato VA) e si scarta -9999. */
export function parseLombardiaSeries(
  values: unknown,
  index: Map<string, { station: string; kind: "hs" | "ta" }>,
): Map<string, SeriesPoint[]> {
  const map = new Map<string, SeriesPoint[]>();
  if (!Array.isArray(values)) return map;
  for (const r of values as LoValue[]) {
    const s = index.get(r.idsensore);
    if (!s || (r.stato && r.stato !== "VA")) continue;
    const t = parseLombardiaTime(r.data);
    const v = Number(r.valore);
    if (!Number.isFinite(t) || !Number.isFinite(v) || v <= -9990) continue;
    pushPoint(map, s.station, s.kind === "hs" ? { t, hs: cleanHs(v), ta: null } : { t, hs: null, ta: cleanTa(v) });
  }
  for (const [k, v] of map) map.set(k, mergeByTime(v));
  return map;
}

export async function fetchLombardiaStations(): Promise<StationMeta[]> {
  const json = await fetchJson(`${SENSORS}?${q({ tipologia: "Altezza Neve", $limit: "2000" })}`);
  return parseLombardiaStations(json);
}

export async function fetchLombardiaObservations(codes: string[], now = Date.now()): Promise<SnowObservation[]> {
  if (!codes.length) return [];
  const list = codes.map((c) => `'${c.replace(/[^0-9A-Za-z_-]/g, "")}'`).join(",");
  const sensors = await fetchJson(
    `${SENSORS}?${q({
      $where: `idstazione in(${list}) and tipologia in('Altezza Neve','Temperatura') and storico != 'S'`,
      $limit: "5000",
    })}`,
  );
  const index = sensorIndex(sensors);
  if (!index.size) return [];
  const ids = [...index.keys()].map((id) => `'${id.replace(/[^0-9A-Za-z_-]/g, "")}'`).join(",");
  // l'orario del dataset è UTC+1: la soglia si esprime nello stesso fuso
  const since = new Date(now - 4 * 86_400_000 + 3_600_000).toISOString().slice(0, 19);
  const values = await fetchJson(
    `${DATA}?${q({ $where: `idsensore in(${ids}) and data > '${since}'`, $order: "data", $limit: "50000" })}`,
    { timeoutMs: 60_000 },
  );
  const series = parseLombardiaSeries(values, index);
  const out: SnowObservation[] = [];
  for (const code of codes) {
    const o = summarizeSeries("arpa-lombardia", code, series.get(code) ?? []);
    if (o) out.push(o);
  }
  return out;
}
