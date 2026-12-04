import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { allowAction, requestJoin } from "@/lib/groups-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** POST { message? } → entra (ingresso libero) o chiede di entrare (su richiesta) in un gruppo pubblico. */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!allowAction(`join-req:${auth.email}`, 10, 3_600_000)) return NextResponse.json({ error: "Troppe richieste, riprova più tardi" }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as { message?: unknown };
  const r = requestJoin(getDb(), id, auth.email, typeof body.message === "string" ? body.message : "");
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, joined: r.joined, requested: r.requested });
}
