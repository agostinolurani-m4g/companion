import { NextResponse } from "next/server";
import { isKnownHmrUser, requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { addNotification } from "@/lib/notifications";
import { allowAction } from "@/lib/groups-server";
import { isBlockedPair } from "@/lib/social-moderation";
import {
  getGroup,
  getGroupMember,
  insertGroupInvite,
  isGroupAdmin,
} from "@/lib/db";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const { id } = await ctx.params;
  const group = getGroup(id);
  if (!group) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });
  if (!isGroupAdmin(id, auth.email)) {
    return NextResponse.json({ error: "Permesso negato" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as { username?: unknown };
  const u = (typeof body.username === "string" ? body.username : "").trim().toLowerCase();
  // niente spam di inviti/notifiche: tetto per admin e per destinatario
  if (!allowAction(`group-invite:${auth.email}`, 30, 3_600_000) || !allowAction(`group-invite-to:${id}:${u}`, 3, 3_600_000)) {
    return NextResponse.json({ error: "Troppi inviti, riprova più tardi" }, { status: 429 });
  }
  if (!u) return NextResponse.json({ error: "username richiesto" }, { status: 400 });
  if (!isKnownHmrUser(u)) {
    return NextResponse.json({ error: "Utente non trovato" }, { status: 404 });
  }
  if (getGroupMember(id, u)) {
    return NextResponse.json({ error: "Già membro" }, { status: 409 });
  }

  if (isBlockedPair(getDb(), auth.email, u)) {
    return NextResponse.json({ error: "Utente non trovato" }, { status: 404 });
  }

  const now = Date.now();
  insertGroupInvite({
    group_id: id,
    username: u,
    invited_by: auth.email,
    created_at: now,
    updated_at: now,
  });
  addNotification(getDb(), {
    username: u,
    kind: "group_invite",
    title: `${auth.email} ti ha invitato nel gruppo "${group.name}"`,
    body: "Apri Gruppi per accettare o rifiutare.",
    href: "/v2/groups",
    dedupKey: `group_invite:${id}:${now}`,
    actor: auth.email,
    now,
  });
  return NextResponse.json({ ok: true, invited: u });
}
