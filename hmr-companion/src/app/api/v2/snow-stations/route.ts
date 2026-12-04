import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { nearestStations } from "@/lib/snow-stations/live";

export const runtime = "nodejs";

/** GET /api/v2/snow-stations?lat=&lng=[&radius=km] — stazioni con neve misurata (HS, HN24/72, T) vicino a un punto. */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const lat = Number(sp.get("lat"));
  const lng = Number(sp.get("lng"));
  if (!sp.get("lat") || !sp.get("lng") || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return NextResponse.json({ error: "Coordinate non valide" }, { status: 400 });
  }
  const rawRadius = sp.get("radius");
  const radius = rawRadius == null ? 25 : Number(rawRadius);
  if (!Number.isFinite(radius) || radius <= 0 || radius > 100) {
    return NextResponse.json({ error: "Raggio non valido (1-100 km)" }, { status: 400 });
  }
  try {
    return NextResponse.json(await nearestStations(lat, lng, { radiusKm: radius }));
  } catch (e) {
    console.error("[snow-stations]", e);
    return NextResponse.json({ error: "Stazioni neve non disponibili" }, { status: 502 });
  }
}
