import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { isMuted, roleOf, setMuted } from "@/lib/groups-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!roleOf(getDb(), id, auth.email)) return NextResponse.json({ error: "Non sei membro" }, { status: 403 });
  return NextResponse.json({ muted: isMuted(getDb(), id, auth.email) });
}

/** POST { muted: boolean } → silenzia / riattiva le notifiche del gruppo. */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!roleOf(getDb(), id, auth.email)) return NextResponse.json({ error: "Non sei membro" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { muted?: unknown };
  if (typeof b.muted !== "boolean") return NextResponse.json({ error: "muted richiesto" }, { status: 400 });
  setMuted(getDb(), id, auth.email, b.muted);
  return NextResponse.json({ ok: true, muted: b.muted });
}
