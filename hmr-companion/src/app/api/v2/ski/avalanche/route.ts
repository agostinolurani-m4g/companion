import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { avalancheForPoint, buildAvalancheMap } from "@/lib/avalanche-bulletin";

export const runtime = "nodejs";

function numParam(url: URL, name: string): number | null {
  const raw = url.searchParams.get(name);
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * GET senza parametri: FeatureCollection delle micro-regioni EAWS con grado di pericolo.
 * GET `?lat=&lng=[&orientations=N,NW][&min_ele=&max_ele=]`: dettaglio del bollettino nel punto
 * (problemi valanghivi, quote, esposizioni, tendenza, testo) e confronto con le esposizioni.
 */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const url = new URL(req.url);
  const lat = numParam(url, "lat");
  const lng = numParam(url, "lng");
  const hasLat = url.searchParams.has("lat");
  const hasLng = url.searchParams.has("lng");
  if (hasLat !== hasLng || (hasLat && (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180))) {
    return NextResponse.json({ error: "Coordinate non valide (lat, lng)" }, { status: 400 });
  }
  const minEle = numParam(url, "min_ele");
  const maxEle = numParam(url, "max_ele");
  for (const e of [minEle, maxEle]) {
    if (e != null && (e < -500 || e > 9000)) {
      return NextResponse.json({ error: "Quota non valida (-500..9000 m)" }, { status: 400 });
    }
  }

  try {
    if (lat != null && lng != null) {
      const orientations = (url.searchParams.get("orientations") ?? "")
        .slice(0, 80)
        .split(",")
        .map((s) => s.trim().slice(0, 4))
        .filter(Boolean)
        .slice(0, 16);
      const point = await avalancheForPoint(lat, lng, { orientations, minEle, maxEle });
      return NextResponse.json({ point }, { headers: { "Cache-Control": "private, max-age=300" } });
    }
    const payload = await buildAvalancheMap();
    return NextResponse.json(payload, {
      // La scadenza reale è gestita dalla cache server legata a validUntil (max 3 h).
      headers: { "Cache-Control": "private, max-age=300" },
    });
  } catch (e) {
    console.error("[ski/avalanche]", e);
    return NextResponse.json({ error: "Bollettino valanghe non disponibile" }, { status: 502 });
  }
}
