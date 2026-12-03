import { NextResponse } from "next/server";
import { normalizeUsername, requireV2Beta } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { personLabel } from "@/lib/segments/serialize";
import { avatarUrl } from "@/lib/social-labels";
import type Database from "better-sqlite3";
import type { FeedDeps } from "./feed";
import { canViewItem, getItemMeta, type ItemMeta, type ItemRef } from "./store";
import { isFeedItemType } from "./types";

/** Aiuti condivisi dalle route /api/v2/feed, /kudos, /comments (solo server). */

export const feedDeps: FeedDeps = {
  label: personLabel,
  photoUrl: avatarUrl,
};

export function displayName(username: string): string {
  return personLabel(username).display_name;
}

export type Authed = { viewer: string; db: Database.Database };

export async function authed(): Promise<Authed | NextResponse> {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });
  return { viewer: normalizeUsername(auth.email), db: getDb() };
}

/** Legge e valida (tipo, id) e verifica che il visitatore possa vedere l'elemento. */
export function resolveItem(
  a: Authed,
  rawType: unknown,
  rawId: unknown,
): { ref: ItemRef; meta: ItemMeta } | NextResponse {
  if (!isFeedItemType(rawType) || typeof rawId !== "string" || !rawId.trim() || rawId.length > 80) {
    return NextResponse.json({ error: "Elemento non valido" }, { status: 400 });
  }
  const ref: ItemRef = { type: rawType, id: rawId.trim() };
  const meta = getItemMeta(a.db, ref.type, ref.id);
  if (!meta) return NextResponse.json({ error: "Elemento non trovato" }, { status: 404 });
  // Se non lo può vedere, rispondiamo come se non esistesse.
  if (!canViewItem(a.db, ref.type, ref.id, a.viewer)) {
    return NextResponse.json({ error: "Elemento non trovato" }, { status: 404 });
  }
  return { ref, meta };
}
