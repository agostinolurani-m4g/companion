import { NextResponse } from "next/server";
import { canViewItem } from "@/lib/feed/store";
import { authed } from "@/lib/feed/server";
import { getComment } from "@/lib/feed/store";
import { getGroupMember } from "@/lib/db";
import { createReport, isReportReason, isReportTarget, REPORT_NOTE_MAX, reportTargetInfo } from "@/lib/social-moderation";

export const runtime = "nodejs";

/** POST { target_type: comment|group_message|outing|user, target_id, reason, note? } → segnala un contenuto agli admin. */
export async function POST(req: Request) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { target_type?: unknown; target_id?: unknown; reason?: unknown; note?: unknown };
  if (!isReportTarget(b.target_type) || typeof b.target_id !== "string" || !b.target_id.trim() || b.target_id.length > 120 || !isReportReason(b.reason)) {
    return NextResponse.json({ error: "Segnalazione non valida" }, { status: 400 });
  }
  const type = b.target_type;
  const id = b.target_id.trim();
  const info = reportTargetInfo(a.db, type, id);
  if (!info) return NextResponse.json({ error: "Contenuto non trovato" }, { status: 404 });
  if (info.owner === a.viewer) return NextResponse.json({ error: "Non puoi segnalare un tuo contenuto" }, { status: 400 });

  // Si può segnalare solo ciò che si può vedere.
  let visible = true;
  if (type === "comment") {
    const c = getComment(a.db, id);
    visible = !!c && canViewItem(a.db, c.item_type, c.item_id, a.viewer);
  } else if (type === "outing") {
    visible = canViewItem(a.db, "outing", id, a.viewer);
  } else if (type === "group_message") {
    const m = a.db.prepare(`SELECT group_id FROM group_messages WHERE id = ?`).get(id) as { group_id: string } | undefined;
    visible = !!m && !!getGroupMember(m.group_id, a.viewer);
  }
  if (!visible) return NextResponse.json({ error: "Contenuto non trovato" }, { status: 404 });

  const note = typeof b.note === "string" ? b.note.trim().slice(0, REPORT_NOTE_MAX) : "";
  const res = createReport(a.db, { reporter: a.viewer, type, id, owner: info.owner, reason: b.reason, note, snapshot: info.snapshot, now: Date.now() });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 429 });
  return NextResponse.json({ ok: true, duplicate: res.duplicate }, { status: 201 });
}
