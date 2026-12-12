import { NextResponse } from "next/server";
import { buildHelpNearby } from "@/lib/help-nearby-server";
import { allowAction } from "@/lib/safety/sos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET `?lat=&lng=` — cosa c'è di utile vicino al punto (emergenza, riparo, acqua, cibo, bici, uscite).
 * Pubblica come /v2/sos (serve anche senza login, in emergenza): nessun dato personale, solo POI;
 * limite semplice per IP contro gli abusi.
 */
function num(url: URL, name: string): number | null {
  const raw = url.searchParams.get(name);
  if (raw == null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const lat = num(url, "lat");
  const lng = num(url, "lng");
  if (lat == null || lng == null || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return NextResponse.json({ error: "lat e lng validi richiesti" }, { status: 400 });
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "anon";
  if (!allowAction(`help-nearby:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Troppe richieste, riprova tra poco" }, { status: 429, headers: { "Retry-After": "30" } });
  }
  try {
    const data = await buildHelpNearby(lat, lng);
    return NextResponse.json(data, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Errore";
    return NextResponse.json({ error: msg }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
