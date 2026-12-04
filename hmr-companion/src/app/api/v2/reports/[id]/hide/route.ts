import { NextResponse } from "next/server";
import { isAdminUser, requireV2Beta } from "@/lib/auth";
import { getFieldReport } from "@/lib/db";
import { hideFieldReport } from "@/lib/db-reports";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Moderazione: solo admin. La segnalazione sparisce dalla mappa. */
export async function POST(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  if (!isAdminUser(auth.email)) {
    return NextResponse.json({ error: "Solo gli admin possono nascondere una segnalazione" }, { status: 403 });
  }
  const { id } = await ctx.params;
  if (!getFieldReport(id)) return NextResponse.json({ error: "Segnalazione non trovata" }, { status: 404 });
  hideFieldReport(id);
  return NextResponse.json({ ok: true });
}
