import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { getDb, getGroupMember, listGroupMembers, listGroupsForUser } from "@/lib/db";
import { isKnownHmrUser } from "@/lib/auth";
import { addNotification } from "@/lib/notifications";
import { listEmergencyContacts } from "@/lib/safety/contacts";
import { osmLink, toDecimal } from "@/lib/emergency";

/**
 * Allerta SOS in app. NON avvisa i soccorsi: notifica solo i contatti di emergenza che sono
 * utenti dell'app (e, a scelta, i membri di un proprio gruppo). Lettura riservata ad autore e destinatari.
 */

export const SOS_MAX_PER_HOUR = 3;
export const SOS_MIN_POSITION_INTERVAL_MS = 30_000;
export const SOS_MESSAGE_MAX = 280;
const HOUR_MS = 3_600_000;

export type SosStatus = "active" | "resolved";

export type SosAlert = {
  id: string;
  author: string;
  lat: number;
  lng: number;
  alt: number | null;
  acc: number | null;
  message: string;
  status: SosStatus;
  created_at: number;
  updated_at: number;
  resolved_at: number | null;
};

export type SosRecipient = { alert_id: string; username: string; notified_at: number; acked_at: number | null };

const migrated = new WeakSet<Database.Database>();

export function migrateSos(db: Database.Database): void {
  if (migrated.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS sos_alerts (
      id TEXT PRIMARY KEY,
      author TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      alt REAL,
      acc REAL,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      resolved_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_sos_alerts_author ON sos_alerts(author, created_at DESC);
    CREATE TABLE IF NOT EXISTS sos_alert_recipients (
      alert_id TEXT NOT NULL,
      username TEXT NOT NULL,
      notified_at INTEGER NOT NULL,
      acked_at INTEGER,
      PRIMARY KEY (alert_id, username)
    );
    CREATE INDEX IF NOT EXISTS idx_sos_recipients_user ON sos_alert_recipients(username, notified_at DESC);
  `);
  migrated.add(db);
}

function database(): Database.Database {
  const d = getDb();
  migrateSos(d);
  return d;
}

const norm = (u: string) => u.trim().toLowerCase();

export type SosCreateInput = { lat: unknown; lng: unknown; alt?: unknown; acc?: unknown; message?: unknown; groupId?: unknown };
export type SosPositionInput = { lat: unknown; lng: unknown; alt?: unknown; acc?: unknown };

type Pos = { lat: number; lng: number; alt: number | null; acc: number | null };

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

export function validatePosition(input: SosPositionInput): { ok: true; value: Pos } | { ok: false; error: string } {
  const lat = num(input.lat);
  const lng = num(input.lng);
  if (lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { ok: false, error: "Posizione non valida" };
  }
  const alt = num(input.alt);
  const acc = num(input.acc);
  if (Number.isNaN(alt) || (alt != null && (alt < -500 || alt > 9000))) return { ok: false, error: "Quota non valida" };
  if (Number.isNaN(acc) || (acc != null && (acc < 0 || acc > 100_000))) return { ok: false, error: "Precisione non valida" };
  return { ok: true, value: { lat, lng, alt, acc } };
}

export function validateSosMessage(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (raw == null) return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false, error: "Messaggio non valido" };
  const t = raw.trim();
  if (t.length > SOS_MESSAGE_MAX) return { ok: false, error: `Messaggio troppo lungo (max ${SOS_MESSAGE_MAX} caratteri)` };
  return { ok: true, value: t };
}

/** Destinatari: contatti utente-app + membri del gruppo scelto (solo se l'autore ne fa parte). */
export function resolveRecipients(author: string, groupId?: string | null): { ok: true; usernames: string[] } | { ok: false; error: string } {
  const me = norm(author);
  const set = new Set<string>();
  for (const c of listEmergencyContacts(me)) {
    if (c.app_username && c.app_username !== me && isKnownHmrUser(c.app_username)) set.add(c.app_username);
  }
  if (groupId) {
    if (!getGroupMember(groupId, me) || !listGroupsForUser(me).some((g) => g.id === groupId)) {
      return { ok: false, error: "Gruppo non valido" };
    }
    for (const m of listGroupMembers(groupId)) if (m.username !== me) set.add(norm(m.username));
  }
  return { ok: true, usernames: [...set] };
}

export type CreateResult =
  | { ok: true; alert: SosAlert; recipients: string[] }
  | { ok: false; error: string; status: number };

export function createSosAlert(author: string, input: SosCreateInput, now = Date.now()): CreateResult {
  const me = norm(author);
  const pos = validatePosition(input);
  if (!pos.ok) return { ok: false, error: pos.error, status: 400 };
  const msg = validateSosMessage(input.message);
  if (!msg.ok) return { ok: false, error: msg.error, status: 400 };
  const groupId = typeof input.groupId === "string" && input.groupId ? input.groupId : null;
  const d = database();

  const active = d.prepare(`SELECT id FROM sos_alerts WHERE author = ? AND status = 'active' LIMIT 1`).get(me) as { id: string } | undefined;
  if (active) return { ok: false, error: "Hai già un'allerta attiva: chiudila prima di crearne una nuova", status: 409 };
  const recent = (d.prepare(`SELECT COUNT(*) AS n FROM sos_alerts WHERE author = ? AND created_at > ?`).get(me, now - HOUR_MS) as { n: number }).n;
  if (recent >= SOS_MAX_PER_HOUR) return { ok: false, error: `Massimo ${SOS_MAX_PER_HOUR} allerte all'ora`, status: 429 };

  const rec = resolveRecipients(me, groupId);
  if (!rec.ok) return { ok: false, error: rec.error, status: 400 };

  const alert: SosAlert = {
    id: crypto.randomUUID(),
    author: me,
    ...pos.value,
    message: msg.value,
    status: "active",
    created_at: now,
    updated_at: now,
    resolved_at: null,
  };
  const tx = d.transaction(() => {
    d.prepare(
      `INSERT INTO sos_alerts (id, author, lat, lng, alt, acc, message, status, created_at, updated_at, resolved_at)
       VALUES (@id, @author, @lat, @lng, @alt, @acc, @message, @status, @created_at, @updated_at, @resolved_at)`,
    ).run(alert);
    for (const u of rec.usernames) {
      d.prepare(`INSERT OR IGNORE INTO sos_alert_recipients (alert_id, username, notified_at) VALUES (?, ?, ?)`).run(alert.id, u, now);
      addNotification(d, {
        username: u,
        kind: "sos",
        title: `SOS da ${me}: ha bisogno di aiuto`,
        body: `${toDecimal(alert.lat, alert.lng)}${alert.message ? ` · ${alert.message.slice(0, 80)}` : ""}`,
        href: `/v2/sos/alert/${alert.id}`,
        actor: me,
        dedupKey: `sos:${alert.id}`,
        now,
      });
    }
  });
  tx();
  return { ok: true, alert, recipients: rec.usernames };
}

function getAlert(id: string): SosAlert | undefined {
  return database().prepare(`SELECT * FROM sos_alerts WHERE id = ?`).get(id) as SosAlert | undefined;
}

export type SosAlertView = SosAlert & {
  role: "author" | "recipient";
  map_url: string;
  recipients?: { username: string; acked_at: number | null }[];
  acked_at?: number | null;
};

/** Dettaglio: solo autore e destinatari, altrimenti null (come se non esistesse). */
export function getSosAlertFor(user: string, id: string): SosAlertView | null {
  const me = norm(user);
  const a = getAlert(id);
  if (!a) return null;
  const map_url = osmLink(a.lat, a.lng);
  if (a.author === me) {
    const recipients = database()
      .prepare(`SELECT username, acked_at FROM sos_alert_recipients WHERE alert_id = ? ORDER BY username`)
      .all(id) as { username: string; acked_at: number | null }[];
    return { ...a, role: "author", map_url, recipients };
  }
  const r = database().prepare(`SELECT acked_at FROM sos_alert_recipients WHERE alert_id = ? AND username = ?`).get(id, me) as
    | { acked_at: number | null }
    | undefined;
  if (!r) return null;
  return { ...a, role: "recipient", map_url, acked_at: r.acked_at };
}

/** Allerte attive dell'utente (come autore) e ricevute (come destinatario) nelle ultime 48 h. */
export function listActiveSosFor(user: string, now = Date.now()): { mine: SosAlertView | null; incoming: SosAlertView[] } {
  const me = norm(user);
  const d = database();
  const mineRow = d.prepare(`SELECT id FROM sos_alerts WHERE author = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`).get(me) as
    | { id: string }
    | undefined;
  const ids = d
    .prepare(
      `SELECT a.id FROM sos_alerts a JOIN sos_alert_recipients r ON r.alert_id = a.id
       WHERE r.username = ? AND a.status = 'active' AND a.created_at > ? ORDER BY a.created_at DESC LIMIT 20`,
    )
    .all(me, now - 48 * HOUR_MS) as { id: string }[];
  return {
    mine: mineRow ? getSosAlertFor(me, mineRow.id) : null,
    incoming: ids.map((r) => getSosAlertFor(me, r.id)).filter((x): x is SosAlertView => x != null),
  };
}

export type ActionResult = { ok: true; alert: SosAlertView; throttled?: boolean } | { ok: false; error: string; status: number };

/** Aggiornamento posizione dell'autore, al massimo uno ogni 30 s (oltre: ok ma ignorato). */
export function updateSosPosition(author: string, id: string, input: SosPositionInput, now = Date.now()): ActionResult {
  const me = norm(author);
  const a = getAlert(id);
  if (!a || a.author !== me) return { ok: false, error: "Allerta non trovata", status: 404 };
  if (a.status !== "active") return { ok: false, error: "Allerta già chiusa", status: 409 };
  const pos = validatePosition(input);
  if (!pos.ok) return { ok: false, error: pos.error, status: 400 };
  if (now - a.updated_at < SOS_MIN_POSITION_INTERVAL_MS) return { ok: true, alert: getSosAlertFor(me, id)!, throttled: true };
  database()
    .prepare(`UPDATE sos_alerts SET lat = ?, lng = ?, alt = ?, acc = ?, updated_at = ? WHERE id = ?`)
    .run(pos.value.lat, pos.value.lng, pos.value.alt, pos.value.acc, now, id);
  return { ok: true, alert: getSosAlertFor(me, id)! };
}

/** "Ho visto, mi attivo": solo un destinatario, una volta; notifica l'autore. */
export function ackSosAlert(user: string, id: string, now = Date.now()): ActionResult {
  const me = norm(user);
  const a = getAlert(id);
  const d = database();
  const r = a ? (d.prepare(`SELECT acked_at FROM sos_alert_recipients WHERE alert_id = ? AND username = ?`).get(id, me) as { acked_at: number | null } | undefined) : undefined;
  if (!a || !r) return { ok: false, error: "Allerta non trovata", status: 404 };
  if (a.status !== "active") return { ok: false, error: "Allerta già chiusa", status: 409 };
  if (r.acked_at == null) {
    d.prepare(`UPDATE sos_alert_recipients SET acked_at = ? WHERE alert_id = ? AND username = ?`).run(now, id, me);
    addNotification(d, {
      username: a.author,
      kind: "sos_ack",
      title: `${me} ha visto il tuo SOS e si attiva`,
      body: "Ricorda: chiama comunque il 112.",
      href: `/v2/sos`,
      actor: me,
      dedupKey: `sos_ack:${id}:${me}`,
      now,
    });
  }
  return { ok: true, alert: getSosAlertFor(me, id)! };
}

/** L'autore chiude l'allerta ("Sto bene / risolto"); i destinatari ricevono un avviso. */
export function resolveSosAlert(author: string, id: string, now = Date.now()): ActionResult {
  const me = norm(author);
  const a = getAlert(id);
  if (!a || a.author !== me) return { ok: false, error: "Allerta non trovata", status: 404 };
  if (a.status !== "active") return { ok: true, alert: getSosAlertFor(me, id)! };
  const d = database();
  d.transaction(() => {
    d.prepare(`UPDATE sos_alerts SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE id = ?`).run(now, now, id);
    const rs = d.prepare(`SELECT username FROM sos_alert_recipients WHERE alert_id = ?`).all(id) as { username: string }[];
    for (const r of rs) {
      addNotification(d, {
        username: r.username,
        kind: "sos",
        title: `${me} ha chiuso l'allerta: sta bene / risolto`,
        href: `/v2/sos/alert/${id}`,
        actor: me,
        dedupKey: `sos_closed:${id}`,
        now,
      });
    }
  })();
  return { ok: true, alert: getSosAlertFor(me, id)! };
}

/** Gruppi tra cui l'autore può scegliere (solo i propri). */
export function listSosGroupChoices(user: string): { id: string; name: string }[] {
  return listGroupsForUser(norm(user)).map((g) => ({ id: g.id, name: g.name }));
}

const hits = new Map<string, number[]>();

/** Rate limit semplice in memoria (per processo): `max` azioni ogni `windowMs` per chiave. */
export function allowAction(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    hits.set(key, arr);
    return false;
  }
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return true;
}
