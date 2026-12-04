import { NextResponse } from "next/server";
import { suggestPeople } from "@/lib/feed/feed";
import { authed, feedDeps } from "@/lib/feed/server";

export const runtime = "nodejs";

/** GET → persone da seguire, ricavate da attività pubbliche recenti. */
export async function GET() {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  return NextResponse.json({ people: suggestPeople(a.db, a.viewer, feedDeps) });
}
