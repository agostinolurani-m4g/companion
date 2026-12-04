import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { listNearbyActiveReports } from "@/lib/db-reports";
import { isFieldReportKind, REPORT_DUPLICATE_RADIUS_M, validateReportCoords } from "@/lib/field-reports";
import { serializeFieldReportForViewer } from "@/lib/field-reports-server";

export const runtime = "nodejs";

/** Segnalazioni attive dello stesso tipo nei dintorni (anti-duplicati prima dell'invio). */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const lng = Number(sp.get("lng"));
  const lat = Number(sp.get("lat"));
  const kind = sp.get("kind") ?? "";
  const coordErr = validateReportCoords(lng, lat);
  if (coordErr) return NextResponse.json({ error: coordErr }, { status: 400 });
  if (!isFieldReportKind(kind)) return NextResponse.json({ error: "Tipo di segnalazione non valido" }, { status: 400 });
  const rows = listNearbyActiveReports(lng, lat, kind, REPORT_DUPLICATE_RADIUS_M);
  return NextResponse.json({
    reports: rows.map((r) => ({
      ...serializeFieldReportForViewer(r, auth.email),
      distance_m: Math.round(r.distance_m),
    })),
  });
}
