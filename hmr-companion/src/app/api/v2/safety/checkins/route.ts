import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import {
  allowCheckinWrite,
  checkinDb,
  createCheckin,
  getActiveCheckin,
  listRecentCheckins,
  serializeCheckin,
  sweepCheckins,
} from "@/lib/safety/checkins";
import { isMailerConfigured } from "@/lib/safety/mailer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** Il mio check-in attivo + gli ultimi chiusi. Valuta le scadenze anche in modo lazy (fallback allo scheduler). */
export async function GET() {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const db = checkinDb();
  const now = Date.now();
  await sweepCheckins(db, now);
  const active = getActiveCheckin(db, auth.email);
  return NextResponse.json(
    {
      now,
      active: active ? serializeCheckin(active) : null,
      recent: listRecentCheckins(db, auth.email).map(serializeCheckin),
      email_configured: isMailerConfigured(),
    },
    { headers: NO_STORE },
  );
}

export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  if (!allowCheckinWrite(auth.email)) return NextResponse.json({ error: "Troppe richieste, riprova tra poco" }, { status: 429 });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON non valido" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "JSON non valido" }, { status: 400 });
  const res = createCheckin(checkinDb(), auth.email, body, Date.now());
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ active: serializeCheckin(res.checkin), email_configured: isMailerConfigured() }, { status: 201 });
}
