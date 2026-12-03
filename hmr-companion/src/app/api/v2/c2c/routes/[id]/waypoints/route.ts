import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { waypointsForRoute } from "@/lib/outdoor/c2c-waypoints-store";
import { C2C_WAYPOINT_ATTRIBUTION } from "@/lib/outdoor/sources/camptocamp-waypoints";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/v2/c2c/routes/[id]/waypoints — waypoint camptocamp collegati a un itinerario (id camptocamp):
 * `access` = punti di partenza/parcheggi, `huts` = rifugi, gîtes e bivacchi, `others` = vette, passi, altro.
 */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  const routeId = Number(id);
  if (!Number.isInteger(routeId) || routeId <= 0) {
    return NextResponse.json({ error: "Id itinerario non valido" }, { status: 400 });
  }
  const db = getDb();
  const all = waypointsForRoute(routeId, db);
  const huts = new Set(["hut", "gite", "shelter"]);
  return NextResponse.json({
    routeId,
    access: all.filter((w) => w.type === "access"),
    huts: all.filter((w) => huts.has(w.type)),
    others: all.filter((w) => w.type !== "access" && !huts.has(w.type)),
    attribution: C2C_WAYPOINT_ATTRIBUTION,
  });
}
