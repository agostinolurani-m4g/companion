import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb, getGroup } from "@/lib/db";
import { canGroup } from "@/lib/groups-pure";
import { allowAction, createInviteLink, listInviteLinks, revokeInviteLink, roleOf } from "@/lib/groups-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

async function guard(ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return { res: NextResponse.json({ error: "Non autorizzato" }, { status: 401 }) };
  const { id } = await ctx.params;
  if (!getGroup(id)) return { res: NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 }) };
  if (!canGroup(roleOf(getDb(), id, auth.email), "manage_links")) return { res: NextResponse.json({ error: "Permesso negato" }, { status: 403 }) };
  return { auth, id };
}

/** GET → link d'invito attivi (senza token: in chiaro si vede solo alla creazione). */
export async function GET(_req: Request, ctx: Ctx) {
  const g = await guard(ctx);
  if (!g.auth) return g.res;
  return NextResponse.json({ links: listInviteLinks(getDb(), g.id) });
}

/** POST { days? } → nuovo link (default 7 giorni). Restituisce il token una sola volta. */
export async function POST(req: Request, ctx: Ctx) {
  const g = await guard(ctx);
  if (!g.auth) return g.res;
  if (!allowAction(`links:${g.auth.email}`, 10, 3_600_000)) return NextResponse.json({ error: "Troppi link creati, riprova più tardi" }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as { days?: unknown };
  const days = typeof body.days === "number" ? body.days : undefined;
  const r = createInviteLink(getDb(), g.id, g.auth.email, Date.now(), days);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ token: r.token, id: r.id, expires_at: r.expires_at, path: `/v2/groups/join/${r.token}` }, { status: 201 });
}

/** DELETE ?id= → revoca un link. */
export async function DELETE(req: Request, ctx: Ctx) {
  const g = await guard(ctx);
  if (!g.auth) return g.res;
  const linkId = new URL(req.url).searchParams.get("id") ?? "";
  if (!linkId) return NextResponse.json({ error: "id richiesto" }, { status: 400 });
  const r = revokeInviteLink(getDb(), g.id, g.auth.email, linkId);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
