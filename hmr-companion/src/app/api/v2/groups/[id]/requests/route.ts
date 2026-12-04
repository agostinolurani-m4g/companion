import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb, getGroup } from "@/lib/db";
import { canGroup } from "@/lib/groups-pure";
import { listJoinRequests, resolveJoinRequest, roleOf } from "@/lib/groups-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** GET → richieste di ingresso in sospeso (owner/admin). */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!getGroup(id)) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });
  if (!canGroup(roleOf(getDb(), id, auth.email), "approve_requests")) return NextResponse.json({ error: "Permesso negato" }, { status: 403 });
  return NextResponse.json({ requests: listJoinRequests(getDb(), id) });
}

/** POST { username, action: approve|reject } */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  const b = (await req.json().catch(() => ({}))) as { username?: unknown; action?: unknown };
  if (typeof b.username !== "string" || (b.action !== "approve" && b.action !== "reject")) {
    return NextResponse.json({ error: "username e action richiesti" }, { status: 400 });
  }
  const r = resolveJoinRequest(getDb(), id, auth.email, b.username, b.action === "approve");
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
