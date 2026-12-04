import { NextResponse } from "next/server";
import { requireV2Beta } from "@/lib/auth";
import {
  deleteGroup,
  getDb,
  getGroup,
  getGroupMember,
  getUserRoute,
  isGroupOwner,
  updateGroup,
  type GroupType,
} from "@/lib/db";
import { parseJoinMode, parseVisibility } from "@/lib/groups-pure";
import { canLinkRoute, getGroupExt, isMuted, migrateGroups, setGroupSettings } from "@/lib/groups-server";
import { serializeGroupSummary } from "@/lib/social-serialize";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const VALID_TYPES = new Set<GroupType>(["friends", "club", "trip", "custom"]);

export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const { id } = await ctx.params;
  const group = getGroup(id);
  if (!group) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });

  const member = getGroupMember(id, auth.email);
  if (!member) return NextResponse.json({ error: "Non sei membro di questo gruppo" }, { status: 403 });

  const db = getDb();
  migrateGroups(db);
  return NextResponse.json({
    group: { ...serializeGroupSummary(group, auth.email), ...getGroupExt(db, id) },
    my_role: member.role,
    muted: isMuted(db, id, auth.email),
  });
}

type PatchBody = {
  name?: string;
  type?: GroupType;
  description?: string;
  route_id?: string | null;
  visibility?: string;
  join_mode?: string;
};

export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const { id } = await ctx.params;
  const group = getGroup(id);
  if (!group) return NextResponse.json({ error: "Gruppo non trovato" }, { status: 404 });
  if (!isGroupOwner(id, auth.email)) {
    return NextResponse.json({ error: "Solo il proprietario può modificare il gruppo" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as PatchBody;
  if (
    (body.name !== undefined && typeof body.name !== "string") ||
    (body.description !== undefined && typeof body.description !== "string") ||
    (body.route_id !== undefined && body.route_id !== null && typeof body.route_id !== "string")
  ) {
    return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 });
  }
  if (body.type && !VALID_TYPES.has(body.type)) {
    return NextResponse.json({ error: "Tipo non valido" }, { status: 400 });
  }
  if (body.route_id) {
    const route = getUserRoute(body.route_id);
    if (!route || !canLinkRoute(route, auth.email)) return NextResponse.json({ error: "Percorso non trovato" }, { status: 404 });
  }
  if (body.name !== undefined && (!body.name.trim() || body.name.trim().length > 80)) {
    return NextResponse.json({ error: "Nome non valido (1-80 caratteri)" }, { status: 400 });
  }
  if ((body.description ?? "").length > 500) {
    return NextResponse.json({ error: "Descrizione troppo lunga (max 500 caratteri)" }, { status: 400 });
  }
  const visibility = body.visibility !== undefined ? parseVisibility(body.visibility) : undefined;
  const joinMode = body.join_mode !== undefined ? parseJoinMode(body.join_mode) : undefined;
  if (visibility === null || joinMode === null) {
    return NextResponse.json({ error: "Impostazione non valida" }, { status: 400 });
  }

  updateGroup(id, {
    name: body.name?.trim(),
    type: body.type,
    description: body.description?.trim(),
    route_id: body.route_id,
    updated_at: Date.now(),
  });

  const db = getDb();
  migrateGroups(db);
  if (visibility || joinMode) {
    setGroupSettings(db, id, { ...(visibility ? { visibility } : {}), ...(joinMode ? { join_mode: joinMode } : {}) });
  }

  const updated = getGroup(id)!;
  return NextResponse.json({ group: { ...serializeGroupSummary(updated, auth.email), ...getGroupExt(db, id) } });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  const { id } = await ctx.params;
  if (!isGroupOwner(id, auth.email)) {
    return NextResponse.json({ error: "Solo il proprietario può eliminare il gruppo" }, { status: 403 });
  }

  deleteGroup(id);
  return NextResponse.json({ ok: true });
}
