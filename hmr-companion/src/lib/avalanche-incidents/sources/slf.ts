import type { IncidentActivity } from "@/lib/avalanche-incidents/types";
import type { IncidentRow } from "@/lib/avalanche-incidents/store";

/**
 * SLF (WSL Institute for Snow and Avalanche Research), "Avalanche accidents in Switzerland since 1970/71".
 * EnviDat, licenza CC BY 4.0 (riuso commerciale ammesso con attribuzione), DOI 10.16904/envidat.411.
 */
export const SLF_SOURCE = "slf";
export const SLF_LICENSE = "CC-BY-4.0";
export const SLF_URL = "https://doi.org/10.16904/envidat.411";
export const SLF_ATTRIBUTION = "WSL Institute for Snow and Avalanche Research SLF, EnviDat (CC BY 4.0)";
export const SLF_CSV_URL =
  "https://www.envidat.ch/dataset/aa035efb-630a-4b7f-a406-f7a579a74de9/resource/944beac1-11d1-4c84-9bd9-683d12a3c581/download/version2_avalanche_accidents_all_switzerland_since_1970.csv";

/** Il CSV SLF avvolge tra virgolette l'intera riga quando un campo è quotato: la riga va "scartata" prima del parsing. */
function unwrapLine(line: string): string {
  const l = line.replace(/\r$/, "");
  if (l.length >= 2 && l.startsWith('"') && l.endsWith('"') && !/^"[^",]*",/.test(l)) {
    return l.slice(1, -1).replace(/""/g, '"');
  }
  return l;
}

export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

const ASPECTS = new Set(["N", "NE", "E", "SE", "S", "SW", "W", "NW"]);

function activityOf(v: string): IncidentActivity | null {
  switch (v.trim()) {
    case "tour":
      return "ski_touring";
    case "offpiste":
      return "off_piste";
    case "transportation.corridor":
      return "road";
    case "building":
      return "building";
    case "":
      return null;
    default:
      return "other";
  }
}

const num = (v: string | undefined): number | null => {
  if (v == null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Parser puro del CSV SLF → righe (scarta quelle senza data o coordinate valide). */
export function parseSlfCsv(text: string): IncidentRow[] {
  const lines = text.split("\n").map(unwrapLine);
  const h = lines.findIndex((l) => l.startsWith("avalanche.id,"));
  if (h < 0) return [];
  const header = splitCsvLine(lines[h]).map((x) => x.trim());
  const col = (name: string) => header.indexOf(name);
  const iId = col("avalanche.id");
  const iDate = col("date");
  const iMun = col("municipality");
  const iCanton = col("canton");
  const iLat = col("start.zone.coordinates.latitude");
  const iLng = col("start.zone.coordinates.longitude");
  const iEle = col("start.zone.elevation");
  const iAsp = col("start.zone.slope.aspect");
  const iDanger = col("forecasted.dangerlevel.rating1");
  const iDead = col("number.dead");
  const iCaught = col("number.caught");
  const iBuried = col("number.fully.buried");
  const iAct = col("activity");
  if ([iId, iDate, iLat, iLng].some((i) => i < 0)) return [];
  const rows: IncidentRow[] = [];
  for (const line of lines.slice(h + 1)) {
    if (!line.trim()) continue;
    const f = splitCsvLine(line);
    const date = f[iDate]?.trim();
    const lat = num(f[iLat]);
    const lng = num(f[iLng]);
    const id = f[iId]?.trim();
    if (!id || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || lat == null || lng == null) continue;
    const asp = f[iAsp]?.trim().toUpperCase() ?? "";
    const dl = num(f[iDanger]);
    const place = [f[iMun]?.trim(), f[iCanton]?.trim()].filter(Boolean);
    rows.push({
      source: SLF_SOURCE,
      extId: id,
      date,
      lat,
      lng,
      elevation: num(f[iEle]),
      aspect: ASPECTS.has(asp) ? asp : null,
      danger_level: dl != null && dl >= 1 && dl <= 5 ? Math.round(dl) : null,
      caught: num(f[iCaught]),
      buried: num(f[iBuried]),
      killed: num(f[iDead]),
      activity: activityOf(f[iAct] ?? ""),
      place: place.length ? (place.length === 2 ? `${place[0]} (${place[1]})` : place[0]) : null,
      description: null,
      url: SLF_URL,
      license: SLF_LICENSE,
      attribution: SLF_ATTRIBUTION,
      non_commercial: false,
    });
  }
  return rows;
}

export async function fetchSlfIncidents(url = process.env.AVALANCHE_SLF_CSV_URL || SLF_CSV_URL): Promise<IncidentRow[]> {
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(url, { headers: { "User-Agent": "hmr-companion/0.1" }, signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      if (attempt >= 3) throw e;
    }
    if (res?.ok) return parseSlfCsv(await res.text());
    if (res && res.status !== 429 && res.status < 500) throw new Error(`SLF CSV: HTTP ${res.status}`);
    if (attempt >= 3) throw new Error(`SLF CSV: HTTP ${res?.status ?? "rete"}`);
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
}
