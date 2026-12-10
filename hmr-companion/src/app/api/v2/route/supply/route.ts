import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { allowAction } from "@/lib/safety/sos";
import { buildSupplyCandidates } from "@/lib/supply-candidates-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_POINTS = 20000;
const NO_STORE = { "Cache-Control": "private, no-store" };

type Body = { coordinates?: unknown; enrich?: unknown };

function parseCoords(raw: unknown): [number, number][] | string {
  if (!Array.isArray(raw) || raw.length < 2) return "Servono almeno 2 coordinate";
  if (raw.length > MAX_POINTS) return `Troppi punti (massimo ${MAX_POINTS})`;
  const out: [number, number][] = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) return "Coordinate non valide: attese coppie [lng, lat]";
    const lng = Number(p[0]);
    const lat = Number(p[1]);
    if (typeof p[0] !== "number" || typeof p[1] !== "number" || !Number.isFinite(lng) || !Number.isFinite(lat)) {
      return "Coordinate non valide: valori non numerici";
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return "Coordinate fuori intervallo";
    out.push([lng, lat]);
  }
  return out;
}

/** POST `{ coordinates: [lng,lat][], enrich?: boolean }` — rifornimenti e vie d'uscita vicino al percorso. */
export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403, headers: NO_STORE });

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Corpo della richiesta non valido" }, { status: 400, headers: NO_STORE });
  }
  const coords = parseCoords(body?.coordinates);
  if (typeof coords === "string") return NextResponse.json({ error: coords }, { status: 400, headers: NO_STORE });

  if (!allowAction(`route-supply:${auth.email}`, 20, 60_000)) {
    return NextResponse.json(
      { error: "Troppe richieste, riprova tra poco" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": "30" } },
    );
  }

  try {
    const data = await buildSupplyCandidates(coords, { enrich: body.enrich === true });
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Errore";
    return NextResponse.json({ error: msg }, { status: 500, headers: NO_STORE });
  }
}
