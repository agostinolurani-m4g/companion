import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { allowAction, createSosAlert, listActiveSosFor, listSosGroupChoices } from "@/lib/safety/sos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** Stato per la pagina SOS: allerta attiva dell'utente, allerte ricevute, gruppi tra cui scegliere. */
export async function GET() {
  const auth = await requireV2Beta();
  if (!auth) return json({ error: "Non autorizzato" }, 401);
  return json({ ...listActiveSosFor(auth.email), groups: listSosGroupChoices(auth.email) });
}

export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return json({ error: "Non autorizzato" }, 401);
  if (!allowAction(`sos-create:${auth.email}`, 10, 60 * 60_000)) return json({ error: "Troppi tentativi, riprova più tardi" }, 429);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "JSON non valido" }, 400);
  }
  const res = createSosAlert(auth.email, {
    lat: body.lat,
    lng: body.lng,
    alt: body.alt,
    acc: body.acc,
    message: body.message,
    groupId: body.groupId,
  });
  if (!res.ok) return json({ error: res.error }, res.status);
  return json({ alert: res.alert, recipients: res.recipients.length }, 201);
}
