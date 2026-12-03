import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { routeOutings } from "@/lib/c2c-outings/live";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/v2/c2c/routes/[id]/outings — ultime uscite camptocamp di un itinerario (id camptocamp). */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  const routeId = Number(id);
  if (!Number.isInteger(routeId) || routeId <= 0) {
    return NextResponse.json({ error: "Id itinerario non valido" }, { status: 400 });
  }
  return NextResponse.json(await routeOutings(routeId));
}
