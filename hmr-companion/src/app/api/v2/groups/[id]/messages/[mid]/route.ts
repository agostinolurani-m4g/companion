import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { allowAction, deleteMessage, editMessage, roleOf } from "@/lib/groups-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string; mid: string }> };

/** PATCH { body } → modifica un proprio messaggio. */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id, mid } = await ctx.params;
  if (!roleOf(getDb(), id, auth.email)) return NextResponse.json({ error: "Non sei membro di questo gruppo" }, { status: 403 });
  if (!allowAction(`msg-edit:${auth.email}`, 30, 60_000)) return NextResponse.json({ error: "Troppe modifiche, aspetta qualche secondo" }, { status: 429 });
  const b = (await req.json().catch(() => ({}))) as { body?: unknown };
  const text = typeof b.body === "string" ? b.body.trim() : "";
  if (!text) return NextResponse.json({ error: "Messaggio vuoto" }, { status: 400 });
  if (text.length > 2000) return NextResponse.json({ error: "Messaggio troppo lungo (max 2000 caratteri)" }, { status: 400 });
  const r = editMessage(getDb(), id, mid, auth.email, text);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, body: text, edited_at: r.edited_at });
}

/** DELETE → elimina un proprio messaggio (gli admin possono eliminare tutti). */
export async function DELETE(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id, mid } = await ctx.params;
  if (!roleOf(getDb(), id, auth.email)) return NextResponse.json({ error: "Non sei membro di questo gruppo" }, { status: 403 });
  const r = deleteMessage(getDb(), id, mid, auth.email);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
