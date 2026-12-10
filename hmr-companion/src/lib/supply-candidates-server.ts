/**
 * Candidati di rifornimento lato server: query al DB locale (SQLite) a pezzi lungo il percorso,
 * proiezione sulla traccia e, se richiesto, arricchimento con Overpass (negozi/bar/acqua),
 * con cache in memoria. Se Overpass fallisce si restituiscono i dati locali.
 */
import { createHash } from "node:crypto";
import { getDb } from "./db";
import { routeLengthKm, pointsAlongRoute } from "./geo-along";
import { simplifyToMaxPoints } from "./line-simplify";
import { queryOutdoorFeaturesInBbox } from "./outdoor/store";
import { fetchOverpassRawElements, toOsmNode } from "./overpass";
import {
  SUPPLY_CATEGORIES,
  allLocalKinds,
  categoryKinds,
  categoryMaxCorridorM,
  corridorFor,
  chunkBboxes,
  dedupeCandidates,
  hitsToCandidates,
  mergeOverpass,
  overpassKind,
  sortCandidates,
  type SupplyRow,
} from "./supply-candidates";
import type { SupplyCandidate, SupplyCandidatesResponse } from "./supply-types";

const ROUTE_MAX_POINTS = 1500;
const OVERPASS_POINTS_PER_QUERY = 400;
/** Stazioni da Overpass entro questa distanza (m). */
const OVERPASS_STATION_M = 5000;
const OVERPASS_AROUND_M = 800;
/** Quanto la richiesta aspetta Overpass prima di rispondere con i dati locali (il recupero continua in background). */
const OVERPASS_WAIT_MS = 12_000;
/** Tetto totale del recupero in background. */
const OVERPASS_BUDGET_MS = 120_000;
/** Query Overpass in parallelo (i server pubblici danno ~2 slot per IP). */
const OVERPASS_CONCURRENCY = 2;
const CACHE_TTL_MS = 6 * 3600_000;
const FAIL_TTL_MS = 2 * 60_000;
const CACHE_MAX = 100;

type CacheEntry = { at: number; items: SupplyCandidate[] | null };
const overpassCache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<SupplyCandidate[] | null>>();

function routeHash(route: [number, number][]): string {
  const h = createHash("sha1");
  for (const [lng, lat] of route) h.update(`${lng.toFixed(5)},${lat.toFixed(5)};`);
  return h.digest("hex");
}

/**
 * Kind raggruppati per corridoio: le stazioni (10 km) non devono allargare la query di fontane e bar,
 * altrimenti in valle il limite di righe taglia a caso proprio i punti utili.
 */
function kindsByPad(): Map<number, string[]> {
  const padOf = new Map<string, number>();
  for (const category of SUPPLY_CATEGORIES) {
    for (const kind of categoryKinds(category)) {
      const pad = corridorFor(category, kind);
      if (pad > (padOf.get(kind) ?? 0)) padOf.set(kind, pad);
    }
  }
  const out = new Map<number, string[]>();
  for (const kind of allLocalKinds()) {
    const pad = padOf.get(kind);
    if (!pad) continue;
    out.set(pad, [...(out.get(pad) ?? []), kind]);
  }
  return out;
}

function localRows(route: [number, number][]): SupplyRow[] {
  const db = getDb();
  const byId = new Map<string, SupplyRow>();
  for (const [pad, kinds] of kindsByPad()) {
    for (const [south, west, north, east] of chunkBboxes(route, pad + 50)) {
      const rows = queryOutdoorFeaturesInBbox(db, { south, west, north, east, zoom: 22, kinds, limit: 20000 });
      for (const r of rows) {
        if (byId.has(r.id)) continue;
        byId.set(r.id, { id: r.id, kind: r.kind, name: r.name || null, lat: r.lat, lng: r.lng, ele: r.ele, tags_json: r.tags_json });
      }
    }
  }
  return [...byId.values()];
}

function localCandidates(route: [number, number][]): SupplyCandidate[] {
  const rows = localRows(route);
  const out: SupplyCandidate[] = [];
  for (const category of SUPPLY_CATEGORIES) {
    const hits = pointsAlongRoute(route, rows, categoryMaxCorridorM(category));
    out.push(...hitsToCandidates(category, hits, "local"));
  }
  return dedupeCandidates(out);
}

function buildOverpassQuery(part: [number, number][]): string {
  const poly = part.map(([lng, lat]) => `${lat.toFixed(4)},${lng.toFixed(4)}`).join(",");
  const near = `(around:${OVERPASS_AROUND_M},${poly})`;
  const hut = `(around:1000,${poly})`;
  const far = `(around:${OVERPASS_STATION_M},${poly})`;
  // Solo nodi dove basta (molto più veloce di nwr sui percorsi lunghi); way solo per supermercati e rifugi.
  return (
    `[out:json][timeout:90];(` +
    `node["shop"~"^(convenience|bakery|greengrocer|deli|general|supermarket|bicycle)$"]${near};` +
    `way["shop"~"^(supermarket|convenience)$"]${near};` +
    `node["amenity"~"^(bar|fast_food|cafe|restaurant|drinking_water|fuel|water_point|bicycle_repair_station)$"]${near};` +
    `node["amenity"="fountain"]["drinking_water"]${near};` +
    `node["natural"="spring"]${near};` +
    `nwr["tourism"~"^(alpine_hut|wilderness_hut|camp_site)$"]${hut};` +
    `node["aerialway"="station"]${hut};` +
    `node["railway"~"^(station|halt)$"]${far};` +
    `);out center tags;`
  );
}

/** Query di riserva più leggera (solo cibo e acqua, solo nodi) se quella completa fallisce. */
function buildLightOverpassQuery(part: [number, number][]): string {
  const poly = part.map(([lng, lat]) => `${lat.toFixed(4)},${lng.toFixed(4)}`).join(",");
  const near = `(around:${OVERPASS_AROUND_M},${poly})`;
  return (
    `[out:json][timeout:60];(` +
    `node["shop"~"^(convenience|bakery|supermarket)$"]${near};` +
    `node["amenity"~"^(bar|cafe|restaurant|drinking_water)$"]${near};` +
    `);out center tags;`
  );
}

/** Pezzi di percorso per Overpass: ~3 punti/km (max 1200), al massimo 400 punti per query. */
function overpassParts(route: [number, number][]): [number, number][][] {
  const target = Math.max(100, Math.min(1200, Math.round(routeLengthKm(route) * 3)));
  const simple = simplifyToMaxPoints(route, Math.min(route.length, target)) as [number, number][];
  const parts: [number, number][][] = [];
  for (let i = 0; i < simple.length - 1; i += OVERPASS_POINTS_PER_QUERY - 1) {
    parts.push(simple.slice(i, i + OVERPASS_POINTS_PER_QUERY));
  }
  return parts;
}

async function fetchOverpassCandidates(route: [number, number][]): Promise<SupplyCandidate[]> {
  const deadline = Date.now() + OVERPASS_BUDGET_MS;
  const rows = new Map<string, SupplyRow>();
  const parts = overpassParts(route);
  let next = 0;
  const worker = async () => {
    while (next < parts.length) {
      const part = parts[next++];
      const left = deadline - Date.now();
      if (left <= 500) throw new Error("overpass budget");
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error("overpass timeout")), left);
      });
      try {
        let raw: unknown[];
        try {
          raw = await Promise.race([fetchOverpassRawElements(buildOverpassQuery(part)), timeout]);
        } catch (e) {
          console.warn("[supply] Overpass completo fallito, provo la query leggera:", e instanceof Error ? e.message : e);
          raw = await Promise.race([fetchOverpassRawElements(buildLightOverpassQuery(part)), timeout]);
        }
        for (const el of raw) {
          const n = toOsmNode(el);
          if (!n || n.lat == null || n.lon == null) continue;
          const tags = n.tags ?? {};
          const k = overpassKind(tags);
          if (!k) continue;
          const id = `osm:${n.type}/${n.id}`;
          const ele = tags.ele ? parseFloat(tags.ele) : NaN;
          rows.set(id, {
            id,
            kind: k.kind,
            name: tags.name ?? null,
            lat: n.lat,
            lng: n.lon,
            ele: Number.isFinite(ele) ? ele : null,
            tags_json: JSON.stringify(tags),
          });
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(OVERPASS_CONCURRENCY, parts.length) }, worker));
  const list = [...rows.values()];
  const out: SupplyCandidate[] = [];
  for (const category of SUPPLY_CATEGORIES) {
    const hits = pointsAlongRoute(route, list, categoryMaxCorridorM(category));
    for (const c of hitsToCandidates(category, hits, "overpass")) {
      out.push(c);
    }
  }
  return out;
}

function remember(key: string, items: SupplyCandidate[] | null): void {
  overpassCache.set(key, { at: Date.now(), items });
  if (overpassCache.size > CACHE_MAX) {
    for (const k of overpassCache.keys()) {
      overpassCache.delete(k);
      if (overpassCache.size <= CACHE_MAX / 2) break;
    }
  }
}

/**
 * Candidati Overpass: dalla cache se freschi, altrimenti avvia (o riusa) il recupero e aspetta al massimo
 * `waitMs`. `undefined` = ancora in corso: il recupero continua e la prossima richiesta lo trova in cache.
 */
async function overpassCandidates(route: [number, number][], waitMs: number): Promise<SupplyCandidate[] | null | undefined> {
  const key = routeHash(route);
  const hit = overpassCache.get(key);
  if (hit && Date.now() - hit.at < (hit.items ? CACHE_TTL_MS : FAIL_TTL_MS)) return hit.items;
  let p = inflight.get(key);
  if (!p) {
    p = fetchOverpassCandidates(route)
      .then((items) => {
        remember(key, items);
        return items;
      })
      .catch((e) => {
        console.warn("[supply] Overpass non disponibile:", e instanceof Error ? e.message : e);
        remember(key, null);
        return null;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), waitMs);
  });
  try {
    return await Promise.race([p, wait]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function buildSupplyCandidates(
  coords: [number, number][],
  opts: { enrich: boolean },
): Promise<SupplyCandidatesResponse> {
  const route = simplifyToMaxPoints(coords, ROUTE_MAX_POINTS) as [number, number][];
  const local = localCandidates(route);
  let candidates = local;
  let source: SupplyCandidatesResponse["source"] = "local";
  let pending = false;
  if (opts.enrich) {
    const extra = await overpassCandidates(route, OVERPASS_WAIT_MS);
    if (extra) {
      candidates = mergeOverpass(local, extra);
      source = "local+overpass";
    } else if (extra === undefined) {
      pending = true;
    }
  }
  return {
    routeKm: Math.round(routeLengthKm(coords) * 10) / 10,
    generatedAt: new Date().toISOString(),
    source,
    ...(pending ? { pending: true } : {}),
    candidates: sortCandidates(candidates),
  };
}
