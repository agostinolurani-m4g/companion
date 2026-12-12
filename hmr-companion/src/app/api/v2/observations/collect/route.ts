import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { collectSnowHistory } from "@/lib/snow-stations/collect";

export const runtime = "nodejs";
export const maxDuration = 300;

function tokenOk(req: Request): boolean {
  const expected = process.env.HMR_CRON_TOKEN?.trim();
  if (!expected) return false; // senza token configurato: solo admin
  const given = (req.headers.get("x-cron-token") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "").trim();
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** POST /api/v2/observations/collect — avvia la raccolta dello storico (admin oppure header `x-cron-token` = HMR_CRON_TOKEN). */
export async function POST(req: Request) {
  if (!tokenOk(req) && !(await requireAdmin())) {
    return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  }
  try {
    return NextResponse.json(await collectSnowHistory());
  } catch (e) {
    console.error("[observations/collect]", e);
    return NextResponse.json({ error: "Raccolta non riuscita" }, { status: 500 });
  }
}
