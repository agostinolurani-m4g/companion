import { NextResponse } from "next/server";
import { isKnownHmrUser } from "@/lib/auth";
import { authed, feedDeps } from "@/lib/feed/server";
import { blockUser, listBlocked, unblockUser } from "@/lib/social-moderation";

export const runtime = "nodejs";

/** GET → utenti che ho bloccato. */
export async function GET() {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  return NextResponse.json({ blocked: listBlocked(a.db, a.viewer).map((b) => ({ ...feedDeps.label(b.username), created_at: b.created_at })) });
}

/** POST { username } → blocca (toglie anche i follow in entrambe le direzioni). */
export async function POST(req: Request) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const body = (await req.json().catch(() => ({}))) as { username?: unknown };
  const u = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  if (!u || !isKnownHmrUser(u)) return NextResponse.json({ error: "Utente non trovato" }, { status: 404 });
  if (u === a.viewer) return NextResponse.json({ error: "Non puoi bloccare te stesso" }, { status: 400 });
  blockUser(a.db, a.viewer, u, Date.now());
  return NextResponse.json({ ok: true });
}

/** DELETE ?username= → sblocca. */
export async function DELETE(req: Request) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const u = new URL(req.url).searchParams.get("username")?.trim().toLowerCase() ?? "";
  if (!u) return NextResponse.json({ error: "username richiesto" }, { status: 400 });
  unblockUser(a.db, a.viewer, u);
  return NextResponse.json({ ok: true });
}
