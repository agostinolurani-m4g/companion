import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { markGroupRead, roleOf } from "@/lib/groups-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** POST → segna la chat come letta fino ad ora. */
export async function POST(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!roleOf(getDb(), id, auth.email)) return NextResponse.json({ error: "Non sei membro" }, { status: 403 });
  markGroupRead(getDb(), id, auth.email);
  return NextResponse.json({ ok: true });
}
