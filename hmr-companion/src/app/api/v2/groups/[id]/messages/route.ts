import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { hiddenUsers } from "@/lib/social-moderation";
import { isRateLimited } from "@/lib/social-pure";
import { getGroup, getGroupMember, insertGroupMessage, listGroupMessages } from "@/lib/db";
import { allowAction, markGroupRead, migrateGroups, notifyMentions } from "@/lib/groups-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const { id } = await ctx.params;
  const group = getGroup(id);
  if (!group) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });
  if (!getGroupMember(id, auth.email)) {
    return NextResponse.json({ error: "Non sei membro di questo gruppo" }, { status: 403 });
  }

  const url = new URL(req.url);
  const since = Number(url.searchParams.get("since") ?? "0");

  const messages = listGroupMessages(id, since > 0 ? { since } : { limit: 200 });
  migrateGroups(getDb());
  markGroupRead(getDb(), id, auth.email);
  const hidden = new Set(hiddenUsers(getDb(), auth.email));
  return NextResponse.json({ messages: hidden.size ? messages.filter((m) => !hidden.has(m.from_user)) : messages });
}

type PostBody = { body?: unknown };

export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const { id } = await ctx.params;
  const group = getGroup(id);
  if (!group) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });
  if (!getGroupMember(id, auth.email)) {
    return NextResponse.json({ error: "Non sei membro di questo gruppo" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as PostBody;
  const text = (typeof body.body === "string" ? body.body : "").trim();
  if (!text) return NextResponse.json({ error: "Messaggio vuoto" }, { status: 400 });
  if (text.length > 2000) {
    return NextResponse.json({ error: "Messaggio troppo lungo (max 2000 caratteri)" }, { status: 400 });
  }

  const now = Date.now();
  const recent = listGroupMessages(id, { since: now - 60_000 })
    .filter((m) => m.from_user === auth.email)
    .map((m) => m.created_at);
  if (isRateLimited(recent, now, 20, 60_000)) {
    return NextResponse.json({ error: "Troppi messaggi, aspetta qualche secondo" }, { status: 429 });
  }
  if (!allowAction(`group-msg:${auth.email}`, 60, 60_000, now)) {
    return NextResponse.json({ error: "Troppi messaggi, aspetta qualche secondo" }, { status: 429 });
  }
  migrateGroups(getDb());
  const msg = insertGroupMessage({
    id: crypto.randomUUID(),
    group_id: id,
    from_user: auth.email,
    body: text,
    created_at: now,
  });

  markGroupRead(getDb(), id, auth.email, now);
  notifyMentions(getDb(), group, auth.email, text, msg.id, now);
  return NextResponse.json({ message: msg }, { status: 201 });
}
