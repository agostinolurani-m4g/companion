import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { geoCacheGet, geoCacheSet } from "@/lib/db";
import { reverseNominatim, type ReversePlace } from "@/lib/geocoding";

export const runtime = "nodejs";

/** GET ?lat&lng → nome di ciò che c'è nel punto toccato (o del paese più vicino). */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const sp = new URL(req.url).searchParams;
  const lat = sp.has("lat") ? Number(sp.get("lat")) : NaN;
  const lng = sp.has("lng") ? Number(sp.get("lng")) : NaN;
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) {
    return NextResponse.json({ error: "Serve lat e lng numerici" }, { status: 400 });
  }

  const key = `v2rev:${lat.toFixed(4)}:${lng.toFixed(4)}`;
  const cached = geoCacheGet(key) as { place: ReversePlace | null } | null;
  if (cached && "place" in cached) return NextResponse.json(cached);
  try {
    const place = await reverseNominatim(lat, lng);
    geoCacheSet(key, { place });
    return NextResponse.json({ place });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Luogo non trovato" }, { status: 502 });
  }
}
