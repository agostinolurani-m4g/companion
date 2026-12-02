import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { outingTrack } from "@/lib/c2c-outings/store";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/v2/c2c/outings/[id]/track — traccia GPS registrata di un'uscita camptocamp (GeoJSON WGS84). */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  const geometry = outingTrack(getDb(), Number(id));
  if (!geometry) return NextResponse.json({ error: "Traccia non disponibile" }, { status: 404 });
  return NextResponse.json({ type: "Feature", properties: { outing_id: Number(id) }, geometry });
}
