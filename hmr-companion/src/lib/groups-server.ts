import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  canGroup,
  canRemoveTarget,
  extractMentions,
  inviteExpiry,
  inviteLinkState,
  isPlausibleInviteToken,
  type GroupJoinMode,
  type GroupRole,
  type GroupVisibility,
} from "@/lib/groups-pure";
import { addNotification } from "@/lib/notifications";
import { hiddenUsers, isBlockedPair, migrateModeration } from "@/lib/social-moderation";
import { isRateLimited } from "@/lib/social-pure";

/**
 * Estensioni dei gruppi: visibilità/ingresso, link d'invito, richieste, non letti, silenzia,
 * ritrovo delle uscite, modifica messaggi. Tutte le funzioni prendono `db` (testabili in memoria).
 */

const migrated = new WeakSet<Database.Database>();

export function migrateGroups(db: Database.Database): void {
  if (migrated.has(db)) return;
  migrateModeration(db);
  const cols = (table: string) => new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  const gc = cols("groups");
  if (!gc.has("visibility")) db.exec(`ALTER TABLE groups ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'`);
  if (!gc.has("join_mode")) db.exec(`ALTER TABLE groups ADD COLUMN join_mode TEXT NOT NULL DEFAULT 'invite'`);
  const mc = cols("group_messages");
  if (!mc.has("edited_at")) db.exec(`ALTER TABLE group_messages ADD COLUMN edited_at INTEGER`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS group_invite_links (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_group_invite_links_group ON group_invite_links(group_id);

    CREATE TABLE IF NOT EXISTS group_join_requests (
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, username)
    );

    CREATE TABLE IF NOT EXISTS group_reads (
      username TEXT NOT NULL,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      last_read_at INTEGER NOT NULL,
      PRIMARY KEY (username, group_id)
    );

    CREATE TABLE IF NOT EXISTS group_prefs (
      username TEXT NOT NULL,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      muted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (username, group_id)
    );

    CREATE TABLE IF NOT EXISTS group_outing_meta (
      outing_id TEXT PRIMARY KEY REFERENCES outings(id) ON DELETE CASCADE,
      meeting_point TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  migrated.add(db);
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

const norm = (u: string) => u.trim().toLowerCase();

/** Una traccia si collega a un gruppo solo se è propria o pubblica (altrimenti ne trapelerebbero i metadati ai membri). */
export function canLinkRoute(route: { owner: string; visibility: string }, username: string): boolean {
  return route.visibility === "public" || route.owner === norm(username);
}

// --- rate limit in memoria --------------------------------------------------

const hits = new Map<string, number[]>();

/** Vero se l'azione è consentita (e la registra). */
export function allowAction(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (isRateLimited(recent, now, max, windowMs)) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return true;
}

// --- helpers ----------------------------------------------------------------

export function roleOf(db: Database.Database, groupId: string, username: string): GroupRole | null {
  const r = db.prepare(`SELECT role FROM group_members WHERE group_id = ? AND username = ?`).get(groupId, norm(username)) as { role: GroupRole } | undefined;
  return r?.role ?? null;
}

export type GroupExt = { visibility: GroupVisibility; join_mode: GroupJoinMode };

export function getGroupExt(db: Database.Database, groupId: string): GroupExt | null {
  migrateGroups(db);
  return (db.prepare(`SELECT visibility, join_mode FROM groups WHERE id = ?`).get(groupId) as GroupExt | undefined) ?? null;
}

export function setGroupSettings(db: Database.Database, groupId: string, patch: Partial<GroupExt>): void {
  migrateGroups(db);
  const cur = getGroupExt(db, groupId);
  if (!cur) return;
  const visibility = patch.visibility ?? cur.visibility;
  // un gruppo privato è sempre "solo su invito"
  const join_mode = visibility === "private" ? "invite" : (patch.join_mode ?? cur.join_mode);
  db.prepare(`UPDATE groups SET visibility = ?, join_mode = ?, updated_at = ? WHERE id = ?`).run(visibility, join_mode, Date.now(), groupId);
}

function adminsOf(db: Database.Database, groupId: string): string[] {
  return (db.prepare(`SELECT username FROM group_members WHERE group_id = ? AND role IN ('owner','admin')`).all(groupId) as { username: string }[]).map((r) => r.username);
}

/** Chi è bloccato (in una delle due direzioni) da owner/admin non entra: vale per link, richieste e ingresso libero. */
export function isBlockedFromGroup(db: Database.Database, groupId: string, username: string): boolean {
  migrateGroups(db);
  const u = norm(username);
  return adminsOf(db, groupId).some((a) => isBlockedPair(db, a, u));
}

function addMember(db: Database.Database, groupId: string, username: string, role: GroupRole, now: number): boolean {
  const res = db.prepare(`INSERT OR IGNORE INTO group_members (group_id, username, role, joined_at) VALUES (?, ?, ?, ?)`).run(groupId, norm(username), role, now);
  return res.changes > 0;
}

// --- ruoli ------------------------------------------------------------------

export function setMemberRole(db: Database.Database, groupId: string, actor: string, target: string, role: "admin" | "member", now = Date.now()): Result {
  migrateGroups(db);
  const a = roleOf(db, groupId, actor);
  if (!a) return fail(403, "Permesso negato");
  const t = norm(target);
  const cur = roleOf(db, groupId, t);
  if (!cur) return fail(404, "Membro non trovato");
  if (cur === "owner") return fail(400, "Il proprietario non cambia ruolo: trasferisci la proprietà");
  if (!canGroup(a, role === "admin" ? "promote_admin" : "demote_admin")) return fail(403, "Solo il proprietario può cambiare i ruoli");
  if (cur === role) return { ok: true };
  db.prepare(`UPDATE group_members SET role = ? WHERE group_id = ? AND username = ?`).run(role, groupId, t);
  const g = db.prepare(`SELECT name FROM groups WHERE id = ?`).get(groupId) as { name: string } | undefined;
  addNotification(db, {
    username: t,
    kind: "group_role",
    title: role === "admin" ? `Sei diventato admin di "${g?.name ?? "gruppo"}"` : `Non sei più admin di "${g?.name ?? "gruppo"}"`,
    href: `/v2/groups/${groupId}`,
    dedupKey: `group_role:${groupId}:${t}:${role}:${now}`,
    actor: norm(actor),
    now,
  });
  return { ok: true };
}

export function transferOwnership(db: Database.Database, groupId: string, actor: string, target: string, now = Date.now()): Result {
  migrateGroups(db);
  const a = norm(actor);
  const t = norm(target);
  if (!canGroup(roleOf(db, groupId, a), "transfer_ownership")) return fail(403, "Solo il proprietario può trasferire la proprietà");
  if (a === t) return fail(400, "Sei già il proprietario");
  if (!roleOf(db, groupId, t)) return fail(404, "Il nuovo proprietario deve essere un membro");
  if (isBlockedPair(db, a, t)) return fail(404, "Membro non trovato");
  db.transaction(() => {
    db.prepare(`UPDATE group_members SET role = 'admin' WHERE group_id = ? AND username = ?`).run(groupId, a);
    db.prepare(`UPDATE group_members SET role = 'owner' WHERE group_id = ? AND username = ?`).run(groupId, t);
    db.prepare(`UPDATE groups SET created_by = ?, updated_at = ? WHERE id = ?`).run(t, now, groupId);
  })();
  const g = db.prepare(`SELECT name FROM groups WHERE id = ?`).get(groupId) as { name: string } | undefined;
  addNotification(db, {
    username: t,
    kind: "group_role",
    title: `Sei il nuovo proprietario di "${g?.name ?? "gruppo"}"`,
    body: `@${a} ti ha trasferito la proprietà.`,
    href: `/v2/groups/${groupId}`,
    dedupKey: `group_role:${groupId}:${t}:owner:${now}`,
    actor: a,
    now,
  });
  return { ok: true };
}

/** Rimozione di un membro da parte di owner/admin, oppure uscita volontaria (actor === target). */
export function removeMember(db: Database.Database, groupId: string, actor: string, target: string): Result {
  migrateGroups(db);
  const a = norm(actor);
  const t = norm(target);
  // un non membro non deve poter sondare chi è nel gruppo
  if (!roleOf(db, groupId, a)) return fail(403, "Permesso negato");
  const tr = roleOf(db, groupId, t);
  if (!tr) return fail(404, "Membro non trovato");
  if (a === t) {
    if (!canGroup(tr, "leave")) return fail(400, "Il proprietario non può uscire: trasferisci la proprietà o elimina il gruppo");
  } else if (!canRemoveTarget(roleOf(db, groupId, a), tr)) {
    return fail(tr === "owner" ? 400 : 403, tr === "owner" ? "Non puoi rimuovere il proprietario" : "Permesso negato");
  }
  db.prepare(`DELETE FROM group_members WHERE group_id = ? AND username = ?`).run(groupId, t);
  db.prepare(`DELETE FROM group_reads WHERE group_id = ? AND username = ?`).run(groupId, t);
  db.prepare(`DELETE FROM group_prefs WHERE group_id = ? AND username = ?`).run(groupId, t);
  return { ok: true };
}

// --- link d'invito ----------------------------------------------------------

export function hashInviteToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export type InviteLinkRow = { id: string; group_id: string; created_by: string; created_at: number; expires_at: number; revoked_at: number | null };

export const MAX_ACTIVE_LINKS = 10;

/** Crea un link: il token in chiaro si restituisce una sola volta, nel db resta solo l'hash. */
export function createInviteLink(db: Database.Database, groupId: string, by: string, now = Date.now(), days?: number): Result<{ token: string; id: string; expires_at: number }> {
  migrateGroups(db);
  if (!canGroup(roleOf(db, groupId, by), "manage_links")) return fail(403, "Permesso negato");
  const active = listInviteLinks(db, groupId, now).filter((l) => inviteLinkState(l, now) === "active").length;
  if (active >= MAX_ACTIVE_LINKS) return fail(409, "Troppi link attivi: revocane qualcuno");
  const token = crypto.randomBytes(24).toString("base64url");
  const id = crypto.randomUUID();
  const expires_at = inviteExpiry(now, days);
  db.prepare(`INSERT INTO group_invite_links (id, group_id, token_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`).run(id, groupId, hashInviteToken(token), norm(by), now, expires_at);
  return { ok: true, token, id, expires_at };
}

export function listInviteLinks(db: Database.Database, groupId: string, now = Date.now()): InviteLinkRow[] {
  migrateGroups(db);
  return (
    db.prepare(`SELECT id, group_id, created_by, created_at, expires_at, revoked_at FROM group_invite_links WHERE group_id = ? ORDER BY created_at DESC LIMIT 50`).all(groupId) as InviteLinkRow[]
  ).filter((l) => l.revoked_at == null && l.expires_at > now);
}

export function revokeInviteLink(db: Database.Database, groupId: string, by: string, linkId: string, now = Date.now()): Result {
  migrateGroups(db);
  if (!canGroup(roleOf(db, groupId, by), "manage_links")) return fail(403, "Permesso negato");
  const res = db.prepare(`UPDATE group_invite_links SET revoked_at = ? WHERE id = ? AND group_id = ? AND revoked_at IS NULL`).run(now, linkId, groupId);
  return res.changes ? { ok: true } : fail(404, "Link non trovato");
}

export type InvitePreview = { group_id: string; name: string; type: string; description: string; member_count: number; expires_at: number; already_member: boolean };

/** Anteprima di un link valido; null se sconosciuto, scaduto o revocato (stesso messaggio: non si distingue). */
export function resolveInviteToken(db: Database.Database, token: string, now = Date.now(), viewer?: string): InvitePreview | null {
  migrateGroups(db);
  if (!isPlausibleInviteToken(token)) return null;
  const l = db.prepare(`SELECT * FROM group_invite_links WHERE token_hash = ?`).get(hashInviteToken(token)) as (InviteLinkRow & { token_hash: string }) | undefined;
  if (!l || inviteLinkState(l, now) !== "active") return null;
  if (viewer && isBlockedFromGroup(db, l.group_id, viewer)) return null;
  const g = db.prepare(`SELECT id, name, type, description FROM groups WHERE id = ?`).get(l.group_id) as { id: string; name: string; type: string; description: string } | undefined;
  if (!g) return null;
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?`).get(g.id) as { n: number }).n;
  return { group_id: g.id, name: g.name, type: g.type, description: g.description, member_count: n, expires_at: l.expires_at, already_member: viewer ? !!roleOf(db, g.id, viewer) : false };
}

export function joinViaToken(db: Database.Database, token: string, username: string, now = Date.now()): Result<{ group_id: string }> {
  const p = resolveInviteToken(db, token, now, username);
  if (!p) return fail(404, "Link non valido o scaduto");
  if (p.already_member) return { ok: true, group_id: p.group_id };
  if (isBlockedFromGroup(db, p.group_id, username)) return fail(404, "Link non valido o scaduto");
  addMember(db, p.group_id, username, "member", now);
  db.prepare(`UPDATE group_invites SET status = 'accepted', updated_at = ? WHERE group_id = ? AND username = ?`).run(now, p.group_id, norm(username));
  db.prepare(`UPDATE group_join_requests SET status = 'approved', updated_at = ? WHERE group_id = ? AND username = ? AND status = 'pending'`).run(now, p.group_id, norm(username));
  return { ok: true, group_id: p.group_id };
}

// --- scoperta e richieste ---------------------------------------------------

export type DiscoverRow = {
  id: string;
  name: string;
  type: string;
  description: string;
  join_mode: GroupJoinMode;
  member_count: number;
  my_status: "member" | "requested" | "none";
};

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function listPublicGroups(db: Database.Database, viewer: string, opts: { q?: string; type?: string; limit?: number } = {}): DiscoverRow[] {
  migrateGroups(db);
  const v = norm(viewer);
  const limit = Math.min(Math.max(opts.limit ?? 40, 1), 100);
  const where = [`g.visibility = 'public'`];
  const params: Record<string, unknown> = { v, limit };
  const q = (opts.q ?? "").trim().slice(0, 60);
  if (q) {
    where.push(`g.name LIKE @q ESCAPE '\\'`);
    params.q = `%${escapeLike(q)}%`;
  }
  if (opts.type && ["friends", "club", "trip", "custom"].includes(opts.type)) {
    where.push(`g.type = @type`);
    params.type = opts.type;
  }
  const rows = db
    .prepare(
      `SELECT g.id, g.name, g.type, g.description, g.join_mode,
         (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS member_count,
         CASE WHEN EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.username = @v) THEN 'member'
              WHEN EXISTS (SELECT 1 FROM group_join_requests r WHERE r.group_id = g.id AND r.username = @v AND r.status = 'pending') THEN 'requested'
              ELSE 'none' END AS my_status
       FROM groups g WHERE ${where.join(" AND ")} ORDER BY member_count DESC, g.name LIMIT @limit`,
    )
    .all(params) as DiscoverRow[];
  return rows.filter((r) => r.my_status === "member" || !isBlockedFromGroup(db, r.id, v));
}

/** Ingresso in un gruppo pubblico: libero entra subito, su richiesta crea la richiesta e avvisa gli admin. */
export function requestJoin(db: Database.Database, groupId: string, username: string, message: string, now = Date.now()): Result<{ joined: boolean; requested: boolean }> {
  migrateGroups(db);
  const u = norm(username);
  const ext = getGroupExt(db, groupId);
  if (!ext || ext.visibility !== "public") return fail(404, "Gruppo non trovato");
  if (roleOf(db, groupId, u)) return fail(409, "Sei già membro");
  if (isBlockedFromGroup(db, groupId, u)) return fail(404, "Gruppo non trovato");
  if (ext.join_mode === "invite") return fail(403, "Questo gruppo è solo su invito");
  if (ext.join_mode === "open") {
    addMember(db, groupId, u, "member", now);
    return { ok: true, joined: true, requested: false };
  }
  const msg = message.trim().slice(0, 300);
  db.prepare(
    `INSERT INTO group_join_requests (group_id, username, message, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)
     ON CONFLICT(group_id, username) DO UPDATE SET message = excluded.message, status = 'pending', updated_at = excluded.updated_at`,
  ).run(groupId, u, msg, now, now);
  const g = db.prepare(`SELECT name FROM groups WHERE id = ?`).get(groupId) as { name: string };
  for (const a of adminsOf(db, groupId)) {
    addNotification(db, {
      username: a,
      kind: "group_join_request",
      title: `@${u} chiede di entrare in "${g.name}"`,
      body: msg,
      href: `/v2/groups/${groupId}`,
      dedupKey: `group_join_request:${groupId}:${u}:${Math.floor(now / 3_600_000)}`,
      actor: u,
      now,
    });
  }
  return { ok: true, joined: false, requested: true };
}

export type JoinRequestRow = { username: string; message: string; created_at: number };

export function listJoinRequests(db: Database.Database, groupId: string): JoinRequestRow[] {
  migrateGroups(db);
  return db.prepare(`SELECT username, message, created_at FROM group_join_requests WHERE group_id = ? AND status = 'pending' ORDER BY created_at`).all(groupId) as JoinRequestRow[];
}

export function resolveJoinRequest(db: Database.Database, groupId: string, actor: string, username: string, approve: boolean, now = Date.now()): Result {
  migrateGroups(db);
  if (!canGroup(roleOf(db, groupId, actor), "approve_requests")) return fail(403, "Permesso negato");
  const u = norm(username);
  const req = db.prepare(`SELECT 1 FROM group_join_requests WHERE group_id = ? AND username = ? AND status = 'pending'`).get(groupId, u);
  if (!req) return fail(404, "Richiesta non trovata");
  if (approve && isBlockedFromGroup(db, groupId, u)) return fail(409, "Non puoi approvare questa richiesta");
  db.prepare(`UPDATE group_join_requests SET status = ?, updated_at = ? WHERE group_id = ? AND username = ?`).run(approve ? "approved" : "rejected", now, groupId, u);
  if (approve) {
    addMember(db, groupId, u, "member", now);
    const g = db.prepare(`SELECT name FROM groups WHERE id = ?`).get(groupId) as { name: string };
    addNotification(db, {
      username: u,
      kind: "group_join_approved",
      title: `Richiesta approvata: ora sei in "${g.name}"`,
      href: `/v2/groups/${groupId}`,
      dedupKey: `group_join_approved:${groupId}:${u}:${now}`,
      actor: norm(actor),
      now,
    });
  }
  return { ok: true };
}

// --- non letti e silenzia ---------------------------------------------------

export function markGroupRead(db: Database.Database, groupId: string, username: string, now = Date.now()): void {
  migrateGroups(db);
  db.prepare(
    `INSERT INTO group_reads (username, group_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(username, group_id) DO UPDATE SET last_read_at = MAX(last_read_at, excluded.last_read_at)`,
  ).run(norm(username), groupId, now);
}

/** Messaggi non letti per gruppo (esclusi i propri e quelli di utenti bloccati). Mai letto = dall'ingresso nel gruppo. */
export function unreadCounts(db: Database.Database, username: string): Record<string, number> {
  migrateGroups(db);
  const u = norm(username);
  const hidden = hiddenUsers(db, u);
  const rows = db
    .prepare(
      `SELECT m.group_id AS gid, m.from_user AS from_user, COUNT(*) AS n
       FROM group_members gm
       JOIN group_messages m ON m.group_id = gm.group_id
       LEFT JOIN group_reads r ON r.group_id = gm.group_id AND r.username = gm.username
       WHERE gm.username = @u AND m.from_user != @u AND m.created_at > COALESCE(r.last_read_at, gm.joined_at)
       GROUP BY m.group_id, m.from_user`,
    )
    .all({ u }) as { gid: string; from_user: string; n: number }[];
  const hide = new Set(hidden);
  const out: Record<string, number> = {};
  for (const r of rows) if (!hide.has(r.from_user)) out[r.gid] = (out[r.gid] ?? 0) + r.n;
  return out;
}

export function setMuted(db: Database.Database, groupId: string, username: string, muted: boolean): void {
  migrateGroups(db);
  db.prepare(
    `INSERT INTO group_prefs (username, group_id, muted) VALUES (?, ?, ?)
     ON CONFLICT(username, group_id) DO UPDATE SET muted = excluded.muted`,
  ).run(norm(username), groupId, muted ? 1 : 0);
}

export function mutedGroups(db: Database.Database, username: string): Set<string> {
  migrateGroups(db);
  return new Set((db.prepare(`SELECT group_id FROM group_prefs WHERE username = ? AND muted = 1`).all(norm(username)) as { group_id: string }[]).map((r) => r.group_id));
}

export function isMuted(db: Database.Database, groupId: string, username: string): boolean {
  migrateGroups(db);
  return !!db.prepare(`SELECT 1 FROM group_prefs WHERE username = ? AND group_id = ? AND muted = 1`).get(norm(username), groupId);
}

// --- messaggi ---------------------------------------------------------------

/** Notifica le @menzioni dei membri (non il mittente, non chi ha silenziato, non i bloccati). Restituisce chi è stato avvisato. */
export function notifyMentions(db: Database.Database, group: { id: string; name: string }, sender: string, text: string, messageId: string, now = Date.now()): string[] {
  migrateGroups(db);
  const s = norm(sender);
  const notified: string[] = [];
  for (const u of extractMentions(text)) {
    if (u === s || !roleOf(db, group.id, u)) continue;
    if (isMuted(db, group.id, u) || isBlockedPair(db, s, u)) continue;
    addNotification(db, {
      username: u,
      kind: "group_mention",
      title: `@${s} ti ha menzionato in "${group.name}"`,
      body: text.length > 140 ? `${text.slice(0, 137)}…` : text,
      href: `/v2/groups/${group.id}`,
      dedupKey: `group_mention:${messageId}:${u}`,
      actor: s,
      now,
    });
    notified.push(u);
  }
  return notified;
}

export function editMessage(db: Database.Database, groupId: string, messageId: string, username: string, body: string, now = Date.now()): Result<{ edited_at: number }> {
  migrateGroups(db);
  const m = db.prepare(`SELECT from_user FROM group_messages WHERE id = ? AND group_id = ?`).get(messageId, groupId) as { from_user: string } | undefined;
  if (!m) return fail(404, "Messaggio non trovato");
  if (m.from_user !== norm(username)) return fail(403, "Puoi modificare solo i tuoi messaggi");
  db.prepare(`UPDATE group_messages SET body = ?, edited_at = ? WHERE id = ?`).run(body, now, messageId);
  return { ok: true, edited_at: now };
}

export function deleteMessage(db: Database.Database, groupId: string, messageId: string, username: string): Result {
  migrateGroups(db);
  const m = db.prepare(`SELECT from_user FROM group_messages WHERE id = ? AND group_id = ?`).get(messageId, groupId) as { from_user: string } | undefined;
  if (!m) return fail(404, "Messaggio non trovato");
  const own = m.from_user === norm(username);
  if (!own && !canGroup(roleOf(db, groupId, username), "delete_any_message")) return fail(403, "Permesso negato");
  db.prepare(`DELETE FROM group_messages WHERE id = ?`).run(messageId);
  return { ok: true };
}

// --- ritrovo delle uscite ---------------------------------------------------

export function getMeetingPoints(db: Database.Database, groupId: string): Record<string, string> {
  migrateGroups(db);
  const rows = db
    .prepare(`SELECT og.outing_id AS id, mt.meeting_point AS mp FROM outing_groups og JOIN group_outing_meta mt ON mt.outing_id = og.outing_id WHERE og.group_id = ?`)
    .all(groupId) as { id: string; mp: string }[];
  const out: Record<string, string> = {};
  for (const r of rows) if (r.mp) out[r.id] = r.mp;
  return out;
}

/** Il ritrovo lo imposta chi ha creato la gita o un admin del gruppo. */
export function setMeetingPoint(db: Database.Database, groupId: string, outingId: string, username: string, meeting: string, now = Date.now()): Result {
  migrateGroups(db);
  const o = db
    .prepare(`SELECT o.owner AS owner FROM outings o JOIN outing_groups og ON og.outing_id = o.id WHERE o.id = ? AND og.group_id = ?`)
    .get(outingId, groupId) as { owner: string } | undefined;
  if (!o) return fail(404, "Gita non trovata");
  const u = norm(username);
  if (o.owner !== u && !canGroup(roleOf(db, groupId, u), "set_meeting_point")) return fail(403, "Solo chi ha creato la gita o un admin può impostare il ritrovo");
  const mp = meeting.trim().slice(0, 160);
  db.prepare(
    `INSERT INTO group_outing_meta (outing_id, meeting_point, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(outing_id) DO UPDATE SET meeting_point = excluded.meeting_point, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(outingId, mp, u, now);
  return { ok: true };
}
