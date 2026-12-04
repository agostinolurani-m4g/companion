import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { isKnownHmrUser, requireV2Beta } from "@/lib/auth";
import {
  addGroupMember,
  getDb,
  getUserRoute,
  insertGroup,
  listGroupsForUser,
  type GroupType,
} from "@/lib/db";
import { parseJoinMode, parseVisibility } from "@/lib/groups-pure";
import { isBlockedPair } from "@/lib/social-moderation";
import { allowAction, canLinkRoute, getGroupExt, migrateGroups, mutedGroups, setGroupSettings, unreadCounts } from "@/lib/groups-server";
import { serializeGroupSummary } from "@/lib/social-serialize";

export const runtime = "nodejs";

const VALID_TYPES = new Set<GroupType>(["friends", "club", "trip", "custom"]);

export async function GET() {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const db = getDb();
  migrateGroups(db);
  const unread = unreadCounts(db, auth.email);
  const muted = mutedGroups(db, auth.email);
  const groups = listGroupsForUser(auth.email).map((g) => ({
    ...serializeGroupSummary(g, auth.email),
    ...getGroupExt(db, g.id),
    unread: unread[g.id] ?? 0,
    muted: muted.has(g.id),
  }));
  return NextResponse.json({ groups });
}

type PostBody = {
  name?: string;
  type?: GroupType;
  description?: string;
  route_id?: string | null;
  members?: string[];
  visibility?: string;
  join_mode?: string;
};

export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as PostBody;
  if (
    (body.name !== undefined && typeof body.name !== "string") ||
    (body.description !== undefined && typeof body.description !== "string") ||
    (body.members !== undefined && !Array.isArray(body.members))
  ) {
    return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 });
  }
  const name = (body.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "Nome gruppo richiesto" }, { status: 400 });
  if (name.length > 80) return NextResponse.json({ error: "Nome troppo lungo (max 80 caratteri)" }, { status: 400 });
  if ((body.description ?? "").length > 500) {
    return NextResponse.json({ error: "Descrizione troppo lunga (max 500 caratteri)" }, { status: 400 });
  }
  if (!allowAction(`group-create:${auth.email}`, 10, 3_600_000)) {
    return NextResponse.json({ error: "Hai creato troppi gruppi, riprova più tardi" }, { status: 429 });
  }

  const type = body.type ?? "friends";
  if (!VALID_TYPES.has(type)) {
    return NextResponse.json({ error: "Tipo gruppo non valido" }, { status: 400 });
  }

  if (body.route_id) {
    const route = getUserRoute(body.route_id);
    if (!route || !canLinkRoute(route, auth.email)) return NextResponse.json({ error: "Percorso non trovato" }, { status: 404 });
  }

  const now = Date.now();
  const id = crypto.randomUUID();
  insertGroup({
    id,
    name,
    type,
    description: (body.description ?? "").trim(),
    created_by: auth.email,
    route_id: body.route_id ?? null,
    created_at: now,
    updated_at: now,
  });

  addGroupMember({ group_id: id, username: auth.email, role: "owner", joined_at: now });

  const members = new Set<string>([auth.email]);
  for (const raw of (body.members ?? []).slice(0, 50)) {
    if (typeof raw !== "string") continue;
    const u = raw.trim().toLowerCase();
    if (!u || members.has(u)) continue;
    if (!isKnownHmrUser(u)) continue;
    if (isBlockedPair(getDb(), auth.email, u)) continue;
    addGroupMember({ group_id: id, username: u, role: "member", joined_at: now });
    members.add(u);
  }

  const db = getDb();
  migrateGroups(db);
  const visibility = parseVisibility(body.visibility);
  const joinMode = parseJoinMode(body.join_mode);
  if (visibility || joinMode) {
    setGroupSettings(db, id, { ...(visibility ? { visibility } : {}), ...(joinMode ? { join_mode: joinMode } : {}) });
  }

  const group = listGroupsForUser(auth.email).find((g) => g.id === id)!;
  return NextResponse.json({ group: { ...serializeGroupSummary(group, auth.email), ...getGroupExt(db, id) } }, { status: 201 });
}
