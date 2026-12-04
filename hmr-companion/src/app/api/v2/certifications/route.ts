import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { cleanText, isSafeDocName, MAX_DOC_BYTES } from "@/lib/certifications";
import { certDocsDir, createCertification, listOwnCertifications, saveCertDocument } from "@/lib/certifications-server";

export const runtime = "nodejs";

/** Rate limit semplice in memoria: max 5 richieste ogni ora per utente. */
const hits = new Map<string, number[]>();
function rateLimited(user: string, now: number): boolean {
  const recent = (hits.get(user) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= 5) {
    hits.set(user, recent);
    return true;
  }
  recent.push(now);
  hits.set(user, recent);
  return false;
}

/** GET: le mie richieste (senza numero di albo). */
export async function GET() {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  return NextResponse.json({ certifications: listOwnCertifications(auth.email) }, { headers: { "Cache-Control": "private, no-store" } });
}

/** POST multipart: campi del titolo + file "document" (tesserino, max 8 MB). */
export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  if (rateLimited(auth.email, Date.now())) return NextResponse.json({ error: "Troppe richieste, riprova piu' tardi" }, { status: 429 });

  // Corpi dichiarati troppo grandi: rifiuto prima di leggere. Senza Content-Length (raro: alcuni proxy/HTTP2)
  // vale il controllo sulla dimensione del file dopo il parsing.
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_DOC_BYTES + 256 * 1024) return NextResponse.json({ error: "File troppo grande (max 8 MB)" }, { status: 413 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 });
  }
  const f = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const file = form.get("document");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Allega la foto o il PDF del tesserino" }, { status: 400 });
  if (file.size > MAX_DOC_BYTES) return NextResponse.json({ error: "File troppo grande (max 8 MB)" }, { status: 413 });

  const input = {
    kind: f("kind"),
    cai_title: cleanText(f("cai_title")) || null,
    discipline: cleanText(f("discipline")) || null,
    title_label: f("title_label"),
    issuer: f("issuer"),
    region: f("region"),
    license_number: f("license_number"),
    valid_until: f("valid_until") || null,
  };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const saved = saveCertDocument(bytes);
  if ("error" in saved) return NextResponse.json({ error: saved.error }, { status: 400 });

  const res = createCertification(auth.email, input, saved.name);
  if ("error" in res) {
    // niente richiesta: non lasciare il file orfano
    if (isSafeDocName(saved.name)) {
      try {
        fs.unlinkSync(path.join(certDocsDir(), saved.name));
      } catch {
        /* ok */
      }
    }
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, id: res.id }, { status: 201 });
}
