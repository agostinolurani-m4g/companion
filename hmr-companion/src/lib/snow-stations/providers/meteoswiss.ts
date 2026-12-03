import { SNOW_PROVIDERS } from "@/lib/snow-stations/types";
import {
  cleanHs,
  cleanTa,
  fetchText,
  mergeByTime,
  sleep,
  summarizeSeries,
  type SeriesPoint,
  type SnowObservation,
  type StationMeta,
} from "@/lib/snow-stations/providers/shared";

/**
 * MeteoSvizzera SwissMetNet (OGD, CC BY): CSV per stazione su data.geo.admin.ch.
 * Complementa SLF IMIS: altezza neve automatica (htoauts0, cm) e temperatura (tre200s0) ogni 10 min, in UTC.
 * `t_now` copre da mezzanotte, `t_recent` fino a ieri (file grande: si legge solo la coda con Range).
 */
const BASE = "https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn";
const P = SNOW_PROVIDERS.meteoswiss;
/** Coda del file `recent` da scaricare: ~3 giorni di righe a 10 min (≈ 130 byte/riga). */
const TAIL_BYTES = 90_000;

/** Riga CSV con separatore `;` (campi tra virgolette ammessi). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === ";" && !q) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function csvRows(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map(splitCsvLine);
}

/** Stazioni con sensore neve automatico ancora attivo (inventario) + anagrafica (coordinate, quota). */
export function parseSwissStations(metaCsv: string, inventoryCsv: string): StationMeta[] {
  const inv = csvRows(inventoryCsv);
  const ih = inv[0] ?? [];
  const iAbbr = ih.indexOf("station_abbr");
  const iPar = ih.indexOf("parameter_shortname");
  const iTill = ih.indexOf("data_till");
  const active = new Set<string>();
  for (const r of inv.slice(1)) if (r[iPar] === "htoauts0" && !r[iTill]) active.add(r[iAbbr]);

  const rows = csvRows(metaCsv);
  const h = rows[0] ?? [];
  const col = (n: string) => h.indexOf(n);
  const [cA, cN, cH, cLat, cLng] = [
    col("station_abbr"),
    col("station_name"),
    col("station_height_masl"),
    col("station_coordinates_wgs84_lat"),
    col("station_coordinates_wgs84_lon"),
  ];
  const out: StationMeta[] = [];
  for (const r of rows.slice(1)) {
    const code = r[cA];
    const lat = Number(r[cLat]);
    const lng = Number(r[cLng]);
    if (!code || !active.has(code) || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const el = Number(r[cH]);
    out.push({
      provider: "meteoswiss",
      code,
      name: r[cN] || code,
      lat,
      lng,
      elevationM: r[cH] !== "" && Number.isFinite(el) ? el : null,
      license: P.license,
      attribution: P.attribution,
      sourceUrl: P.sourceUrl,
    });
  }
  return out;
}

/** "03.12.2026 00:10" (UTC) → ms epoch. */
export function parseSwissTime(s: string): number {
  const m = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/.exec(s.trim());
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : NaN;
}

/**
 * Serie HS + temperatura da uno o più frammenti CSV della stessa stazione.
 * Le righe con un numero di campi diverso dall'intestazione (primo rigo di un frammento Range) si scartano.
 */
export function parseSwissSeries(header: string, ...chunks: string[]): SeriesPoint[] {
  const h = splitCsvLine(header.replace(/\r?\n.*/s, ""));
  const iT = h.indexOf("reference_timestamp");
  const iHs = h.indexOf("htoauts0");
  const iTa = h.indexOf("tre200s0");
  if (iT < 0 || iHs < 0) return [];
  const pts: SeriesPoint[] = [];
  for (const chunk of chunks) {
    for (const line of chunk.split(/\r?\n/)) {
      const f = splitCsvLine(line);
      if (f.length !== h.length) continue;
      const t = parseSwissTime(f[iT]);
      if (!Number.isFinite(t)) continue;
      pts.push({ t, hs: cleanHs(f[iHs]), ta: iTa >= 0 ? cleanTa(f[iTa]) : null });
    }
  }
  return mergeByTime(pts);
}

export async function fetchSwissStations(): Promise<StationMeta[]> {
  const [meta, inv] = await Promise.all([
    fetchText(`${BASE}/ogd-smn_meta_stations.csv`, { encoding: "windows-1252" }),
    fetchText(`${BASE}/ogd-smn_meta_datainventory.csv`, { encoding: "windows-1252" }),
  ]);
  return parseSwissStations(meta, inv);
}

export async function fetchSwissObservations(codes: string[]): Promise<SnowObservation[]> {
  const out: SnowObservation[] = [];
  for (const code of codes) {
    const a = code.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!a) continue;
    try {
      const now = await fetchText(`${BASE}/${a}/ogd-smn_${a}_t_now.csv`, { encoding: "windows-1252" });
      let tail = "";
      try {
        tail = await fetchText(`${BASE}/${a}/ogd-smn_${a}_t_recent.csv`, {
          headers: { Range: `bytes=-${TAIL_BYTES}` },
          encoding: "windows-1252",
        });
      } catch {
        /* senza storico recente restano solo le ultime ore: HN24/72 saranno null */
      }
      const o = summarizeSeries("meteoswiss", code, parseSwissSeries(now, now, tail));
      if (o) out.push(o);
    } catch {
      /* stazione non raggiungibile: si salta */
    }
    await sleep(400);
  }
  return out;
}
