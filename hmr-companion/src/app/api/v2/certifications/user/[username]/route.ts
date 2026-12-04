import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { publicCertificationsFor } from "@/lib/certifications-server";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ username: string }> };

/** Titoli verificati pubblici di un utente (senza numero di albo). */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const { username } = await ctx.params;
  return NextResponse.json({ certifications: publicCertificationsFor(username.trim().toLowerCase().slice(0, 254)) });
}
