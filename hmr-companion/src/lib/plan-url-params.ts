import { kindMeta } from "@/lib/outdoor/kinds";
import type { OutdoorGroup } from "@/lib/outdoor/groups";
import { SECTIONS, type SectionId } from "@/lib/sections";
import { SPORTS, isUserRouteActivity, type MapOverlayId, type UserRouteActivity } from "@/lib/sports";

/**
 * Parametri URL del pianificatore (/v2/plan) usati dalle sezioni Bike e Trekking.
 * Tutti opzionali e retro-compatibili: senza parametri il pianificatore resta quello di sempre.
 *
 * - `activity=<sport>`: sport iniziale.
 * - `section=bike|trek`: attività di ripiego (se `activity` manca) e livelli mappa della sezione.
 * - `tab=outing`: apre la scheda Gita (tappe, notti fuori); è il modo per la pianificazione su più giorni.
 * - `mode=explore&poi=<tipi>`: in Esplora mostra solo questi tipi di punti (id reali o alias italiani).
 */

export type PlanSection = Exclude<SectionId, "ski">;

export function parsePlanSection(raw: string | null | undefined): PlanSection | null {
  return raw === "bike" || raw === "trek" ? raw : null;
}

/** Sport iniziale: `activity` valido, altrimenti il primo sport primario della sezione, altrimenti "hike". */
export function resolvePlanActivity(
  activityParam: string | null | undefined,
  section: PlanSection | null,
): UserRouteActivity {
  if (activityParam && isUserRouteActivity(activityParam)) return activityParam;
  if (section) return SECTIONS[section].primary[0];
  return "hike";
}

const overlayCache = new Map<PlanSection, MapOverlayId[]>();

/**
 * Livelli mappa della sezione: unione dei livelli già consigliati dagli sport primari
 * (SPORTS[sport].defaultOverlays), senza duplicare la logica. Array stabile per sezione.
 */
export function sectionOverlays(section: PlanSection): MapOverlayId[] {
  const hit = overlayCache.get(section);
  if (hit) return hit;
  const out: MapOverlayId[] = [];
  for (const sport of SECTIONS[section].primary) {
    for (const id of SPORTS[sport].defaultOverlays) if (!out.includes(id)) out.push(id);
  }
  overlayCache.set(section, out);
  return out;
}

/** Alias italiani (singolare/plurale) -> id reale del tipo di punto. */
const POI_ALIASES: Record<string, string> = {
  rifugio: "alpine_hut",
  rifugi: "alpine_hut",
  bivacco: "wilderness_hut",
  bivacchi: "wilderness_hut",
  acqua: "drinking_water",
  alimentari: "shop_supermarket",
  supermercato: "shop_supermarket",
  supermercati: "shop_supermarket",
  ciclofficina: "bicycle_repair",
  ciclofficine: "bicycle_repair",
};

/** Tipi di punti proposti come filtro in Esplora. */
export const EXPLORE_POI_KINDS: readonly string[] = [
  "alpine_hut",
  "wilderness_hut",
  "drinking_water",
  "shop_supermarket",
  "bicycle_repair",
];

/** Interpreta `poi=a,b,c`: solo tipi esistenti, senza duplicati. */
export function parsePoiKinds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const key = part.trim().toLowerCase();
    if (!key) continue;
    const kind = POI_ALIASES[key] ?? key;
    if (kindMeta(kind) && !out.includes(kind)) out.push(kind);
  }
  return out;
}

/** Gruppi dei tipi scelti (per la richiesta all'API, che filtra per gruppo). */
export function poiKindGroups(kinds: readonly string[]): OutdoorGroup[] {
  const out: OutdoorGroup[] = [];
  for (const k of kinds) {
    const g = kindMeta(k)?.group;
    if (g && !out.includes(g)) out.push(g);
  }
  return out;
}

/** Filtra una FeatureCollection outdoor sui soli tipi scelti. */
export function filterFeaturesByKinds(
  fc: GeoJSON.FeatureCollection | null,
  kinds: readonly string[],
): GeoJSON.FeatureCollection | null {
  if (!fc || kinds.length === 0) return fc;
  return {
    type: "FeatureCollection",
    features: fc.features.filter((f) => kinds.includes((f.properties as { kind?: string } | null)?.kind ?? "")),
  };
}
