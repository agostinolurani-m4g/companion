import crypto from "node:crypto";
import type Database from "better-sqlite3";

/** Blocchi tra utenti, segnalazioni di contenuti e partecipazione alle uscite di gruppo (SQLite, additivo). */

export { REPORT_TARGETS, REPORT_REASONS, REPORT_REASON_LABELS, REPORT_NOTE_MAX, RSVP_STATUSES } from "./social-moderation-labels";
export type { ReportTarget, ReportReason, RsvpStatus } from "./social-moderation-labels";
import { REPORT_TARGETS, REPORT_REASONS, REPORT_NOTE_MAX, type ReportTarget, type ReportReason, type RsvpStatus } from "./social-moderation-labels";
export const REPORT_RATE = { max: 10, windowMs: 3_600_000 };


export function migrateModeration(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker TEXT NOT NULL,
      blocked TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker, blocked),
      CHECK (blocker != blocked)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks(blocked);

    CREATE TABLE IF NOT EXISTS content_reports (
      id TEXT PRIMARY KEY,
      reporter TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      target_owner TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      snapshot TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')),
      created_at INTEGER NOT NULL,
      handled_by TEXT,
      handled_at INTEGER,
      action_note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_content_reports_status ON content_reports(status, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_content_reports_dedup ON content_reports(reporter, target_type, target_id);

    CREATE TABLE IF NOT EXISTS outing_rsvp (
      outing_id TEXT NOT NULL REFERENCES outings(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('yes','maybe','no')),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (outing_id, username)
    );
  `);
  const cols = db.prepare(`PRAGMA table_info(user_notifications)`).all() as { name: string }[];
  if (cols.length && !cols.some((c) => c.name === "actor")) db.exec(`ALTER TABLE user_notifications ADD COLUMN actor TEXT`);
}

// --- blocchi ---------------------------------------------------------------

/** Utenti bloccati dal visitatore o che hanno bloccato lui (in entrambe le direzioni). */
export function hiddenUsers(db: Database.Database, viewer: string): string[] {
  return (
    db
      .prepare(
        `SELECT blocked AS u FROM user_blocks WHERE blocker = @v
         UNION SELECT blocker FROM user_blocks WHERE blocked = @v`,
      )
      .all({ v: viewer }) as { u: string }[]
  ).map((r) => r.u);
}

export function isBlockedPair(db: Database.Database, a: string, b: string): boolean {
  if (a === b) return false;
  return !!db
    .prepare(`SELECT 1 FROM user_blocks WHERE (blocker = @a AND blocked = @b) OR (blocker = @b AND blocked = @a) LIMIT 1`)
    .get({ a, b });
}

export function blockUser(db: Database.Database, blocker: string, blocked: string, now: number): boolean {
  if (blocker === blocked) return false;
  db.transaction(() => {
    db.prepare(`INSERT OR IGNORE INTO user_blocks (blocker, blocked, created_at) VALUES (?, ?, ?)`).run(blocker, blocked, now);
    db.prepare(`DELETE FROM user_follows WHERE (follower = @a AND following = @b) OR (follower = @b AND following = @a)`).run({ a: blocker, b: blocked });
    db.prepare(`DELETE FROM user_notifications WHERE (username = @a AND actor = @b) OR (username = @b AND actor = @a)`).run({ a: blocker, b: blocked });
  })();
  return true;
}

export function unblockUser(db: Database.Database, blocker: string, blocked: string): void {
  db.prepare(`DELETE FROM user_blocks WHERE blocker = ? AND blocked = ?`).run(blocker, blocked);
}

export function listBlocked(db: Database.Database, blocker: string): { username: string; created_at: number }[] {
  return db.prepare(`SELECT blocked AS username, created_at FROM user_blocks WHERE blocker = ? ORDER BY created_at DESC`).all(blocker) as {
    username: string;
    created_at: number;
  }[];
}

// --- segnalazioni ------------------------------------------------------------

export type ReportRow = {
  id: string;
  reporter: string;
  target_type: ReportTarget;
  target_id: string;
  target_owner: string;
  reason: ReportReason;
  note: string;
  snapshot: string;
  status: "open" | "resolved" | "dismissed";
  created_at: number;
  handled_by: string | null;
  handled_at: number | null;
  action_note: string;
};

export function isReportTarget(x: unknown): x is ReportTarget {
  return typeof x === "string" && (REPORT_TARGETS as readonly string[]).includes(x);
}
export function isReportReason(x: unknown): x is ReportReason {
  return typeof x === "string" && (REPORT_REASONS as readonly string[]).includes(x);
}

/** Autore e testo di un contenuto segnalabile (undefined se non esiste). */
export function reportTargetInfo(db: Database.Database, type: ReportTarget, id: string): { owner: string; snapshot: string } | undefined {
  if (type === "comment") {
    const r = db.prepare(`SELECT user_id AS owner, body FROM comments WHERE id = ? AND deleted_at IS NULL`).get(id) as { owner: string; body: string } | undefined;
    return r ? { owner: r.owner, snapshot: r.body.slice(0, 500) } : undefined;
  }
  if (type === "group_message") {
    const r = db.prepare(`SELECT from_user AS owner, body FROM group_messages WHERE id = ?`).get(id) as { owner: string; body: string } | undefined;
    return r ? { owner: r.owner, snapshot: r.body.slice(0, 500) } : undefined;
  }
  if (type === "outing") {
    const r = db.prepare(`SELECT owner, title, story FROM outings WHERE id = ?`).get(id) as { owner: string; title: string; story: string } | undefined;
    return r ? { owner: r.owner, snapshot: `${r.title}\n${r.story}`.slice(0, 500) } : undefined;
  }
  const r = db.prepare(`SELECT username FROM app_users WHERE username = ?`).get(id) as { username: string } | undefined;
  return r ? { owner: r.username, snapshot: "" } : undefined;
}

export function createReport(
  db: Database.Database,
  input: { reporter: string; type: ReportTarget; id: string; owner: string; reason: ReportReason; note: string; snapshot: string; now: number },
): { ok: true; id: string; duplicate: boolean } | { ok: false; error: string } {
  const recent = (db.prepare(`SELECT COUNT(*) AS n FROM content_reports WHERE reporter = ? AND created_at > ?`).get(input.reporter, input.now - REPORT_RATE.windowMs) as { n: number }).n;
  if (recent >= REPORT_RATE.max) return { ok: false, error: "Troppe segnalazioni, riprova più tardi" };
  const existing = db.prepare(`SELECT id FROM content_reports WHERE reporter = ? AND target_type = ? AND target_id = ?`).get(input.reporter, input.type, input.id) as { id: string } | undefined;
  if (existing) return { ok: true, id: existing.id, duplicate: true };
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO content_reports (id, reporter, target_type, target_id, target_owner, reason, note, snapshot, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, input.reporter, input.type, input.id, input.owner, input.reason, input.note.slice(0, REPORT_NOTE_MAX), input.snapshot, input.now);
  return { ok: true, id, duplicate: false };
}

export function listReports(db: Database.Database, status: "open" | "resolved" | "dismissed" | "all", limit = 100): (ReportRow & { reports_on_target: number })[] {
  return db
    .prepare(
      `SELECT r.*, (SELECT COUNT(*) FROM content_reports x WHERE x.target_type = r.target_type AND x.target_id = r.target_id) AS reports_on_target
       FROM content_reports r WHERE (@s = 'all' OR r.status = @s) ORDER BY r.created_at DESC LIMIT @n`,
    )
    .all({ s: status, n: Math.min(Math.max(limit, 1), 300) }) as (ReportRow & { reports_on_target: number })[];
}

/** Chiude la segnalazione (e tutte le altre sullo stesso contenuto); con `remove` toglie anche il contenuto. */
export function resolveReport(
  db: Database.Database,
  id: string,
  admin: string,
  action: "resolve" | "dismiss",
  remove: boolean,
  actionNote: string,
  now: number,
): boolean {
  const r = db.prepare(`SELECT target_type, target_id FROM content_reports WHERE id = ?`).get(id) as { target_type: ReportTarget; target_id: string } | undefined;
  if (!r) return false;
  db.transaction(() => {
    if (action === "resolve" && remove) {
      if (r.target_type === "comment") db.prepare(`UPDATE comments SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`).run(now, r.target_id);
      else if (r.target_type === "group_message") db.prepare(`DELETE FROM group_messages WHERE id = ?`).run(r.target_id);
    }
    db.prepare(
      `UPDATE content_reports SET status = ?, handled_by = ?, handled_at = ?, action_note = ?
       WHERE target_type = ? AND target_id = ? AND status = 'open'`,
    ).run(action === "resolve" ? "resolved" : "dismissed", admin, now, actionNote.slice(0, 300), r.target_type, r.target_id);
  })();
  return true;
}

// --- partecipazione alle uscite di gruppo -------------------------------------

export type RsvpEntry = { username: string; status: RsvpStatus };

export function setRsvp(db: Database.Database, outingId: string, username: string, status: RsvpStatus, now: number): void {
  db.prepare(
    `INSERT INTO outing_rsvp (outing_id, username, status, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(outing_id, username) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
  ).run(outingId, username, status, now);
}

export function clearRsvp(db: Database.Database, outingId: string, username: string): void {
  db.prepare(`DELETE FROM outing_rsvp WHERE outing_id = ? AND username = ?`).run(outingId, username);
}

/** Risposte per molte gite in una query. */
export function rsvpFor(db: Database.Database, outingIds: string[]): Map<string, RsvpEntry[]> {
  const out = new Map<string, RsvpEntry[]>();
  for (const id of outingIds) out.set(id, []);
  if (!outingIds.length) return out;
  const rows = db
    .prepare(`SELECT outing_id, username, status FROM outing_rsvp WHERE outing_id IN (SELECT value FROM json_each(?)) ORDER BY updated_at`)
    .all(JSON.stringify(outingIds)) as { outing_id: string; username: string; status: RsvpStatus }[];
  for (const r of rows) out.get(r.outing_id)?.push({ username: r.username, status: r.status });
  return out;
}
