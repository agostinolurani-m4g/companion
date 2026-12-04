import fs from "node:fs";
import { NextResponse } from "next/server";
import { isAdminUser, requireV2Beta } from "@/lib/auth";
import { docMimeFromName } from "@/lib/certifications";
import { getCertificationDocument } from "@/lib/certifications-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Solo admin: il tesserino della richiesta (cartella privata, mai servita staticamente). */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  if (!isAdminUser(auth.email)) return NextResponse.json({ error: "Solo admin" }, { status: 403 });
  const { id } = await ctx.params;
  const doc = getCertificationDocument(id);
  if (!doc) return NextResponse.json({ error: "Documento non disponibile" }, { status: 404 });
  const buf = fs.readFileSync(doc.abs);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": docMimeFromName(doc.name),
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    },
  });
}
