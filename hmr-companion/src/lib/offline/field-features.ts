/**
 * POI dei pacchetti offline: il pacchetto salva una sola risposta di /api/v2/features per tutta l'area,
 * mentre la mappa chiede ogni volta la vista corrente (URL sempre diverso). Qui si rilegge quella
 * risposta e si applicano gli stessi filtri del server (vista, gruppi, zoom, sport).
 */
import type { OfflineBbox } from "@/lib/offline/area";
import { FIELD_CACHE_NAME } from "@/lib/offline/field-bundle";
import { kindRelevantForSport, kindVisibleAtZoom } from "@/lib/outdoor/kinds";
import type { OutdoorFeatureProperties } from "@/lib/outdoor/geojson";
import type { UserRouteActivity } from "@/lib/sports";

export type FieldFeatureQuery = {
  bbox: OfflineBbox;
  zoom: number;
  sport?: UserRouteActivity;
  groups?: readonly string[] | null;
};

function overlaps(a: OfflineBbox, b: OfflineBbox): boolean {
  return a.north >= b.south && a.south <= b.north && a.east >= b.west && a.west <= b.east;
}

function featureBbox(f: GeoJSON.Feature): OfflineBbox | null {
  const g = f.geometry;
  const coords = g?.type === "Point" ? [g.coordinates] : g?.type === "LineString" ? g.coordinates : null;
  if (!coords || coords.length === 0) return null;
  const b = { south: Infinity, west: Infinity, north: -Infinity, east: -Infinity };
  for (const [lng, lat] of coords) {
    b.west = Math.min(b.west, lng!);
    b.east = Math.max(b.east, lng!);
    b.south = Math.min(b.south, lat!);
    b.north = Math.max(b.north, lat!);
  }
  return b;
}

/** Unisce i POI dei pacchetti (un elemento può stare in più aree) e applica i filtri della mappa. */
export function selectFieldFeatures(collections: readonly GeoJSON.FeatureCollection[], q: FieldFeatureQuery) {
  const features: GeoJSON.Feature[] = [];
  const seen = new Set<string>();
  const counts = new Map<string, number>();
  for (const fc of collections) {
    for (const f of fc.features) {
      const p = f.properties as OutdoorFeatureProperties;
      if (seen.has(p.id)) continue;
      const b = featureBbox(f);
      if (!b || !overlaps(b, q.bbox)) continue;
      if (!kindVisibleAtZoom(p.kind, q.zoom)) continue;
      if (q.sport && !kindRelevantForSport(p.kind, q.sport)) continue;
      seen.add(p.id);
      // Come il server: i conteggi coprono tutti i gruppi, anche quelli spenti.
      counts.set(p.grp, (counts.get(p.grp) ?? 0) + 1);
      if (q.groups && q.groups.length > 0 && !q.groups.includes(p.grp)) continue;
      features.push(f);
    }
  }
  return {
    geojson: { type: "FeatureCollection", features } as GeoJSON.FeatureCollection,
    counts: [...counts].map(([grp, n]) => ({ grp, n })).sort((a, b) => b.n - a.n),
  };
}

/** POI salvati per la vista; null se nessun pacchetto scaricato la tocca. */
export async function readFieldFeatures(q: FieldFeatureQuery): Promise<ReturnType<typeof selectFieldFeatures> | null> {
  if (typeof caches === "undefined") return null;
  try {
    if (!(await caches.has(FIELD_CACHE_NAME))) return null;
    const cache = await caches.open(FIELD_CACHE_NAME);
    const collections: GeoJSON.FeatureCollection[] = [];
    for (const req of await cache.keys()) {
      const url = new URL(req.url);
      if (url.pathname !== "/api/v2/features") continue;
      const num = (k: string) => Number(url.searchParams.get(k));
      if (!overlaps({ south: num("south"), west: num("west"), north: num("north"), east: num("east") }, q.bbox)) continue;
      const data = (await (await cache.match(req))?.json()) as { geojson?: GeoJSON.FeatureCollection } | undefined;
      if (data?.geojson) collections.push(data.geojson);
    }
    return collections.length > 0 ? selectFieldFeatures(collections, q) : null;
  } catch {
    return null;
  }
}
