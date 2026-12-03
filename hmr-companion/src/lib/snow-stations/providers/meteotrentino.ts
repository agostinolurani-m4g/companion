import { SNOW_PROVIDERS } from "@/lib/snow-stations/types";
import {
  cleanHs,
  cleanTa,
  fetchJson,
  fetchText,
  mergeByTime,
  romeLocalToUtc,
  sleep,
  summarizeSeries,
  xmlBlocks,
  xmlText,
  type SeriesPoint,
  type SnowObservation,
  type StationMeta,
} from "@/lib/snow-stations/providers/shared";

/**
 * Meteotrentino (Provincia autonoma di Trento, CC BY 4.0), servizi XML/JSON su dati.meteotrentino.it.
 * Due famiglie di stazioni sotto lo stesso provider:
 *  - stazioni automatiche "T####" con sensore neve (HS ogni 15 min, ultime ~38 h): getLastDataOfMeteoStation;
 *  - campi neve (osservatori, codici tipo "11AN"): una lettura manuale al giorno (HS, neve fresca HN, T).
 */
const BASE = "https://dati.meteotrentino.it/service.asmx";
const P = SNOW_PROVIDERS.meteotrentino;

const isAutoCode = (code: string) => /^T\d+$/.test(code);

/** Stazioni automatiche attive (senza data di fine) che hanno il sensore neve. */
export function parseTrentinoAutoStations(listXml: string, sensorsJson: unknown): StationMeta[] {
  const withSnow = new Set<string>();
  const dot = (sensorsJson as { dotazioneSensori?: Array<{ staz?: string; neve?: string }> } | null)?.dotazioneSensori;
  if (Array.isArray(dot)) for (const d of dot) if (d.staz && d.neve === "true") withSnow.add(d.staz);
  const out: StationMeta[] = [];
  for (const b of xmlBlocks(listXml, "pointOfMeasureInfo")) {
    const code = xmlText(b, "code");
    if (!code || !withSnow.has(code) || xmlText(b, "enddate")) continue;
    const lat = Number(xmlText(b, "latitude"));
    const lng = Number(xmlText(b, "longitude"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const el = Number(xmlText(b, "elevation"));
    out.push({
      provider: "meteotrentino",
      code,
      name: xmlText(b, "name") ?? code,
      lat,
      lng,
      elevationM: Number.isFinite(el) ? el : null,
      license: P.license,
      attribution: P.attribution,
      sourceUrl: P.sourceUrl,
    });
  }
  return out;
}

type CampoNeve = { codice?: string; nome?: string; quota?: number; lat?: number; lon?: number };

/** Anagrafica dei campi neve (listaCampiNeveJson). */
export function parseTrentinoCampiNeve(json: unknown): StationMeta[] {
  const list = (json as { listacampineve?: CampoNeve[] } | null)?.listacampineve;
  if (!Array.isArray(list)) return [];
  const out: StationMeta[] = [];
  for (const c of list) {
    if (!c.codice || !Number.isFinite(c.lat) || !Number.isFinite(c.lon)) continue;
    out.push({
      provider: "meteotrentino",
      code: c.codice,
      name: `${c.nome ?? c.codice} (campo neve)`,
      lat: c.lat as number,
      lng: c.lon as number,
      elevationM: Number.isFinite(c.quota) ? (c.quota as number) : null,
      license: P.license,
      attribution: P.attribution,
      sourceUrl: P.sourceUrl,
    });
  }
  return out;
}

/** "2026-12-03T14:15:00+01" → ms epoch UTC (offset a sole ore). */
export function parseTrentinoTime(s: string): number {
  return Date.parse(s.replace(/([+-]\d{2})$/, "$1:00"));
}

/** Serie HS + temperatura da getLastDataOfMeteoStation. */
export function parseTrentinoAutoSeries(xml: string): SeriesPoint[] {
  const pts: SeriesPoint[] = [];
  const grab = (tag: string, fn: (v: number) => number | null, key: "hs" | "ta") => {
    for (const b of xmlBlocks(xml, tag)) {
      const d = xmlText(b, "date");
      const v = xmlText(b, "value");
      if (!d || v == null) continue;
      const t = parseTrentinoTime(d);
      const val = fn(Number(v));
      if (Number.isFinite(t)) pts.push(key === "hs" ? { t, hs: val, ta: null } : { t, hs: null, ta: val });
    }
  };
  grab("snow_depth", (v) => cleanHs(v), "hs");
  grab("air_temperature", (v) => cleanTa(v), "ta");
  return mergeByTime(pts);
}

/** Campo del rilievo manuale: "012" → 12, "///" / "// " → null, " 3  " → 3. */
function num(s: string | null): number | null {
  if (s == null) return null;
  const t = s.trim();
  if (!t || t.includes("/")) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Ultimo rilievo manuale per campo neve (tuttiUltimiRilieviNeve): HS, HN (= neve fresca 24 h), T alle ore del rilievo. */
export function parseTrentinoRilievi(xml: string): SnowObservation[] {
  const best = new Map<string, SnowObservation>();
  for (const b of xmlBlocks(xml, "rilievo_neve")) {
    const code = xmlText(b, "codStaz");
    const dm = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(xmlText(b, "dataMis") ?? "");
    const ora = (xmlText(b, "oraDB") ?? "").trim();
    if (!code || !dm || !/^\d{3,4}$/.test(ora)) continue;
    const hs = cleanHs(num(xmlText(b, "hs")));
    if (hs == null) continue;
    const o = Number(ora.padStart(4, "0"));
    const observedAt = romeLocalToUtc(Number(dm[3]), Number(dm[2]), Number(dm[1]), Math.floor(o / 100), o % 100);
    const hn = num(xmlText(b, "hn"));
    const cur = best.get(code);
    if (cur && cur.observedAt >= observedAt) continue;
    best.set(code, {
      provider: "meteotrentino",
      code,
      observedAt,
      hsCm: hs,
      hn24Cm: hn != null && hn >= 0 && hn < 300 ? hn : null,
      hn72Cm: null,
      taC: cleanTa(num(xmlText(b, "ta"))),
    });
  }
  return [...best.values()];
}

export async function fetchTrentinoStations(): Promise<StationMeta[]> {
  const [listXml, sensors, campi, rilievi] = await Promise.all([
    fetchText(`${BASE}/getListOfMeteoStations`, { timeoutMs: 60_000 }),
    fetchJson(`${BASE}/sensoriStazioniGeoJson`, { timeoutMs: 60_000 }),
    fetchJson(`${BASE}/listaCampiNeveJson`, { timeoutMs: 60_000 }),
    fetchText(`${BASE}/tuttiUltimiRilieviNeve`, { timeoutMs: 60_000 }),
  ]);
  // dei campi neve si tengono solo quelli con un rilievo recente (l'anagrafica include campi dismessi o stagionali)
  const attivi = new Set(parseTrentinoRilievi(rilievi).map((o) => o.code));
  return [
    ...parseTrentinoAutoStations(listXml, sensors),
    ...parseTrentinoCampiNeve(campi).filter((c) => attivi.has(c.code)),
  ];
}

export async function fetchTrentinoObservations(codes: string[]): Promise<SnowObservation[]> {
  const out: SnowObservation[] = [];
  const auto = codes.filter(isAutoCode);
  const campi = codes.filter((c) => !isAutoCode(c));
  // una richiesta per stazione automatica, in sequenza (~2 req/s)
  for (const code of auto) {
    try {
      const xml = await fetchText(`${BASE}/getLastDataOfMeteoStation?codice=${encodeURIComponent(code)}`, {
        timeoutMs: 60_000,
      });
      const o = summarizeSeries("meteotrentino", code, parseTrentinoAutoSeries(xml));
      if (o) out.push(o);
    } catch {
      /* stazione non raggiungibile: si salta */
    }
    await sleep(500);
  }
  if (campi.length) {
    const want = new Set(campi);
    const xml = await fetchText(`${BASE}/tuttiUltimiRilieviNeve`, { timeoutMs: 60_000 });
    out.push(...parseTrentinoRilievi(xml).filter((o) => want.has(o.code)));
  }
  return out;
}
