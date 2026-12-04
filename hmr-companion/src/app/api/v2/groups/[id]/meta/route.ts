import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { allowAction, getMeetingPoints, roleOf, setMeetingPoint } from "@/lib/groups-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** GET → punto di ritrovo per gita ({ [outing_id]: "…" }). */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!roleOf(getDb(), id, auth.email)) return NextResponse.json({ error: "Non sei membro" }, { status: 403 });
  return NextResponse.json({ meeting: getMeetingPoints(getDb(), id) });
}

/** POST { outing_id, meeting_point } → imposta il ritrovo (autore della gita o admin). */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!roleOf(getDb(), id, auth.email)) return NextResponse.json({ error: "Non sei membro" }, { status: 403 });
  if (!allowAction(`meta:${auth.email}`, 30, 60_000)) return NextResponse.json({ error: "Troppe modifiche, riprova tra poco" }, { status: 429 });
  const b = (await req.json().catch(() => ({}))) as { outing_id?: unknown; meeting_point?: unknown };
  if (typeof b.outing_id !== "string" || typeof b.meeting_point !== "string") return NextResponse.json({ error: "outing_id e meeting_point richiesti" }, { status: 400 });
  const r = setMeetingPoint(getDb(), id, b.outing_id, auth.email, b.meeting_point);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
