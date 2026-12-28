/**
 * POI entro un raggio da tutta la traccia ("Dintorni · Lungo la traccia").
 * La traccia viene coperta da celle di griglia fisse: le stesse zone riusano la cache
 * anche se il percorso cambia un po'.
 */
import { corridorCells } from "@/lib/map/relief";
import type { Bbox } from "@/lib/overpass";
import { POI_KIND_META, type PoiKindMeta } from "@/lib/categories";

/** Tutti i tipi, come nella v1: anche market, farmacie, bancomat e fermate. */
export const ALONG_KINDS: PoiKindMeta[] = Object.values(POI_KIND_META);

export const ALONG_RADII_M = [500, 1000, 2000, 5000] as const;
export const ALONG_DEFAULT_RADIUS_M = 1000;
export const ALONG_MAX_RADIUS_M = 5000;
export const ALONG_CELL_DEG = 0.25;
/** Tetto di punti restituiti: oltre, si tengono i più vicini alla traccia. */
export const ALONG_MAX_POIS = 1500;

const M_PER_DEG = 111_320;
const RAD = Math.PI / 180;

/** Celle [south, west, north, east] che coprono il corridoio attorno alla traccia. */
export function alongCells(route: [number, number][], radiusM: number): Bbox[] {
  return corridorCells(route, radiusM / 1000, ALONG_CELL_DEG).map((key) => {
    const [i, j] = key.split(":").map(Number);
    return [j * ALONG_CELL_DEG, i * ALONG_CELL_DEG, (j + 1) * ALONG_CELL_DEG, (i + 1) * ALONG_CELL_DEG];
  });
}

export type WithAlong<T> = T & { along_km: number; dist_m: number };

/**
 * Punti entro `radiusM` dalla traccia, in ordine di km. La scala est-ovest usa la latitudine del
 * punto (non quella di partenza): resta giusta anche su tracce di centinaia di km.
 */
export function poisWithinRoute<T extends { lat: number; lng: number }>(
  route: [number, number][],
  points: T[],
  radiusM: number,
): { items: WithAlong<T>[]; truncated: boolean } {
  if (route.length < 2) return { items: [], truncated: false };
  const cum = [0];
  for (let i = 1; i < route.length; i++) {
    const [aLng, aLat] = route[i - 1];
    const [bLng, bLat] = route[i];
    const k = Math.cos(((aLat + bLat) / 2) * RAD);
    cum.push(cum[i - 1] + Math.hypot((bLng - aLng) * k, bLat - aLat) * M_PER_DEG);
  }
  const hits: WithAlong<T>[] = [];
  for (const p of points) {
    const kx = Math.cos(p.lat * RAD) * M_PER_DEG;
    let best = Infinity;
    let along = 0;
    for (let i = 0; i < route.length - 1; i++) {
      const ay = (route[i][1] - p.lat) * M_PER_DEG;
      const by = (route[i + 1][1] - p.lat) * M_PER_DEG;
      if ((ay > radiusM && by > radiusM) || (ay < -radiusM && by < -radiusM)) continue;
      const ax = (route[i][0] - p.lng) * kx;
      const bx = (route[i + 1][0] - p.lng) * kx;
      if ((ax > radiusM && bx > radiusM) || (ax < -radiusM && bx < -radiusM)) continue;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) {
        best = d;
        along = cum[i] + t * (cum[i + 1] - cum[i]);
      }
    }
    if (best <= radiusM) hits.push({ ...p, dist_m: Math.round(best), along_km: Math.round(along / 100) / 10 });
  }
  const truncated = hits.length > ALONG_MAX_POIS;
  const kept = truncated ? [...hits].sort((a, b) => a.dist_m - b.dist_m).slice(0, ALONG_MAX_POIS) : hits;
  return { items: kept.sort((a, b) => a.along_km - b.along_km || a.dist_m - b.dist_m), truncated };
}
