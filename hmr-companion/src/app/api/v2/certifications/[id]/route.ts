import { NextResponse } from "next/server";
import { isAdminUser, requireV2Beta } from "@/lib/auth";
import { reviewCertification } from "@/lib/certifications-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH { action: approve | reject | revoke, note? } - solo admin. */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  if (!isAdminUser(auth.email)) return NextResponse.json({ error: "Solo admin" }, { status: 403 });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; note?: unknown };
  if (body.action !== "approve" && body.action !== "reject" && body.action !== "revoke") {
    return NextResponse.json({ error: "Azione non valida" }, { status: 400 });
  }
  const r = reviewCertification(id, body.action, auth.email, body.note);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, status: r.row.status });
}
