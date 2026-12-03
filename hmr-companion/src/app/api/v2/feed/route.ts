import { NextResponse } from "next/server";
import { buildFeed } from "@/lib/feed/feed";
import { authed, feedDeps } from "@/lib/feed/server";
import { isFeedFilter } from "@/lib/feed/types";

export const runtime = "nodejs";

/** GET ?filter=all|following|me&sport=&cursor=&limit= → pagina del feed, più recenti prima. */
export async function GET(req: Request) {
  const a = await authed();
  if (a instanceof NextResponse) return a;
  const url = new URL(req.url);
  const rawFilter = url.searchParams.get("filter") ?? "all";
  const filter = isFeedFilter(rawFilter) ? rawFilter : "all";
  const limit = Number(url.searchParams.get("limit") ?? "");
  const page = buildFeed(
    a.db,
    {
      viewer: a.viewer,
      filter,
      sport: url.searchParams.get("sport") ?? "",
      cursor: url.searchParams.get("cursor"),
      limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
    },
    feedDeps,
  );
  return NextResponse.json(page);
}
