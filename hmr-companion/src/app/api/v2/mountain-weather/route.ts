import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { mountainWeatherFor } from "@/lib/mountain-weather/live";

export const runtime = "nodejs";

/** GET /api/v2/mountain-weather?lat=&lng= — bollettino meteo montagna ufficiale + allerte MeteoAlarm (fuori Italia). */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const lat = Number(sp.get("lat"));
  const lng = Number(sp.get("lng"));
  if (!sp.get("lat") || !sp.get("lng") || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return NextResponse.json({ error: "Coordinate non valide" }, { status: 400 });
  }
  return NextResponse.json(await mountainWeatherFor(lat, lng));
}
