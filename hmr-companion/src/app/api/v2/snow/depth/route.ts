import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { snowCellsForBbox, snowCellsToGeoJson } from "@/lib/snow-depth";
import { snowDepthForCells } from "@/lib/snow-depth-server";

export const runtime = "nodejs";

/** Lato massimo del bbox (gradi): oltre, la griglia verrebbe allargata fino a risultare inutile. */
const MAX_BBOX_DEG = 6;

/** GET ?bbox=south,west,north,east&zoom= → celle con altezza neve modellata (cm). */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const url = new URL(req.url);
  const parts = (url.searchParams.get("bbox") ?? "").split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return NextResponse.json({ error: "bbox non valido (south,west,north,east)" }, { status: 400 });
  }
  const [south, west, north, east] = parts;
  if (
    Math.abs(south) > 90 || Math.abs(north) > 90 || Math.abs(west) > 180 || Math.abs(east) > 180 ||
    south >= north || west >= east || north - south > MAX_BBOX_DEG || east - west > MAX_BBOX_DEG
  ) {
    return NextResponse.json({ error: `bbox fuori range o troppo grande (max ${MAX_BBOX_DEG} gradi)` }, { status: 400 });
  }
  const zoomRaw = Number(url.searchParams.get("zoom") ?? 10);
  const zoom = Number.isFinite(zoomRaw) ? Math.min(22, Math.max(0, zoomRaw)) : 10;
  try {
    const cells = snowCellsForBbox({ south, west, north, east }, zoom, 400);
    const withDepth = await snowDepthForCells(getDb(), cells, Date.now());
    return NextResponse.json(
      { geojson: snowCellsToGeoJson(withDepth), step: cells[0]?.size ?? null, source: "Open-Meteo" },
      { headers: { "Cache-Control": "private, max-age=600" } },
    );
  } catch (e) {
    console.error("[snow/depth]", e);
    return NextResponse.json({ error: "Altezza neve non disponibile" }, { status: 502 });
  }
}
