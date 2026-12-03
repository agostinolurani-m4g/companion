import { NextResponse } from "next/server";
import { kudosSummary } from "@/lib/feed/feed";
import { authed, displayName, feedDeps, resolveItem } from "@/lib/feed/server";
import { kudosFor, listKudos, setKudos, syncKudosNotification } from "@/lib/feed/store";

export const runtime = "nodejs";

/** GET ?item_type=&item_id= → riepilogo e persone che hanno fatto i complimenti. */
export async function GET(req: Request) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const url = new URL(req.url);
  const r = resolveItem(a, url.searchParams.get("item_type"), url.searchParams.get("item_id"));
  if (r instanceof NextResponse) return r;
  const raw = kudosFor(a.db, [r.ref], a.viewer).get(`${r.ref.type}:${r.ref.id}`)!;
  return NextResponse.json({
    kudos: kudosSummary(raw, feedDeps),
    users: listKudos(a.db, r.ref).map((k) => ({ ...feedDeps.label(k.user), created_at: k.created_at })),
  });
}

/** POST { item_type, item_id, on? } → alterna (o imposta) il complimento. */
export async function POST(req: Request) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const body = (await req.json().catch(() => ({}))) as { item_type?: unknown; item_id?: unknown; on?: unknown };
  const r = resolveItem(a, body.item_type, body.item_id);
  if (r instanceof NextResponse) return r;
  const now = Date.now();
  a.db.transaction(() => {
    setKudos(a.db, r.ref, a.viewer, now, typeof body.on === "boolean" ? body.on : undefined);
    syncKudosNotification(a.db, r.ref, a.viewer, now, displayName);
  })();
  const raw = kudosFor(a.db, [r.ref], a.viewer).get(`${r.ref.type}:${r.ref.id}`)!;
  return NextResponse.json({ kudos: kudosSummary(raw, feedDeps) });
}
