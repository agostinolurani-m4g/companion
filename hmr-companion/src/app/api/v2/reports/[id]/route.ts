import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getFieldReport } from "@/lib/db";
import { deleteFieldReport, updateFieldReportContent } from "@/lib/db-reports";
import { serializeFieldReportForViewer } from "@/lib/field-reports-server";
import { validateReportDescription, validateReportDetails } from "@/lib/field-reports";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Modifica descrizione/dettagli: solo l'autore, solo se ancora attiva. */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  const report = getFieldReport(id);
  if (!report) return NextResponse.json({ error: "Segnalazione non trovata" }, { status: 404 });
  if (report.author !== auth.email) {
    return NextResponse.json({ error: "Puoi modificare solo le tue segnalazioni" }, { status: 403 });
  }
  if (report.status !== "active") {
    return NextResponse.json({ error: "Segnalazione già chiusa" }, { status: 400 });
  }
  const body = (await req.json().catch(() => ({}))) as { description?: unknown; details?: unknown };
  const patch: { description?: string; details?: Record<string, string | number> | null } = {};
  if (body.description !== undefined) {
    const d = validateReportDescription(body.description);
    if (!d.ok) return NextResponse.json({ error: d.error }, { status: 400 });
    patch.description = d.value;
  }
  if (body.details !== undefined) {
    const d = validateReportDetails(report.kind, body.details);
    if (!d.ok) return NextResponse.json({ error: d.error }, { status: 400 });
    patch.details = d.details;
  }
  if (patch.description === undefined && patch.details === undefined) {
    return NextResponse.json({ error: "Niente da modificare" }, { status: 400 });
  }
  updateFieldReportContent(id, patch);
  return NextResponse.json({ report: serializeFieldReportForViewer(getFieldReport(id)!, auth.email) });
}

/** Elimina: solo l'autore. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const { id } = await ctx.params;
  const report = getFieldReport(id);
  if (!report) return NextResponse.json({ error: "Segnalazione non trovata" }, { status: 404 });
  if (report.author !== auth.email) {
    return NextResponse.json({ error: "Puoi eliminare solo le tue segnalazioni" }, { status: 403 });
  }
  deleteFieldReport(id);
  return NextResponse.json({ ok: true });
}
