import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import {
  allowCheckinWrite,
  checkinDb,
  getCheckinForContact,
  serializeCheckin,
  sweepCheckins,
  updateCheckin,
  type CheckinRow,
} from "@/lib/safety/checkins";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Lettura: il proprietario, oppure un contatto-utente dell'app se l'allarme di mancato rientro è già scattato. */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!id || id.length > 80) return NextResponse.json({ error: "Non trovato" }, { status: 404 });
  const db = checkinDb();
  await sweepCheckins(db, Date.now());
  const own = db.prepare(`SELECT * FROM trip_checkins WHERE id = ? AND owner = ?`).get(id, auth.email.trim().toLowerCase()) as CheckinRow | undefined;
  const row = own ?? getCheckinForContact(db, auth.email, id);
  if (!row) return NextResponse.json({ error: "Non trovato" }, { status: 404 });
  return NextResponse.json({ checkin: serializeCheckin(row), owner: row.owner, is_owner: Boolean(own) }, { headers: { "Cache-Control": "no-store" } });
}

/** Solo il proprietario: { action: "done" | "extend" | "cancel", minutes?: 30 | 60 }. */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  if (!allowCheckinWrite(auth.email)) return NextResponse.json({ error: "Troppe richieste, riprova tra poco" }, { status: 429 });
  const { id } = await ctx.params;
  let body: { action?: unknown; minutes?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "JSON non valido" }, { status: 400 });
  }
  const action = body?.action;
  if (action !== "done" && action !== "extend" && action !== "cancel") {
    return NextResponse.json({ error: "Azione non valida" }, { status: 400 });
  }
  const minutes = Number(body.minutes ?? 30);
  if (action === "extend" && minutes !== 30 && minutes !== 60) {
    return NextResponse.json({ error: "Proroga non valida (30 o 60 minuti)" }, { status: 400 });
  }
  const res = await updateCheckin(checkinDb(), auth.email, id, action, { minutes, now: Date.now() });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ checkin: serializeCheckin(res.checkin) }, { headers: { "Cache-Control": "no-store" } });
}
