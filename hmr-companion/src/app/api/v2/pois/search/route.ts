import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { CATEGORY_ORDER } from "@/lib/categories";
import type { PoiCategory } from "@/lib/db";
import { geoCacheGet, geoCacheSet } from "@/lib/db";
import {
  bboxKeysForPoiCategories,
  clampPoiHarvestBbox,
  clampPoiHarvestRadiusM,
  OverpassError,
  type ViewBbox,
} from "@/lib/overpass";
import { getPoiTypesAround, getPoiTypesInBbox } from "@/lib/poi-source";
import { poisFromNodes } from "@/lib/v2-search-poi";

export const runtime = "nodejs";

const VALID_CATEGORY = new Set<string>(CATEGORY_ORDER);

/**
 * Tetto di attesa per Overpass: con 3 mirror da 55 s si superavano i 2 minuti e il browser/proxy
 * chiudeva la connessione con risposta vuota ("Unexpected end of JSON input"). Meglio un 503 chiaro.
 */
const POI_BUDGET_MS = 40_000;

function withPoiBudget<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new OverpassError("il servizio mappe (Overpass) è lento: riprova tra poco", 503, true)),
      POI_BUDGET_MS,
    );
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

type Body = {
  lat?: number;
  lng?: number;
  radiusM?: number;
  bbox?: ViewBbox;
  refresh?: boolean;
  categories?: string[];
};

export type V2SearchPoi = {
  id: string;
  name: string | null;
  category: PoiCategory;
  sub_kind: string;
  lat: number;
  lng: number;
  image?: string | null;
  description?: string | null;
  phone?: string | null;
  website?: string | null;
  opening_hours?: string | null;
  wikidata?: string | null;
  wikipedia?: string | null;
  /** Solo per la ricerca lungo la traccia: km dalla partenza e distanza dal percorso. */
  along_km?: number;
  dist_m?: number;
};

export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as Body;
  const refresh = body.refresh === true;

  let filterCategories: PoiCategory[] | null = null;
  if (Array.isArray(body.categories) && body.categories.length > 0) {
    const parsed = body.categories.filter(
      (c): c is PoiCategory => typeof c === "string" && VALID_CATEGORY.has(c)
    );
    if (parsed.length > 0) filterCategories = parsed;
  }

  const bboxKeys = filterCategories ? bboxKeysForPoiCategories(filterCategories) : null;
  const catKey = bboxKeys && bboxKeys.length > 0 ? [...bboxKeys].sort().join("-") : "all";

  const rawBbox = body.bbox;
  const useBbox =
    rawBbox &&
    typeof rawBbox.south === "number" &&
    typeof rawBbox.west === "number" &&
    typeof rawBbox.north === "number" &&
    typeof rawBbox.east === "number";

  if (useBbox) {
    const clamped = clampPoiHarvestBbox(rawBbox);
    if (!clamped.ok) {
      return NextResponse.json({ error: clamped.error }, { status: 400 });
    }
    const [s, w, n, e] = clamped.bbox;
    const cacheKey = `v2poi2:bbox:${Math.round(s * 1e4)}_${Math.round(w * 1e4)}_${Math.round(n * 1e4)}_${Math.round(e * 1e4)}_${catKey}`;

    let nodes;
    let fromCache = false;
    let source: "local" | "overpass" = "overpass";
    if (!refresh) {
      const cached = geoCacheGet(cacheKey);
      if (cached != null) {
        if (Array.isArray(cached)) {
          nodes = cached;
          fromCache = true;
        } else if (
          typeof cached === "object" &&
          cached !== null &&
          Array.isArray((cached as { nodes?: unknown }).nodes)
        ) {
          const hit = cached as { nodes: typeof nodes; source?: "local" | "overpass" };
          nodes = hit.nodes;
          source = hit.source ?? "overpass";
          fromCache = true;
        }
      }
    }

    if (!nodes) {
      try {
        const result = await withPoiBudget(getPoiTypesInBbox(clamped.bbox, bboxKeys));
        nodes = result.nodes;
        source = result.source;
        geoCacheSet(cacheKey, { nodes, source });
      } catch (e) {
        const msg = e instanceof OverpassError ? e.message : (e as Error).message;
        const status = e instanceof OverpassError && e.transient ? 503 : 502;
        return NextResponse.json({ error: `Overpass: ${msg}` }, { status });
      }
    }

    const pois = poisFromNodes(nodes, filterCategories);
    return NextResponse.json({ ok: true, pois, fromCache, source, count: pois.length, mode: "bbox" });
  }

  const lat = body.lat;
  const lng = body.lng;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json({ error: "Serve lat e lng numerici, oppure bbox" }, { status: 400 });
  }

  const radiusM =
    typeof body.radiusM === "number" && Number.isFinite(body.radiusM) ? body.radiusM : 2500;
  const rEff = clampPoiHarvestRadiusM(radiusM);
  const cacheKey = `v2poi2:${Math.round(lat * 1e4)}_${Math.round(lng * 1e4)}_${rEff}_${catKey}`;

  let nodes;
  let fromCache = false;
  let source: "local" | "overpass" = "overpass";
  if (!refresh) {
    const cached = geoCacheGet(cacheKey);
    if (cached != null) {
      if (Array.isArray(cached)) {
        nodes = cached;
        fromCache = true;
      } else if (
        typeof cached === "object" &&
        cached !== null &&
        Array.isArray((cached as { nodes?: unknown }).nodes)
      ) {
        const hit = cached as { nodes: typeof nodes; source?: "local" | "overpass" };
        nodes = hit.nodes;
        source = hit.source ?? "overpass";
        fromCache = true;
      }
    }
  }

  if (!nodes) {
    try {
      const result = await withPoiBudget(getPoiTypesAround(lat, lng, radiusM, bboxKeys));
      nodes = result.nodes;
      source = result.source;
      geoCacheSet(cacheKey, { nodes, source });
    } catch (e) {
      const msg = e instanceof OverpassError ? e.message : (e as Error).message;
      const status = e instanceof OverpassError && e.transient ? 503 : 502;
      return NextResponse.json({ error: `Overpass: ${msg}` }, { status });
    }
  }

  const pois = poisFromNodes(nodes, filterCategories);
  return NextResponse.json({ ok: true, pois, fromCache, source, count: pois.length, mode: "radius" });
}
