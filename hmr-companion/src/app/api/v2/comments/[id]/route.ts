import { NextResponse } from "next/server";
import { serializeComments } from "@/lib/feed/feed";
import { authed, displayName, feedDeps } from "@/lib/feed/server";
import { deleteComment, editComment, getItemMeta, notifyMentions } from "@/lib/feed/store";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE → cancella il commento (autore del commento o proprietario dell'elemento). */
export async function DELETE(_req: Request, ctx: Ctx) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const { id } = await ctx.params;
  const res = deleteComment(a.db, id, a.viewer, Date.now());
  if (res === "notfound") return NextResponse.json({ error: "Commento non trovato" }, { status: 404 });
  if (res === "forbidden") return NextResponse.json({ error: "Non puoi cancellare questo commento" }, { status: 403 });
  return NextResponse.json({ ok: true });
}

/** PATCH { body } → modifica il proprio commento (nuove menzioni notificate). */
export async function PATCH(req: Request, ctx: Ctx) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const { id } = await ctx.params;
  const payload = (await req.json().catch(() => ({}))) as { body?: unknown };
  if (typeof payload.body !== "string") return NextResponse.json({ error: "Scrivi qualcosa" }, { status: 400 });
  const now = Date.now();
  const res = a.db.transaction(() => {
    const out = editComment(a.db, id, a.viewer, payload.body as string, now);
    if (out.ok) notifyMentions(a.db, { type: out.comment.item_type, id: out.comment.item_id }, out.comment, now, displayName);
    return out;
  })();
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  const meta = getItemMeta(a.db, res.comment.item_type, res.comment.item_id);
  return NextResponse.json({ comment: serializeComments([res.comment], a.viewer, meta?.owner ?? "", feedDeps)[0] });
}
