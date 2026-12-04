import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { isAdminUser, requireV2Beta } from "@/lib/auth";
import {
  getFieldReport,
  hasActiveReportNearby,
  insertFieldReport,
  insertUserPhoto,
  listFieldReportsByAuthor,
  listFieldReportsInBbox,
} from "@/lib/db";
import {
  fieldReportsToGeoJson,
  isFieldReportKind,
  REPORT_KIND_LABELS,
  REPORT_RATE_LIMIT_PER_HOUR,
  validateReportCoords,
  validateReportDescription,
  validateReportDetails,
} from "@/lib/field-reports";
import { countRecentReportsByAuthor, setFieldReportDetails } from "@/lib/db-reports";
import { serializeFieldReportForViewer } from "@/lib/field-reports-server";

export const runtime = "nodejs";

const MAX_BBOX_REPORTS = 400;

export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const url = new URL(req.url);
  const bbox = url.searchParams.get("bbox");

  if (bbox) {
    const parts = bbox.split(",").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) {
      return NextResponse.json({ error: "bbox non valido" }, { status: 400 });
    }
    // la mappa può dare longitudini oltre ±180 (copie del mondo): si stringe, non si rifiuta
    const south = Math.max(-90, parts[0]);
    const west = Math.max(-180, parts[1]);
    const north = Math.min(90, parts[2]);
    const east = Math.min(180, parts[3]);
    if (south > north || west > east) {
      return NextResponse.json({ error: "bbox non valido" }, { status: 400 });
    }
    // già ordinate per aggiornamento: a zoom bassi bastano le più recenti (ognuna costa qualche query per il viewer)
    const rows = listFieldReportsInBbox(south, west, north, east, true).slice(0, MAX_BBOX_REPORTS);
    const reports = rows.map((r) => serializeFieldReportForViewer(r, auth.email));
    return NextResponse.json({ reports, geojson: fieldReportsToGeoJson(reports) });
  }

  const author = (url.searchParams.get("author") ?? auth.email).trim().toLowerCase();
  const mine = author === auth.email.trim().toLowerCase();
  // Di altri utenti solo le segnalazioni attive: le chiuse/nascoste dalla moderazione non si leggono.
  const rows = listFieldReportsByAuthor(author).filter((r) => mine || isAdminUser(auth.email) || r.status === "active");
  return NextResponse.json({
    reports: rows.map((r) => serializeFieldReportForViewer(r, auth.email)),
  });
}

type PostBody = {
  lng?: number;
  lat?: number;
  kind?: string;
  description?: string;
  route_id?: string | null;
  details?: unknown;
  /** UUID generato dal client: rende l'invio idempotente (coda offline). */
  client_id?: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
};

/** JPEG, PNG, WebP o HEIC/HEIF (box "ftyp"). */
function looksLikeImage(b: Buffer): boolean {
  if (b.length < 12) return false;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return true;
  return b.toString("latin1", 4, 8) === "ftyp";
}

/** Corpo JSON oppure multipart (stessi campi + `file` con la foto). */
async function readPostBody(req: Request): Promise<{ body: PostBody; file: File | null }> {
  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    if (!form) return { body: {}, file: null };
    const str = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const file = form.get("file");
    return {
      body: {
        lng: str("lng") != null ? Number(str("lng")) : undefined,
        lat: str("lat") != null ? Number(str("lat")) : undefined,
        kind: str("kind"),
        description: str("description"),
        route_id: str("route_id") || null,
        details: (() => {
          const raw = str("details");
          if (!raw) return undefined;
          try {
            return JSON.parse(raw) as unknown;
          } catch {
            return "invalid";
          }
        })(),
        client_id: str("client_id"),
      },
      file: file instanceof File && file.size > 0 ? file : null,
    };
  }
  return { body: (await req.json().catch(() => ({}))) as PostBody, file: null };
}

export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  // Evita di leggere in memoria corpi dichiarati enormi. Senza Content-Length (raro: alcuni proxy/HTTP2)
  // si accetta e vale il controllo sulla dimensione del file dopo il parsing.
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_PHOTO_BYTES + 256 * 1024) {
    return NextResponse.json({ error: "Richiesta troppo grande (foto max 5 MB)" }, { status: 413 });
  }

  const { body, file } = await readPostBody(req);
  const lng = body.lng;
  const lat = body.lat;
  const coordErr = validateReportCoords(lng, lat);
  if (coordErr) return NextResponse.json({ error: coordErr }, { status: 400 });
  if (!body.kind || !isFieldReportKind(body.kind)) {
    return NextResponse.json({ error: "Tipo di segnalazione non valido" }, { status: 400 });
  }
  const desc = validateReportDescription(body.description);
  if (!desc.ok) return NextResponse.json({ error: desc.error }, { status: 400 });
  const det = validateReportDetails(body.kind, body.details);
  if (!det.ok) return NextResponse.json({ error: det.error }, { status: 400 });

  // Idempotenza: un reinvio dalla coda offline non deve creare duplicati.
  const clientId = body.client_id && UUID_RE.test(body.client_id) ? body.client_id.toLowerCase() : null;
  if (clientId) {
    const existing = getFieldReport(clientId);
    if (existing && existing.author === auth.email) {
      return NextResponse.json({ report: serializeFieldReportForViewer(existing, auth.email) }, { status: 200 });
    }
  }

  if (countRecentReportsByAuthor(auth.email) >= REPORT_RATE_LIMIT_PER_HOUR) {
    return NextResponse.json(
      { error: `Troppe segnalazioni in poco tempo (max ${REPORT_RATE_LIMIT_PER_HOUR} all'ora). Riprova più tardi.` },
      { status: 429 },
    );
  }
  if (hasActiveReportNearby(auth.email, lng!, lat!)) {
    return NextResponse.json(
      { error: "Hai già una segnalazione attiva nelle vicinanze" },
      { status: 400 },
    );
  }

  let photoExt: string | null = null;
  if (file) {
    photoExt = PHOTO_EXT[file.type] ?? null;
    if (!photoExt) {
      return NextResponse.json({ error: "Formato foto non supportato (JPEG, PNG, WebP, HEIC)" }, { status: 400 });
    }
    if (file.size > MAX_PHOTO_BYTES) {
      return NextResponse.json({ error: "Foto troppo grande (max 5 MB)" }, { status: 400 });
    }
  }

  // Il Content-Type del client non e' affidabile: si verificano i magic bytes.
  let photoBytes: Buffer | null = null;
  if (file && photoExt) {
    photoBytes = Buffer.from(await file.arrayBuffer());
    if (!looksLikeImage(photoBytes)) {
      return NextResponse.json({ error: "Il file non è un'immagine valida" }, { status: 400 });
    }
  }

  const now = Date.now();
  const id = clientId ?? crypto.randomUUID();
  const description = desc.value;

  // La foto della segnalazione viene salvata come foto geolocalizzata dell'autore e collegata al report.
  let photoId: string | null = null;
  if (photoBytes && photoExt) {
    const relDir = path.join("data", "uploads", "v2", "photos", auth.email);
    fs.mkdirSync(path.join(process.cwd(), relDir), { recursive: true });
    photoId = crypto.randomUUID();
    const relPath = path.join(relDir, `${photoId}${photoExt}`).split(path.sep).join("/");
    fs.writeFileSync(path.join(process.cwd(), relPath), photoBytes);
    insertUserPhoto({
      id: photoId,
      owner: auth.email,
      lng: lng!,
      lat: lat!,
      caption: `Segnalazione: ${REPORT_KIND_LABELS[body.kind]}${description ? ` — ${description.slice(0, 200)}` : ""}`,
      photo_path: relPath,
      route_id: body.route_id ?? null,
      created_at: now,
    });
  }

  const row = insertFieldReport({
    id,
    author: auth.email,
    lng: lng!,
    lat: lat!,
    kind: body.kind,
    description,
    route_id: body.route_id ?? null,
    photo_id: photoId,
    created_at: now,
    updated_at: now,
  });

  if (det.details) setFieldReportDetails(id, det.details);

  return NextResponse.json(
    { report: serializeFieldReportForViewer(getFieldReport(id) ?? row, auth.email) },
    { status: 201 },
  );
}
