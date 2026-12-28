import { NextResponse } from "next/server";
import type { V2SearchPoi } from "@/app/api/v2/pois/search/route";
import { parseAlongBody } from "@/lib/along-route-body";
import { requireV2Beta } from "@/lib/auth";
import { CATEGORY_ORDER } from "@/lib/categories";
import type { PoiCategory } from "@/lib/db";
import { geoCacheGet, geoCacheSet } from "@/lib/db";
import { bboxKeysForPoiCategories, type Bbox, type OsmNode } from "@/lib/overpass";
import { ALONG_DEFAULT_RADIUS_M, ALONG_MAX_RADIUS_M, alongCells, poisWithinRoute } from "@/lib/poi-along";
import { getPoiTypesInBbox } from "@/lib/poi-source";
import { poisFromNodes } from "@/lib/v2-search-poi";

export const runtime = "nodejs";

const VALID_CATEGORY = new Set<string>(CATEGORY_ORDER);
/** Oltre, si risponde con quello che c'è: le celle già scaricate restano in cache per il prossimo tentativo. */
const BUDGET_MS = 40_000;
/** Overpass è un servizio condiviso: poche richieste alla volta. */
const CONCURRENCY = 2;

/**
 * POST { coordinates, maxDistM?, categories? } → POI entro il raggio da tutta la traccia, in ordine di km.
 * Italia dal DB locale; altrove Overpass, una cella alla volta con cache.
 */
export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const raw = (await req.json().catch(() => null)) as { categories?: unknown } | null;
  const parsed = parseAlongBody(raw, { maxDistM: ALONG_DEFAULT_RADIUS_M, maxCap: ALONG_MAX_RADIUS_M });
  if (!parsed) return NextResponse.json({ error: "Percorso non valido" }, { status: 400 });

  const categories = Array.isArray(raw?.categories)
    ? raw.categories.filter((c): c is PoiCategory => typeof c === "string" && VALID_CATEGORY.has(c))
    : [];
  const filter = categories.length > 0 ? categories : null;
  const bboxKeys = filter ? bboxKeysForPoiCategories(filter) : null;
  const catKey = bboxKeys && bboxKeys.length > 0 ? [...bboxKeys].sort().join("-") : "all";

  const cells = alongCells(parsed.route, parsed.maxDistM);
  const byId = new Map<string, V2SearchPoi>();
  let done = 0;
  let closed = false;

  const loadCell = async (cell: Bbox): Promise<OsmNode[]> => {
    const key = `v2poialong:${cell.join("_")}_${catKey}`;
    const cached = geoCacheGet(key);
    if (Array.isArray(cached)) return cached as OsmNode[];
    const { nodes, source } = await getPoiTypesInBbox(cell, bboxKeys);
    if (source === "overpass") geoCacheSet(key, nodes);
    return nodes;
  };

  let next = 0;
  const worker = async () => {
    while (!closed && next < cells.length) {
      const cell = cells[next++];
      try {
        const nodes = await loadCell(cell);
        if (closed) return;
        for (const p of poisFromNodes(nodes, filter)) byId.set(p.id, p);
        done++;
      } catch (e) {
        console.warn("pois along", cell, e instanceof Error ? e.message : e);
      }
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(Array.from({ length: CONCURRENCY }, worker)),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, BUDGET_MS);
    }),
  ]);
  closed = true;
  clearTimeout(timer);

  if (done === 0) {
    return NextResponse.json({ error: "Il servizio mappe è lento: riprova tra poco." }, { status: 503 });
  }
  const { items, truncated } = poisWithinRoute(parsed.route, [...byId.values()], parsed.maxDistM);
  return NextResponse.json({ ok: true, pois: items, truncated, partial: done < cells.length });
}
