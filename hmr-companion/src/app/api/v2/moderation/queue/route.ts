import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { feedDeps } from "@/lib/feed/server";
import { migrateFeed } from "@/lib/feed/store";
import { listReports, resolveReport } from "@/lib/social-moderation";

export const runtime = "nodejs";

/** GET ?status=open|resolved|dismissed|all → coda segnalazioni (solo admin). */
export async function GET(req: Request) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const raw = new URL(req.url).searchParams.get("status") ?? "open";
  const status = raw === "resolved" || raw === "dismissed" || raw === "all" ? raw : "open";
  const db = getDb();
  migrateFeed(db);
  const reports = listReports(db, status).map((r) => ({
    ...r,
    reporter_label: feedDeps.label(r.reporter).display_name,
    owner_label: r.target_owner ? feedDeps.label(r.target_owner).display_name : "",
  }));
  return NextResponse.json({ reports });
}

/** PATCH { id, action: "resolve"|"dismiss", remove?: boolean, note? } → chiude la segnalazione; con remove toglie commento/messaggio. */
export async function PATCH(req: Request) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { id?: unknown; action?: unknown; remove?: unknown; note?: unknown };
  if (typeof b.id !== "string" || (b.action !== "resolve" && b.action !== "dismiss")) {
    return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 });
  }
  const ok = resolveReport(getDb(), b.id, admin.email, b.action, b.remove === true, typeof b.note === "string" ? b.note : "", Date.now());
  if (!ok) return NextResponse.json({ error: "Segnalazione non trovata" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
