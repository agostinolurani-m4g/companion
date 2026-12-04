import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { incidentsInBbox, incidentsNear } from "@/lib/avalanche-incidents/query";
import { summarizeIncidents, type AvalancheIncidentsPayload } from "@/lib/avalanche-incidents/types";

export const runtime = "nodejs";

const MAX_RADIUS_KM = 50;
const MAX_ITEMS = 200;

/**
 * GET /api/v2/avalanche-incidents?lat=&lng=&radius=<km> oppure ?bbox=w,s,e,n
 * Incidenti da valanga storici (dati a scopo di consapevolezza, non predittivi).
 */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const sp = new URL(req.url).searchParams;

  const bboxRaw = sp.get("bbox");
  let query: (() => ReturnType<typeof incidentsNear>) | null = null;
  if (bboxRaw) {
    const p = bboxRaw.split(",").map(Number);
    const [w, s, e, n] = p;
    if (
      p.length !== 4 || p.some((x) => !Number.isFinite(x)) ||
      Math.abs(w) > 180 || Math.abs(e) > 180 || Math.abs(s) > 90 || Math.abs(n) > 90 ||
      w >= e || s >= n || e - w > 3 || n - s > 3
    ) {
      return NextResponse.json({ error: "bbox non valido (w,s,e,n, max 3 gradi)" }, { status: 400 });
    }
    query = () => incidentsInBbox(getDb(), w, s, e, n, { limit: 5000 });
  } else {
    const lat = Number(sp.get("lat"));
    const lng = Number(sp.get("lng"));
    const radius = Math.min(MAX_RADIUS_KM, Number(sp.get("radius") ?? 10));
    if (sp.get("lat") == null || sp.get("lng") == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !(radius > 0)) {
      return NextResponse.json({ error: "Parametri non validi (lat, lng, radius) oppure bbox" }, { status: 400 });
    }
    query = () => incidentsNear(getDb(), lat, lng, radius, { limit: 5000 });
  }

  try {
    const all = query();
    const payload: AvalancheIncidentsPayload = {
      incidents: all.slice(0, MAX_ITEMS),
      total: all.length,
      summary: summarizeIncidents(all),
    };
    return NextResponse.json(payload);
  } catch (e) {
    console.error("[avalanche-incidents]", e);
    return NextResponse.json({ error: "Incidenti non disponibili" }, { status: 500 });
  }
}
