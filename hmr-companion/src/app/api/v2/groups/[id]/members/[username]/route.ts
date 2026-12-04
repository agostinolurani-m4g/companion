import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb, getGroup } from "@/lib/db";
import { removeMember, setMemberRole, transferOwnership } from "@/lib/groups-server";
import { serializeGroupSummary } from "@/lib/social-serialize";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string; username: string }> };

/** DELETE → rimuove un membro (owner/admin) o esce dal gruppo (se è se stessi). */
export async function DELETE(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });

  const { id, username } = await ctx.params;
  const group = getGroup(id);
  if (!group) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });

  const r = removeMember(getDb(), id, auth.email, username);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ group: serializeGroupSummary(getGroup(id)!, auth.email) });
}

/** PATCH { action: promote | demote | transfer } → ruoli (solo proprietario). */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });

  const { id, username } = await ctx.params;
  if (!getGroup(id)) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });

  const b = (await req.json().catch(() => ({}))) as { action?: unknown };
  const db = getDb();
  let r;
  if (b.action === "promote") r = setMemberRole(db, id, auth.email, username, "admin");
  else if (b.action === "demote") r = setMemberRole(db, id, auth.email, username, "member");
  else if (b.action === "transfer") r = transferOwnership(db, id, auth.email, username);
  else return NextResponse.json({ error: "Azione non valida" }, { status: 400 });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ group: serializeGroupSummary(getGroup(id)!, auth.email) });
}
