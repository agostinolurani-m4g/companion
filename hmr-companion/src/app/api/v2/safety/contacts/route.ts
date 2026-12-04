import { NextResponse } from "next/server";
import { isKnownHmrUser, requireV2Beta } from "@/lib/auth";
import { addEmergencyContact, deleteEmergencyContact, listEmergencyContacts, MAX_EMERGENCY_CONTACTS } from "@/lib/safety/contacts";
import { allowAction } from "@/lib/safety/sos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET() {
  const auth = await requireV2Beta();
  if (!auth) return json({ error: "Non autorizzato" }, 401);
  return json({ contacts: listEmergencyContacts(auth.email), max: MAX_EMERGENCY_CONTACTS });
}

export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return json({ error: "Non autorizzato" }, 401);
  if (!allowAction(`contacts:${auth.email}`, 20, 60 * 60_000)) return json({ error: "Troppe operazioni, riprova più tardi" }, 429);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "JSON non valido" }, 400);
  }
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : null);
  const app = str(body.app_username, 80);
  if (app?.trim() && !isKnownHmrUser(app)) return json({ error: "Utente dell'app non trovato" }, 400);
  const res = addEmergencyContact(auth.email, {
    name: str(body.name, 200) ?? "",
    phone: str(body.phone, 40),
    email: str(body.email, 300),
    app_username: app,
  });
  if ("error" in res) return json({ error: res.error }, 400);
  return json({ contact: res }, 201);
}

export async function DELETE(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return json({ error: "Non autorizzato" }, 401);
  const id = new URL(req.url).searchParams.get("id")?.slice(0, 80);
  if (!id) return json({ error: "id mancante" }, 400);
  if (!deleteEmergencyContact(auth.email, id)) return json({ error: "Contatto non trovato" }, 404);
  return json({ ok: true });
}
