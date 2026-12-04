import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { isCertKind } from "@/lib/certifications";
import { directoryProfessionals, listApprovedRegions } from "@/lib/certifications-server";
import { getUserProfile } from "@/lib/db";

export const runtime = "nodejs";

/** GET ?kind=&region= -> professionisti verificati (titoli approvati e non scaduti). */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const kindRaw = sp.get("kind")?.trim() ?? "";
  const region = (sp.get("region")?.trim() ?? "").slice(0, 60);
  if (kindRaw && !isCertKind(kindRaw)) return NextResponse.json({ error: "Tipo non valido" }, { status: 400 });
  const entries = directoryProfessionals({ kind: kindRaw || undefined, region: region || undefined });
  const professionals = entries.map((e) => ({
    username: e.username,
    display_name: getUserProfile(e.username)?.display_name || e.username,
    certs: e.certs,
  }));
  return NextResponse.json({ professionals, regions: listApprovedRegions() }, { headers: { "Cache-Control": "private, no-store" } });
}
