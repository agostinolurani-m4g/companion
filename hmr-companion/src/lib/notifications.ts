import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { FEATURES } from "@/lib/features";

/**
 * Notifiche in-app (SQLite). Per ora: segmenti (nuovo record, corona presa/persa).
 * Nessun push: la campanella nella barra le mostra alla prossima apertura.
 */

export type NotificationKind = "segment_pr" | "segment_crown" | "segment_crown_lost" | "kudos" | "comment" | "mention" | "report_confirmed" | "report_resolved" | "group_invite" | "sos" | "sos_ack" | "checkin_due" | "checkin_overdue" | "certification_approved" | "certification_rejected" | "group_mention" | "group_join_request" | "group_join_approved" | "group_role";

export type NotificationRow = {
  id: string;
  username: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string | null;
  created_at: number;
  read_at: number | null;
};

export function migrateNotifications(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_notifications (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      href TEXT,
      dedup_key TEXT,
      created_at INTEGER NOT NULL,
      read_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_user_notifications_user ON user_notifications(username, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_user_notifications_dedup ON user_notifications(username, dedup_key);
    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker TEXT NOT NULL,
      blocked TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker, blocked),
      CHECK (blocker != blocked)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks(blocked);
  `);
  const cols = db.prepare(`PRAGMA table_info(user_notifications)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === "actor")) db.exec(`ALTER TABLE user_notifications ADD COLUMN actor TEXT`);
}

/** Esclude le notifiche generate da utenti bloccati (in entrambe le direzioni). Parametri: username, username, username. */
const NOT_BLOCKED_SQL = `(actor IS NULL OR (
  NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker = ? AND b.blocked = actor)
  AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocked = ? AND b.blocker = actor)))`;

/** Con la funzione segmenti spenta le notifiche di record/corona non vengono create né mostrate. */
const SEGMENT_KINDS_SQL = FEATURES.segments ? "1=1" : "kind NOT IN ('segment_pr','segment_crown','segment_crown_lost')";

export function addNotification(
  db: Database.Database,
  n: { username: string; kind: NotificationKind; title: string; body?: string; href?: string | null; dedupKey?: string; actor?: string; now: number },
): void {
  if (!FEATURES.segments && n.kind.startsWith("segment_")) return;
  db.prepare(
    `INSERT OR IGNORE INTO user_notifications (id, username, kind, title, body, href, dedup_key, actor, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(crypto.randomUUID(), n.username, n.kind, n.title, n.body ?? "", n.href ?? null, n.dedupKey ?? null, n.actor ?? null, n.now);
}

export function listNotifications(db: Database.Database, username: string, limit = 30): NotificationRow[] {
  return db
    .prepare(
      `SELECT id, username, kind, title, body, href, created_at, read_at FROM user_notifications
       WHERE username = ? AND ${SEGMENT_KINDS_SQL} AND ${NOT_BLOCKED_SQL} ORDER BY created_at DESC LIMIT ?`,
    )
    .all(username, username, username, limit) as NotificationRow[];
}

export function unreadCount(db: Database.Database, username: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM user_notifications WHERE username = ? AND read_at IS NULL AND ${SEGMENT_KINDS_SQL} AND ${NOT_BLOCKED_SQL}`).get(username, username, username) as { n: number }).n;
}

export function markNotificationsRead(db: Database.Database, username: string, now: number, ids?: string[]): void {
  if (ids?.length) {
    const st = db.prepare(`UPDATE user_notifications SET read_at = ? WHERE username = ? AND id = ? AND read_at IS NULL`);
    for (const id of ids) st.run(now, username, id);
    return;
  }
  db.prepare(`UPDATE user_notifications SET read_at = ? WHERE username = ? AND read_at IS NULL`).run(now, username);
}
