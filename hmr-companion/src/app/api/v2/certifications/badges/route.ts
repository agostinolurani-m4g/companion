import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { MAX_BADGE_USERNAMES } from "@/lib/certifications";
import { badgesForUsernames } from "@/lib/certifications-server";

export const runtime = "nodejs";

/** GET ?u=a,b,c (max 100) -> { badges: { username: CertBadgeInfo[] } }, solo titoli approvati e validi. */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const raw = new URL(req.url).searchParams.get("u") ?? "";
  const names = raw.split(",").map((s) => s.trim().toLowerCase()).filter((s) => s && s.length <= 254);
  if (names.length > MAX_BADGE_USERNAMES) return NextResponse.json({ error: `Massimo ${MAX_BADGE_USERNAMES} utenti` }, { status: 400 });
  return NextResponse.json({ badges: badgesForUsernames(names) }, { headers: { "Cache-Control": "private, max-age=60" } });
}
