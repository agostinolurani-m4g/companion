import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { allowAction, joinViaToken, resolveInviteToken } from "@/lib/groups-server";
import { GROUP_TYPE_LABELS } from "@/lib/social-labels";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ token: string }> };

/** GET → anteprima del gruppo (nome, tipo, numero membri) per un link d'invito valido. */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { token } = await ctx.params;
  if (!allowAction(`join-preview:${auth.email}`, 60, 60_000)) return NextResponse.json({ error: "Troppi tentativi, riprova tra poco" }, { status: 429 });
  const p = resolveInviteToken(getDb(), token, Date.now(), auth.email);
  if (!p) return NextResponse.json({ error: "Link non valido o scaduto" }, { status: 404 });
  const label = GROUP_TYPE_LABELS[p.type as keyof typeof GROUP_TYPE_LABELS] ?? p.type;
  return NextResponse.json({ preview: { ...p, type_label: label } });
}

/** POST → entra nel gruppo tramite il link. */
export async function POST(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { token } = await ctx.params;
  if (!allowAction(`join:${auth.email}`, 10, 60_000)) return NextResponse.json({ error: "Troppi tentativi, riprova tra poco" }, { status: 429 });
  const r = joinViaToken(getDb(), token, auth.email);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, group_id: r.group_id });
}
