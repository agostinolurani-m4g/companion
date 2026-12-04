import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb, getGroup, isGroupAdmin } from "@/lib/db";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** GET → inviti in sospeso del gruppo (solo admin del gruppo). */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  if (!getGroup(id)) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });
  if (!isGroupAdmin(id, auth.email)) return NextResponse.json({ error: "Permesso negato" }, { status: 403 });
  const invites = getDb()
    .prepare(`SELECT username, invited_by, created_at FROM group_invites WHERE group_id = ? AND status = 'pending' ORDER BY created_at DESC`)
    .all(id);
  return NextResponse.json({ invites });
}

/** DELETE ?username= → annulla un invito in sospeso. */
export async function DELETE(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  if (!isGroupAdmin(id, auth.email)) return NextResponse.json({ error: "Permesso negato" }, { status: 403 });
  const u = new URL(req.url).searchParams.get("username")?.trim().toLowerCase() ?? "";
  if (!u) return NextResponse.json({ error: "username richiesto" }, { status: 400 });
  getDb().prepare(`DELETE FROM group_invites WHERE group_id = ? AND username = ? AND status = 'pending'`).run(id, u);
  return NextResponse.json({ ok: true });
}
