/**
 * Resolver POI: SQLite locale (Italia) con fallback automatico a Overpass.
 */
import type { OsmPoiRow, PoiCategory } from "./db";
import {
  localCoverageContainsAround,
  localCoverageContainsBbox,
  hasLocalPois,
  queryLocalPoisAround,
  queryLocalPoisInBbox,
} from "./db";
import {
  clampPoiHarvestRadiusM,
  fetchPoiTypesAround,
  fetchPoiTypesInBbox,
  type Bbox,
  type BboxCategoryKey,
  type OsmNode,
} from "./overpass";

const BBOX_KEY_TO_CATEGORIES: Record<BboxCategoryKey, PoiCategory[]> = {
  water: ["water"],
  hut: ["hut"],
  lodging: ["lodging"],
  campsite: ["campsite"],
  shop: ["shop"],
  food: ["restaurant"],
  health: ["pharmacy"],
  utilities: ["atm", "bus"],
};

export type PoiSource = "local" | "overpass";

export function poiCategoriesFromBboxKeys(keys: BboxCategoryKey[] | null): PoiCategory[] | null {
  if (!keys || keys.length === 0) return null;
  const set = new Set<PoiCategory>();
  for (const k of keys) {
    for (const c of BBOX_KEY_TO_CATEGORIES[k]) set.add(c);
  }
  return set.size > 0 ? Array.from(set) : null;
}

function rowToOsmNode(row: OsmPoiRow): OsmNode {
  let tags: Record<string, string> = {};
  try {
    tags = JSON.parse(row.tags_json) as Record<string, string>;
  } catch {
    tags = {};
  }
  return {
    type: row.osm_type,
    id: row.osm_id,
    lat: row.lat,
    lon: row.lng,
    tags,
  };
}

export async function getPoiTypesInBbox(
  bbox: Bbox,
  bboxKeys: BboxCategoryKey[] | null
): Promise<{ nodes: OsmNode[]; source: PoiSource }> {
  const [south, west, north, east] = bbox;
  if (hasLocalPois() && localCoverageContainsBbox(south, west, north, east)) {
    const categories = poiCategoriesFromBboxKeys(bboxKeys);
    const rows = queryLocalPoisInBbox(south, west, north, east, categories);
    if (rows.length > 0) {
      return { nodes: rows.map(rowToOsmNode), source: "local" };
    }
    // Il bbox rettangolare dell'Italia copre anche Svizzera/Austria/Francia/Slovenia:
    // se nell'area non esiste alcun POI locale di nessuna categoria, fai fallback su Overpass.
    const anyLocal = categories == null ? [] : queryLocalPoisInBbox(south, west, north, east, null);
    if (anyLocal.length > 0) {
      return { nodes: [], source: "local" };
    }
  }
  const nodes = await fetchPoiTypesInBbox(bbox, bboxKeys);
  return { nodes, source: "overpass" };
}

export async function getPoiTypesAround(
  lat: number,
  lng: number,
  radiusM: number,
  bboxKeys: BboxCategoryKey[] | null
): Promise<{ nodes: OsmNode[]; source: PoiSource }> {
  const rEff = clampPoiHarvestRadiusM(radiusM);
  if (hasLocalPois() && localCoverageContainsAround(lat, lng, rEff)) {
    const categories = poiCategoriesFromBboxKeys(bboxKeys);
    const rows = queryLocalPoisAround(lat, lng, rEff, categories);
    if (rows.length > 0) {
      return { nodes: rows.map(rowToOsmNode), source: "local" };
    }
    const anyLocal = categories == null ? [] : queryLocalPoisAround(lat, lng, rEff, null);
    if (anyLocal.length > 0) {
      return { nodes: [], source: "local" };
    }
  }
  const nodes = await fetchPoiTypesAround(lat, lng, radiusM, bboxKeys);
  return { nodes, source: "overpass" };
}
