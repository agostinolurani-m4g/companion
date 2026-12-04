import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { migrateNotifications, addNotification } from "@/lib/notifications";
import { isBlockedPair, migrateModeration } from "@/lib/social-moderation";
import { extractMentions, isRateLimited } from "@/lib/social-pure";
import { kudosSummaryText, normalizeCommentBody } from "./pure";
import { COMMENT_MAX_LEN, type FeedItemType } from "./types";

/**
 * Feed sociale: complimenti (kudos) e commenti su gite fatte, highlights e
 * passaggi pubblici sui segmenti. Tutto in SQLite; le funzioni prendono `db` per i test.
 */

export function migrateFeed(db: Database.Database): void {
  migrateNotifications(db);
  migrateModeration(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS kudos (
      item_type TEXT NOT NULL CHECK(item_type IN ('outing','highlight','segment_effort')),
      item_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (item_type, item_id, user_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_kudos_item ON kudos(item_type, item_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_kudos_user ON kudos(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      item_type TEXT NOT NULL CHECK(item_type IN ('outing','highlight','segment_effort')),
      item_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      deleted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_comments_item ON comments(item_type, item_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_comments_user ON comments(user_id, created_at DESC);
  `);
  const cols = db.prepare(`PRAGMA table_info(comments)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === "edited_at")) db.exec(`ALTER TABLE comments ADD COLUMN edited_at INTEGER`);
}

export type ItemRef = { type: FeedItemType; id: string };

/** Proprietario, titolo e link di un elemento (undefined se non esiste). */
export type ItemMeta = { owner: string; title: string; href: string };

export function getItemMeta(db: Database.Database, type: FeedItemType, id: string): ItemMeta | undefined {
  if (type === "outing") {
    const r = db.prepare(`SELECT owner, title FROM outings WHERE id = ?`).get(id) as { owner: string; title: string } | undefined;
    return r ? { owner: r.owner, title: r.title, href: `/v2/gite/${id}` } : undefined;
  }
  if (type === "highlight") {
    const r = db.prepare(`SELECT owner, name FROM highlights WHERE id = ?`).get(id) as { owner: string; name: string } | undefined;
    return r ? { owner: r.owner, title: r.name, href: `/v2/plan?mode=explore` } : undefined;
  }
  const r = db
    .prepare(
      `SELECT e.owner AS owner, s.name AS name, s.id AS segment_id
       FROM segment_efforts e JOIN segments s ON s.id = e.segment_id WHERE e.id = ?`,
    )
    .get(id) as { owner: string; name: string; segment_id: string } | undefined;
  return r ? { owner: r.owner, title: r.name, href: `/v2/segmenti/${r.segment_id}` } : undefined;
}

/**
 * Chi può vedere l'elemento (e quindi dare complimenti / commentare).
 * - gita: solo se fatta, e visibile secondo le regole delle gite (pubblica, proprietario,
 *   partecipante, gruppo condiviso, proprietario del percorso)
 * - highlight: contenuto della community, visibile a tutti gli utenti
 * - passaggio su segmento: solo passaggi consentiti alla community (mai Strava) su segmenti
 *   pubblici, oppure i propri
 */
export function canViewItem(db: Database.Database, type: FeedItemType, id: string, viewer: string): boolean {
  const owner = getItemMeta(db, type, id)?.owner;
  if (owner && isBlockedPair(db, owner, viewer)) return false;
  if (type === "outing") {
    return !!db
      .prepare(
        `SELECT 1 FROM outings o
         WHERE o.id = @id AND o.status = 'done' AND (${OUTING_VISIBLE_SQL})`,
      )
      .get({ id, user: viewer });
  }
  if (type === "highlight") {
    return !!db.prepare(`SELECT 1 FROM highlights WHERE id = ?`).get(id);
  }
  const r = db
    .prepare(
      `SELECT e.owner AS owner, e.public_ok AS public_ok, e.provider AS provider, s.visibility AS visibility
       FROM segment_efforts e JOIN segments s ON s.id = e.segment_id WHERE e.id = ?`,
    )
    .get(id) as { owner: string; public_ok: number; provider: string; visibility: string } | undefined;
  if (!r) return false;
  if (r.owner === viewer) return true;
  return r.public_ok === 1 && r.provider !== "strava" && r.visibility === "public";
}

/** Stessa regola di `canViewOuting` in db.ts, ma su un `db` passato (testabile). */
export const OUTING_VISIBLE_SQL = `
  o.visibility = 'public'
  OR o.owner = @user
  OR EXISTS (SELECT 1 FROM outing_participants p WHERE p.outing_id = o.id AND p.username = @user)
  OR EXISTS (
    SELECT 1 FROM outing_groups og
    INNER JOIN group_members gm ON gm.group_id = og.group_id AND gm.username = @user
    WHERE og.outing_id = o.id
  )
  OR EXISTS (SELECT 1 FROM user_routes r WHERE r.id = o.route_id AND r.owner = @user)
`;

// --- complimenti -----------------------------------------------------------

export type KudosRaw = { count: number; mine: boolean; recent: string[] };

/** Aggiunge o toglie il complimento. `on` forza lo stato; senza `on` alterna. Restituisce lo stato finale. */
export function setKudos(db: Database.Database, ref: ItemRef, user: string, now: number, on?: boolean): boolean {
  const had = !!db.prepare(`SELECT 1 FROM kudos WHERE item_type = ? AND item_id = ? AND user_id = ?`).get(ref.type, ref.id, user);
  const want = on ?? !had;
  if (want && !had) {
    db.prepare(`INSERT OR IGNORE INTO kudos (item_type, item_id, user_id, created_at) VALUES (?, ?, ?, ?)`).run(ref.type, ref.id, user, now);
  } else if (!want && had) {
    db.prepare(`DELETE FROM kudos WHERE item_type = ? AND item_id = ? AND user_id = ?`).run(ref.type, ref.id, user);
  }
  return want;
}

export function listKudos(db: Database.Database, ref: ItemRef, limit = 200): { user: string; created_at: number }[] {
  return db
    .prepare(`SELECT user_id AS user, created_at FROM kudos WHERE item_type = ? AND item_id = ? ORDER BY created_at DESC, user_id LIMIT ?`)
    .all(ref.type, ref.id, limit) as { user: string; created_at: number }[];
}

/** Conteggio, "mio" e ultime 3 persone per un gruppo di elementi (una query per tipo). */
export function kudosFor(db: Database.Database, refs: ItemRef[], viewer: string): Map<string, KudosRaw> {
  const out = new Map<string, KudosRaw>();
  for (const r of refs) out.set(`${r.type}:${r.id}`, { count: 0, mine: false, recent: [] });
  for (const r of refs) {
    const slot = out.get(`${r.type}:${r.id}`)!;
    const rows = db
      .prepare(`SELECT user_id, created_at FROM kudos WHERE item_type = ? AND item_id = ? ORDER BY created_at DESC, user_id`)
      .all(r.type, r.id) as { user_id: string }[];
    slot.count = rows.length;
    slot.mine = rows.some((x) => x.user_id === viewer);
    slot.recent = rows.slice(0, 3).map((x) => x.user_id);
  }
  return out;
}

/**
 * Notifica aggregata al proprietario: una sola riga per elemento, aggiornata
 * ("Marco e altri 3") e rimessa tra le non lette. Nessuna notifica a se stessi.
 * Se i complimenti tornano a zero la notifica sparisce.
 */
export function syncKudosNotification(
  db: Database.Database,
  ref: ItemRef,
  actor: string,
  now: number,
  nameOf: (username: string) => string = (u) => u,
): void {
  const meta = getItemMeta(db, ref.type, ref.id);
  if (!meta || meta.owner === actor) return;
  const dedup = `kudos:${ref.type}:${ref.id}`;
  // Chi ha dato complimenti (escluso il proprietario, che non conta come autore della notifica).
  const givers = listKudos(db, ref).filter((k) => k.user !== meta.owner);
  if (!givers.length) {
    db.prepare(`DELETE FROM user_notifications WHERE username = ? AND dedup_key = ?`).run(meta.owner, dedup);
    return;
  }
  const title = `Complimenti da ${kudosSummaryText(givers.slice(0, 3).map((g) => nameOf(g.user)), givers.length)}`;
  const body = meta.title;
  const upd = db
    .prepare(`UPDATE user_notifications SET title = ?, body = ?, href = ?, created_at = ?, read_at = NULL WHERE username = ? AND dedup_key = ?`)
    .run(title, body, meta.href, now, meta.owner, dedup);
  if (upd.changes === 0) {
    addNotification(db, { username: meta.owner, kind: "kudos", title, body, href: meta.href, dedupKey: dedup, now });
  }
}

// --- commenti --------------------------------------------------------------

export type CommentRow = {
  id: string;
  item_type: FeedItemType;
  item_id: string;
  user_id: string;
  body: string;
  created_at: number;
  edited_at?: number | null;
};

/** Limite anti-spam: max 10 commenti al minuto per utente. */
export const COMMENT_RATE = { max: 10, windowMs: 60_000 };

export type AddCommentResult = { ok: true; comment: CommentRow } | { ok: false; error: string };

export function addComment(db: Database.Database, ref: ItemRef, user: string, rawBody: string, now: number): AddCommentResult {
  const body = normalizeCommentBody(typeof rawBody === "string" ? rawBody : "", COMMENT_MAX_LEN);
  if (!body) return { ok: false, error: "Scrivi qualcosa" };
  if (typeof rawBody === "string" && rawBody.trim().length > COMMENT_MAX_LEN) {
    return { ok: false, error: `Massimo ${COMMENT_MAX_LEN} caratteri` };
  }
  const recent = (
    db.prepare(`SELECT created_at FROM comments WHERE user_id = ? AND created_at > ?`).all(user, now - COMMENT_RATE.windowMs) as { created_at: number }[]
  ).map((r) => r.created_at);
  if (isRateLimited(recent, now, COMMENT_RATE.max, COMMENT_RATE.windowMs)) return { ok: false, error: "Troppi commenti, aspetta un minuto" };
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO comments (id, item_type, item_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
    id,
    ref.type,
    ref.id,
    user,
    body,
    now,
  );
  return { ok: true, comment: { id, item_type: ref.type, item_id: ref.id, user_id: user, body, created_at: now } };
}

/** Commenti non cancellati, in ordine cronologico (il più recente per ultimo). */
export function listComments(db: Database.Database, ref: ItemRef, limit = 500, hidden: string[] = []): CommentRow[] {
  return db
    .prepare(
      `SELECT id, item_type, item_id, user_id, body, created_at, edited_at FROM comments
       WHERE item_type = ? AND item_id = ? AND deleted_at IS NULL
         AND user_id NOT IN (SELECT value FROM json_each(?))
       ORDER BY created_at ASC, id ASC LIMIT ?`,
    )
    .all(ref.type, ref.id, JSON.stringify(hidden), limit) as CommentRow[];
}

export function getComment(db: Database.Database, id: string): (CommentRow & { deleted_at: number | null }) | undefined {
  return db.prepare(`SELECT * FROM comments WHERE id = ?`).get(id) as (CommentRow & { deleted_at: number | null }) | undefined;
}

/** Cancella (soft) se `actor` è l'autore o il proprietario dell'elemento. */
export function deleteComment(db: Database.Database, id: string, actor: string, now: number): "ok" | "notfound" | "forbidden" {
  const c = getComment(db, id);
  if (!c || c.deleted_at) return "notfound";
  const meta = getItemMeta(db, c.item_type, c.item_id);
  if (c.user_id !== actor && meta?.owner !== actor) return "forbidden";
  db.prepare(`UPDATE comments SET deleted_at = ? WHERE id = ?`).run(now, id);
  db.prepare(`DELETE FROM user_notifications WHERE dedup_key = ?`).run(`comment:${id}`);
  return "ok";
}

export function commentCount(db: Database.Database, ref: ItemRef): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM comments WHERE item_type = ? AND item_id = ? AND deleted_at IS NULL`).get(ref.type, ref.id) as {
      n: number;
    }
  ).n;
}

export function notifyComment(
  db: Database.Database,
  ref: ItemRef,
  comment: Pick<CommentRow, "id" | "user_id" | "body">,
  now: number,
  nameOf: (username: string) => string = (u) => u,
): void {
  const meta = getItemMeta(db, ref.type, ref.id);
  if (!meta || meta.owner === comment.user_id) return;
  const snippet = comment.body.length > 90 ? `${comment.body.slice(0, 89)}…` : comment.body;
  addNotification(db, {
    username: meta.owner,
    kind: "comment",
    title: `${nameOf(comment.user_id)} ha commentato "${meta.title}"`,
    body: snippet,
    href: meta.href,
    dedupKey: `comment:${comment.id}`,
    actor: comment.user_id,
    now,
  });
}

/** Modifica il proprio commento (solo l'autore). */
export function editComment(
  db: Database.Database,
  id: string,
  actor: string,
  rawBody: string,
  now: number,
): { ok: true; comment: CommentRow } | { ok: false; error: string; status: number } {
  const c = getComment(db, id);
  if (!c || c.deleted_at) return { ok: false, error: "Commento non trovato", status: 404 };
  if (c.user_id !== actor) return { ok: false, error: "Puoi modificare solo i tuoi commenti", status: 403 };
  const body = normalizeCommentBody(typeof rawBody === "string" ? rawBody : "", COMMENT_MAX_LEN);
  if (!body) return { ok: false, error: "Scrivi qualcosa", status: 400 };
  if (rawBody.trim().length > COMMENT_MAX_LEN) return { ok: false, error: `Massimo ${COMMENT_MAX_LEN} caratteri`, status: 400 };
  db.prepare(`UPDATE comments SET body = ?, edited_at = ? WHERE id = ?`).run(body, now, id);
  return { ok: true, comment: { ...c, body, edited_at: now } };
}

/** Utenti attivi con questi nomi (le menzioni verso nomi inesistenti sono ignorate). */
export function resolveMentionUsers(db: Database.Database, names: string[]): string[] {
  if (!names.length) return [];
  return (
    db
      .prepare(`SELECT username FROM app_users WHERE active = 1 AND username IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(names)) as { username: string }[]
  ).map((r) => r.username);
}

/** Notifica chi è menzionato (@nome) in un commento, se può vedere l'elemento. Il proprietario riceve già la notifica di commento. */
export function notifyMentions(
  db: Database.Database,
  ref: ItemRef,
  comment: Pick<CommentRow, "id" | "user_id" | "body">,
  now: number,
  nameOf: (username: string) => string = (u) => u,
): string[] {
  const meta = getItemMeta(db, ref.type, ref.id);
  if (!meta) return [];
  const targets = resolveMentionUsers(db, extractMentions(comment.body)).filter(
    (u) => u !== comment.user_id && u !== meta.owner && !isBlockedPair(db, comment.user_id, u) && canViewItem(db, ref.type, ref.id, u),
  );
  const snippet = comment.body.length > 90 ? `${comment.body.slice(0, 89)}…` : comment.body;
  for (const u of targets) {
    addNotification(db, {
      username: u,
      kind: "mention",
      title: `${nameOf(comment.user_id)} ti ha menzionato in "${meta.title}"`,
      body: snippet,
      href: meta.href,
      dedupKey: `mention:${comment.id}`,
      actor: comment.user_id,
      now,
    });
  }
  return targets;
}

/** Conteggi commenti e ultimi 3 per molti elementi, in due query (niente N+1). */
export function commentsBatch(
  db: Database.Database,
  refs: ItemRef[],
  hidden: string[] = [],
): Map<string, { count: number; latest: CommentRow[] }> {
  const out = new Map<string, { count: number; latest: CommentRow[] }>();
  for (const r of refs) out.set(`${r.type}:${r.id}`, { count: 0, latest: [] });
  if (!refs.length) return out;
  const keys = JSON.stringify(refs.map((r) => `${r.type}:${r.id}`));
  const hid = JSON.stringify(hidden);
  const counts = db
    .prepare(
      `SELECT item_type || ':' || item_id AS k, COUNT(*) AS n FROM comments
       WHERE deleted_at IS NULL AND user_id NOT IN (SELECT value FROM json_each(?)) AND item_type || ':' || item_id IN (SELECT value FROM json_each(?)) GROUP BY k`,
    )
    .all(hid, keys) as { k: string; n: number }[];
  for (const c of counts) {
    const slot = out.get(c.k);
    if (slot) slot.count = c.n;
  }
  const latest = db
    .prepare(
      `SELECT id, item_type, item_id, user_id, body, created_at, edited_at FROM (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY item_type, item_id ORDER BY created_at DESC, id DESC) AS rn
         FROM comments WHERE deleted_at IS NULL AND user_id NOT IN (SELECT value FROM json_each(?)) AND item_type || ':' || item_id IN (SELECT value FROM json_each(?))
       ) WHERE rn <= 3 ORDER BY created_at ASC, id ASC`,
    )
    .all(hid, keys) as CommentRow[];
  for (const c of latest) out.get(`${c.item_type}:${c.item_id}`)?.latest.push(c);
  return out;
}

/** Kudos per molti elementi in una sola query. */
export function kudosBatch(db: Database.Database, refs: ItemRef[], viewer: string): Map<string, KudosRaw> {
  const out = new Map<string, KudosRaw>();
  for (const r of refs) out.set(`${r.type}:${r.id}`, { count: 0, mine: false, recent: [] });
  if (!refs.length) return out;
  const rows = db
    .prepare(
      `SELECT item_type || ':' || item_id AS k, user_id, created_at FROM kudos
       WHERE item_type || ':' || item_id IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC, user_id`,
    )
    .all(JSON.stringify(refs.map((r) => `${r.type}:${r.id}`))) as { k: string; user_id: string }[];
  for (const r of rows) {
    const slot = out.get(r.k);
    if (!slot) continue;
    slot.count++;
    if (r.user_id === viewer) slot.mine = true;
    if (slot.recent.length < 3) slot.recent.push(r.user_id);
  }
  return out;
}
