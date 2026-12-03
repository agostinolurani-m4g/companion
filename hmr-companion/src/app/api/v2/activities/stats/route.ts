import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getTrainingStats } from "@/lib/activities/stats";

export const runtime = "nodejs";

/** Statistiche di allenamento (forma, calendario, record, totali) dell'utente corrente. Dati privati. */
export async function GET() {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  const stats = getTrainingStats(getDb(), auth.email);
  return NextResponse.json(stats, {
    headers: { "Cache-Control": "private, max-age=60, stale-while-revalidate=300" },
  });
}
