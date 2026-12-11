import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { SNOW_PROVIDERS } from "@/lib/snow-stations/types";
import { migrateSnowStations } from "@/lib/snow-stations/store";
import { observationsGeoJson, type ObsPeriod } from "@/lib/snow-stations/map-query";

export const runtime = "nodejs";

/**
 * GET /api/v2/observations?bbox=w,s,e,n[&period=7d|30d|season]
 * GeoJSON leggero per il livello mappa "Osservazioni neve e valanghe": stazioni nivometriche ufficiali
 * (ultimo HS, neve fresca 24 h, istante) e incidenti da valanga (data, quota, esposizione, fonte) nel periodo.
 */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const p = (sp.get("bbox") ?? "").split(",").map(Number);
  const [w, s, e, n] = p;
  if (p.length !== 4 || p.some((x) => !Number.isFinite(x)) || w >= e || s >= n || Math.abs(w) > 180 || Math.abs(e) > 180 || Math.abs(s) > 90 || Math.abs(n) > 90 || e - w > 12 || n - s > 8) {
    return NextResponse.json({ error: "bbox non valido (w,s,e,n, max 12x8 gradi)" }, { status: 400 });
  }
  const period = (sp.get("period") ?? "30d") as ObsPeriod;
  if (!["7d", "30d", "season"].includes(period)) return NextResponse.json({ error: "period non valido" }, { status: 400 });
  try {
    const db = getDb();
    migrateSnowStations(db);
    const fc = observationsGeoJson(db, [w, s, e, n], period);
    const providers = [...new Set(fc.features.filter((f) => f.properties?.kind === "station").map((f) => f.properties?.provider as keyof typeof SNOW_PROVIDERS))].map((id) => SNOW_PROVIDERS[id]);
    return NextResponse.json({ ...fc, meta: { period, providers } }, { headers: { "Cache-Control": "private, max-age=120" } });
  } catch (err) {
    console.error("[observations]", err);
    return NextResponse.json({ error: "Osservazioni non disponibili" }, { status: 500 });
  }
}
