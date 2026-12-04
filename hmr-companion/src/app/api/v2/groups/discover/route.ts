import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listPublicGroups } from "@/lib/groups-server";
import { GROUP_TYPE_LABELS } from "@/lib/social-labels";

export const runtime = "nodejs";

/** GET ?q=&type= → gruppi pubblici da scoprire. */
export async function GET(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const rows = listPublicGroups(getDb(), auth.email, { q: sp.get("q") ?? "", type: sp.get("type") ?? "" });
  return NextResponse.json({
    groups: rows.map((g) => ({ ...g, type_label: GROUP_TYPE_LABELS[g.type as keyof typeof GROUP_TYPE_LABELS] ?? g.type })),
  });
}
