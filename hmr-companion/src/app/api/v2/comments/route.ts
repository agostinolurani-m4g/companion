import { NextResponse } from "next/server";
import { serializeComments } from "@/lib/feed/feed";
import { authed, displayName, feedDeps, resolveItem } from "@/lib/feed/server";
import { hiddenUsers } from "@/lib/social-moderation";
import { addComment, listComments, notifyComment, notifyMentions } from "@/lib/feed/store";

export const runtime = "nodejs";

/** GET ?item_type=&item_id= → commenti in ordine cronologico (il più recente per ultimo). */
export async function GET(req: Request) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const url = new URL(req.url);
  const r = resolveItem(a, url.searchParams.get("item_type"), url.searchParams.get("item_id"));
  if (r instanceof NextResponse) return r;
  return NextResponse.json({ comments: serializeComments(listComments(a.db, r.ref, 500, hiddenUsers(a.db, a.viewer)), a.viewer, r.meta.owner, feedDeps) });
}

/** POST { item_type, item_id, body } → aggiunge un commento (testo semplice, max 1000 caratteri). */
export async function POST(req: Request) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const body = (await req.json().catch(() => ({}))) as { item_type?: unknown; item_id?: unknown; body?: unknown };
  const r = resolveItem(a, body.item_type, body.item_id);
  if (r instanceof NextResponse) return r;
  if (typeof body.body !== "string") return NextResponse.json({ error: "Scrivi qualcosa" }, { status: 400 });
  const now = Date.now();
  const res = a.db.transaction(() => {
    const out = addComment(a.db, r.ref, a.viewer, body.body as string, now);
    if (out.ok) {
      notifyComment(a.db, r.ref, out.comment, now, displayName);
      notifyMentions(a.db, r.ref, out.comment, now, displayName);
    }
    return out;
  })();
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
  return NextResponse.json({ comment: serializeComments([res.comment], a.viewer, r.meta.owner, feedDeps)[0] }, { status: 201 });
}
