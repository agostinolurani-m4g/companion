import { NextResponse } from "next/server";
import { isAdminUser, requireV2Beta } from "@/lib/auth";
import { listApprovedCertificationsAdmin, listPendingCertifications } from "@/lib/certifications-server";

export const runtime = "nodejs";

/** Solo admin: richieste in verifica e titoli approvati (con numero di albo). */
export async function GET() {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  if (!isAdminUser(auth.email)) return NextResponse.json({ error: "Solo admin" }, { status: 403 });
  const strip = <T extends { document_path: string | null }>({ document_path: _d, ...r }: T) => r;
  return NextResponse.json(
    {
      pending: listPendingCertifications().map(strip),
      approved: listApprovedCertificationsAdmin().map(strip),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
