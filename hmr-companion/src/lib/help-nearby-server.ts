/**
 * "Aiuto qui" lato server: query al DB locale (SQLite) per bbox attorno al punto e, se per
 * ospedale / stazione / farmacia / defibrillatore il DB non trova nulla nel raggio, completamento
 * con una query Overpass mirata (budget ~8 s, cache in memoria; in caso di errore si restituiscono
 * comunque i dati locali con source "local").
 */
import { getDb } from "./db";
import { detectCountries } from "./emergency";
import { BIKE_ON_TRAIN_IT } from "./bike-on-train";
import {
  HELP_GROUPS,
  OVERPASS_FALLBACK_KINDS,
  bboxForRadius,
  buildHelpGroups,
  distanceBearing,
  type HelpSourceRow,
} from "./help-nearby";
import type { HelpNearbyResponse } from "./help-types";
import { queryOutdoorFeaturesInBbox } from "./outdoor/store";
import { fetchOverpassRawElements, toOsmNode } from "./overpass";

/** Pagina di emergenza: meglio rispondere subito con i dati locali che far aspettare. */
const OVERPASS_BUDGET_MS = 4000;
const CACHE_TTL_MS = 6 * 3600_000;
const FAIL_TTL_MS = 2 * 60_000;
const CACHE_MAX = 200;

type FallbackKind = (typeof OVERPASS_FALLBACK_KINDS)[number];

const OSM_FILTER: Record<FallbackKind, string> = {
  hospital: `["amenity"="hospital"]`,
  pharmacy: `["amenity"="pharmacy"]`,
  defibrillator: `["emergency"="defibrillator"]`,
  train_station: `["railway"~"^(station|halt)$"]`,
};

type CacheEntry = { at: number; rows: HelpSourceRow[] | null };
const overpassCache = new Map<string, CacheEntry>();

function cacheKey(kind: string, lat: number, lng: number): string {
  return `${kind}:${lat.toFixed(2)}:${lng.toFixed(2)}`;
}

function radiusOf(kind: string): number {
  for (const g of HELP_GROUPS) for (const k of g.kinds) if (k.kind === kind) return k.radiusM;
  return 0;
}

function localRows(lat: number, lng: number): HelpSourceRow[] {
  const db = getDb();
  const out: HelpSourceRow[] = [];
  for (const g of HELP_GROUPS) {
    for (const k of g.kinds) {
      const [south, west, north, east] = bboxForRadius(lat, lng, k.radiusM);
      const rows = queryOutdoorFeaturesInBbox(db, { south, west, north, east, zoom: 22, kinds: [k.kind], limit: 5000 });
      for (const r of rows) {
        out.push({ id: r.id, kind: r.kind, name: r.name, lat: r.lat, lng: r.lng, ele: r.ele, tags_json: r.tags_json });
      }
    }
  }
  return out;
}

function hasWithinRadius(rows: HelpSourceRow[], kind: string, lat: number, lng: number): boolean {
  const r = radiusOf(kind);
  return rows.some((x) => x.kind === kind && distanceBearing({ lat, lng }, x).distanceM <= r);
}

async function overpassForKinds(kinds: FallbackKind[], lat: number, lng: number): Promise<HelpSourceRow[]> {
  const now = Date.now();
  const result: HelpSourceRow[] = [];
  const toFetch: FallbackKind[] = [];
  for (const k of kinds) {
    const hit = overpassCache.get(cacheKey(k, lat, lng));
    const ttl = hit?.rows ? CACHE_TTL_MS : FAIL_TTL_MS;
    if (hit && now - hit.at < ttl) {
      if (hit.rows) result.push(...hit.rows);
    } else toFetch.push(k);
  }
  if (!toFetch.length) return result;

  const parts = toFetch.map((k) => `nwr${OSM_FILTER[k]}(around:${radiusOf(k)},${lat},${lng});`).join("");
  const query = `[out:json][timeout:4];(${parts});out center tags 120;`;
  const byKind = new Map<FallbackKind, HelpSourceRow[]>(toFetch.map((k) => [k, []]));
  try {
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("overpass timeout")), OVERPASS_BUDGET_MS));
    const raw = await Promise.race([fetchOverpassRawElements(query), timeout]);
    for (const el of raw) {
      const n = toOsmNode(el);
      if (!n) continue;
      const tags = n.tags ?? {};
      const kind = toFetch.find((k) => matchesKind(k, tags));
      if (!kind) continue;
      const ele = tags.ele ? parseFloat(tags.ele) : NaN;
      const lt = n.lat;
      const ln = n.lon;
      if (lt == null || ln == null) continue;
      byKind.get(kind)!.push({
        id: `osm:${n.type}/${n.id}`,
        kind,
        name: tags.name ?? null,
        lat: lt,
        lng: ln,
        ele: Number.isFinite(ele) ? ele : null,
        tags_json: JSON.stringify(tags),
      });
    }
    for (const [k, rows] of byKind) {
      overpassCache.set(cacheKey(k, lat, lng), { at: Date.now(), rows });
      result.push(...rows);
    }
  } catch {
    for (const k of toFetch) overpassCache.set(cacheKey(k, lat, lng), { at: Date.now(), rows: null });
  }
  if (overpassCache.size > CACHE_MAX) {
    for (const key of overpassCache.keys()) {
      overpassCache.delete(key);
      if (overpassCache.size <= CACHE_MAX / 2) break;
    }
  }
  return result;
}

function matchesKind(kind: FallbackKind, tags: Record<string, string>): boolean {
  switch (kind) {
    case "hospital":
      return tags.amenity === "hospital";
    case "pharmacy":
      return tags.amenity === "pharmacy";
    case "defibrillator":
      return tags.emergency === "defibrillator";
    case "train_station":
      return tags.railway === "station" || tags.railway === "halt";
  }
}

export async function buildHelpNearby(lat: number, lng: number, now: Date = new Date()): Promise<HelpNearbyResponse> {
  const rows = localRows(lat, lng);
  const missing = OVERPASS_FALLBACK_KINDS.filter((k) => !hasWithinRadius(rows, k, lat, lng));
  let source: HelpNearbyResponse["source"] = "local";
  if (missing.length) {
    const extra = await overpassForKinds(missing, lat, lng);
    if (extra.length) {
      rows.push(...extra);
      source = "local+overpass";
    }
  }
  const groups = buildHelpGroups(rows, { lat, lng }, now);
  const inItaly = detectCountries(lat, lng).primary === "IT";
  return {
    at: { lat, lng },
    generatedAt: now.toISOString(),
    source,
    groups,
    bikeOnTrain: inItaly ? BIKE_ON_TRAIN_IT : [],
  };
}
