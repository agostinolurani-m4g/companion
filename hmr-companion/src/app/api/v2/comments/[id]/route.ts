import { NextResponse } from "next/server";
import { authed } from "@/lib/feed/server";
import { deleteComment } from "@/lib/feed/store";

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
