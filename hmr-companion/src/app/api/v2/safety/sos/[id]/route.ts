import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { ackSosAlert, allowAction, getSosAlertFor, resolveSosAlert, updateSosPosition } from "@/lib/safety/sos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** Dettaglio: solo autore e destinatari. */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return json({ error: "Non autorizzato" }, 401);
  const { id } = await ctx.params;
  const alert = getSosAlertFor(auth.email, id.slice(0, 80));
  if (!alert) return json({ error: "Allerta non trovata" }, 404);
  return json({ alert });
}

/** Azioni: { action: "position", lat, lng, alt?, acc? } | { action: "ack" } | { action: "resolve" }. */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return json({ error: "Non autorizzato" }, 401);
  const { id: rawId } = await ctx.params;
  const id = rawId.slice(0, 80);
  if (!allowAction(`sos-act:${auth.email}`, 120, 60 * 60_000)) return json({ error: "Troppe richieste" }, 429);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "JSON non valido" }, 400);
  }
  const res =
    body.action === "position"
      ? updateSosPosition(auth.email, id, { lat: body.lat, lng: body.lng, alt: body.alt, acc: body.acc })
      : body.action === "ack"
        ? ackSosAlert(auth.email, id)
        : body.action === "resolve"
          ? resolveSosAlert(auth.email, id)
          : null;
  if (!res) return json({ error: "Azione non valida" }, 400);
  if (!res.ok) return json({ error: res.error }, res.status);
  return json({ alert: res.alert, throttled: "throttled" in res ? res.throttled === true : false });
}
