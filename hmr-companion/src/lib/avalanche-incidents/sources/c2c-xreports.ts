import { c2cPointWgs84 } from "@/lib/camptocamp";
import type { IncidentActivity } from "@/lib/avalanche-incidents/types";
import type { IncidentRow } from "@/lib/avalanche-incidents/store";

/**
 * Rapporti d'incidente camptocamp (xreports). Documenti personali CC-BY-NC-ND 3.0, come le uscite:
 * testo originale (non tradotto né riassunto), autore e link per riga, marcati non commerciali.
 * Importati e mostrati solo con env `C2C_XREPORTS=1`.
 */
export const C2C_XREPORT_SOURCE = "c2c";
export const C2C_XREPORT_LICENSE = "CC-BY-NC-ND-3.0";
const API = "https://api.camptocamp.org";
const UA = "hmr-companion/0.1";

type XLocale = { lang: string; title?: string | null; description?: string | null };
export type C2cXreport = {
  document_id: number;
  locales?: XLocale[];
  geometry?: { geom?: string | null } | null;
  elevation?: number | null;
  date?: string | null;
  event_type?: string | null;
  event_activity?: string | null;
  nb_participants?: number | null;
  nb_impacted?: number | null;
  avalanche_level?: string | null;
  avalanche_slope?: string | null;
  author?: { name?: string | null } | null;
  license?: { id?: string; url?: string; attribution_url?: string } | null;
};

const LANG_PREF = ["it", "en", "fr", "de", "es"];
const pickLocale = (ls: XLocale[]): XLocale | null => {
  for (const l of LANG_PREF) {
    const h = ls.find((x) => x.lang === l);
    if (h) return h;
  }
  return ls[0] ?? null;
};

function activityOf(v: string | null | undefined): IncidentActivity | null {
  switch (v) {
    case "skitouring":
      return "ski_touring";
    case "snowshoeing":
      return "snowshoe";
    case "alpine_climbing":
    case "ice_climbing":
    case "snow_ice_mixed":
    case "mountain_climbing":
      return "climbing";
    case null:
    case undefined:
    case "":
      return null;
    default:
      return "other";
  }
}

/** Parser puro: solo gli xreport di tipo valanga con data e coordinate; `detail` (opzionale) aggiunge autore e testo. */
export function parseC2cXreport(list: C2cXreport, detail?: C2cXreport | null): IncidentRow | null {
  if (list.event_type !== "avalanche" || !list.date) return null;
  const pt = c2cPointWgs84(list.geometry?.geom);
  if (!pt) return null;
  const loc = pickLocale(detail?.locales ?? list.locales ?? []);
  const lvl = /^level_([1-5])$/.exec(list.avalanche_level ?? "");
  const lang = loc?.lang ?? "fr";
  const author = detail?.author?.name?.trim() || null;
  const text = loc?.description?.trim() || null;
  return {
    source: C2C_XREPORT_SOURCE,
    extId: String(list.document_id),
    date: list.date,
    lat: pt[1],
    lng: pt[0],
    elevation: list.elevation ?? null,
    aspect: null,
    danger_level: lvl ? Number(lvl[1]) : null,
    caught: list.nb_impacted ?? null,
    buried: null,
    killed: null,
    activity: activityOf(list.event_activity),
    place: loc?.title?.trim() || null,
    description: text,
    url: list.license?.attribution_url ?? `https://www.camptocamp.org/xreports/${list.document_id}/${lang}`,
    license: list.license?.id ?? C2C_XREPORT_LICENSE,
    attribution: `${author ? `${author}, ` : ""}camptocamp.org (${list.license?.id ?? C2C_XREPORT_LICENSE}, uso non commerciale)`,
    non_commercial: true,
  };
}

async function get<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(`${API}${path}`, {
        headers: { "User-Agent": UA, Accept: "application/json" },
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Scarica tutti gli xreport di valanga (~160) con dettaglio; ~2 richieste/s. */
export async function fetchC2cXreportIncidents(pauseMs = 500): Promise<IncidentRow[]> {
  const avalanche: C2cXreport[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await get<{ documents: C2cXreport[]; total: number }>(`/xreports?limit=100&offset=${offset}`);
    avalanche.push(...page.documents.filter((d) => d.event_type === "avalanche"));
    if (!page.documents.length || offset + 100 >= page.total) break;
    await sleep(pauseMs);
  }
  const rows: IncidentRow[] = [];
  for (const x of avalanche) {
    let detail: C2cXreport | null = null;
    try {
      await sleep(pauseMs);
      detail = await get<C2cXreport>(`/xreports/${x.document_id}`);
    } catch {
      detail = null;
    }
    const r = parseC2cXreport(x, detail);
    if (r) rows.push(r);
  }
  return rows;
}
