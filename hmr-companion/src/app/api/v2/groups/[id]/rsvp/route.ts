import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb, getGroupMember } from "@/lib/db";
import { allowAction } from "@/lib/groups-server";
import { migrateFeed } from "@/lib/feed/store";
import { clearRsvp, hiddenUsers, RSVP_STATUSES, rsvpFor, setRsvp, type RsvpStatus } from "@/lib/social-moderation";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

function inGroup(groupId: string, outingId: string): boolean {
  return !!getDb().prepare(`SELECT 1 FROM outing_groups WHERE group_id = ? AND outing_id = ?`).get(groupId, outingId);
}

/** GET → partecipazione ("partecipo / forse / no") per le gite in programma del gruppo. */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  if (!getGroupMember(id, auth.email)) return NextResponse.json({ error: "Non sei membro" }, { status: 403 });
  const db = getDb();
  migrateFeed(db);
  const ids = (
    db
      .prepare(`SELECT o.id FROM outings o JOIN outing_groups og ON og.outing_id = o.id WHERE og.group_id = ? AND o.status = 'planned'`)
      .all(id) as { id: string }[]
  ).map((r) => r.id);
  const hidden = new Set(hiddenUsers(db, auth.email));
  const map = rsvpFor(db, ids);
  const rsvp: Record<string, { username: string; status: RsvpStatus }[]> = {};
  for (const [k, v] of map) rsvp[k] = v.filter((e) => !hidden.has(e.username));
  return NextResponse.json({ rsvp });
}

/** POST { outing_id, status: yes|maybe|no|null } → imposta o toglie la propria risposta. */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  if (!getGroupMember(id, auth.email)) return NextResponse.json({ error: "Non sei membro" }, { status: 403 });
  if (!allowAction(`rsvp:${auth.email}`, 60, 60_000)) return NextResponse.json({ error: "Troppe richieste, riprova tra poco" }, { status: 429 });
  const b = (await req.json().catch(() => ({}))) as { outing_id?: unknown; status?: unknown };
  if (typeof b.outing_id !== "string" || !inGroup(id, b.outing_id)) return NextResponse.json({ error: "Gita non trovata" }, { status: 404 });
  const db = getDb();
  migrateFeed(db);
  if (b.status === null) clearRsvp(db, b.outing_id, auth.email);
  else if (typeof b.status === "string" && (RSVP_STATUSES as readonly string[]).includes(b.status)) setRsvp(db, b.outing_id, auth.email, b.status as RsvpStatus, Date.now());
  else return NextResponse.json({ error: "Risposta non valida" }, { status: 400 });
  return NextResponse.json({ ok: true });
}
