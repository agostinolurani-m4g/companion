import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { bulletinHistory } from "@/lib/avalanche-archive";
import { alpineDate, findEawsRegion } from "@/lib/avalanche-bulletin";
import { getDb } from "@/lib/db";
import { forecastForStation } from "@/lib/snow-forecast";
import { dailyForStation, romeDay, seasonStartDay } from "@/lib/snow-stations/daily";
import { migrateSnowStations } from "@/lib/snow-stations/store";
import { SNOW_PROVIDERS, type SnowProviderId } from "@/lib/snow-stations/types";

export const runtime = "nodejs";

/** GET /api/v2/observations/station?id=<provider:code> — storico di stagione, pericolo valanghe archiviato e previsione sperimentale. */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[a-z-]+:[A-Za-z0-9_-]{1,40}$/.test(id)) return NextResponse.json({ error: "id non valido" }, { status: 400 });
  try {
    const db = getDb();
    migrateSnowStations(db);
    const st = db.prepare(`SELECT id, provider, code, name, lat, lng, elevation_m, license, attribution, source_url FROM snow_stations WHERE id = ?`).get(id) as
      | { id: string; provider: SnowProviderId; code: string; name: string; lat: number; lng: number; elevation_m: number | null; license: string; attribution: string; source_url: string }
      | undefined;
    if (!st) return NextResponse.json({ error: "Stazione non trovata" }, { status: 404 });
    const now = Date.now();
    const today = romeDay(now);
    const daily = dailyForStation(db, id, seasonStartDay(now), today);
    const region = findEawsRegion(st.lat, st.lng, now);
    const from = new Date(now - 14 * 86_400_000);
    const bulletins = region ? bulletinHistory(db, region.id, alpineDate(from.getTime()), alpineDate(now + 86_400_000)) : [];
    const forecast = await forecastForStation(db, id, now);
    return NextResponse.json(
      { station: { ...st, provider_label: SNOW_PROVIDERS[st.provider]?.label ?? st.provider }, daily, region: region ? { id: region.id } : null, bulletins, forecast },
      { headers: { "Cache-Control": "private, max-age=300" } },
    );
  } catch (err) {
    console.error("[observations/station]", err);
    return NextResponse.json({ error: "Storico non disponibile" }, { status: 500 });
  }
}
