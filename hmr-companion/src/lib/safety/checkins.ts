import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { getDb, getUserProfile } from "@/lib/db";
import { addNotification } from "@/lib/notifications";
import { listEmergencyContacts, migrateEmergencyContacts, type EmergencyContact } from "@/lib/safety/contacts";
import { sendEmail, type MailResult } from "@/lib/safety/mailer";
import {
  buildAlertMessage,
  buildAllClearMessage,
  clampMargin,
  computeDeadlines,
  evaluateCheckin,
  extendedDueAt,
  formatWhenRome,
  validateTripPlan,
  type CheckinStatus,
  type TripPlan,
  type TripPlanInput,
} from "@/lib/safety/trip-plan";

/**
 * Check-in di rientro ("avvisa se non rientro"). Un solo check-in attivo per utente.
 * Alla scadenza + margine avvisa i CONTATTI (notifica in app / email): non avvisa i soccorsi.
 */

export type CheckinRow = {
  id: string;
  owner: string;
  itinerary: string;
  sport: string;
  depart_at: number | null;
  due_at: number;
  margin_min: number;
  companions: string;
  vehicle: string;
  gear: string;
  route_id: string | null;
  status: CheckinStatus;
  due_notified_at: number | null;
  notified_at: number | null;
  email_sent: number;
  email_skipped: number;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
};

export type CheckinDeps = {
  listContacts: (owner: string) => EmergencyContact[];
  displayName: (owner: string) => string;
  mail: (msg: { to: string; subject: string; text: string }) => Promise<MailResult>;
};

const migrated = new WeakSet<Database.Database>();

export function migrateCheckins(db: Database.Database): void {
  if (migrated.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS trip_checkins (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      itinerary TEXT NOT NULL,
      sport TEXT NOT NULL DEFAULT '',
      depart_at INTEGER,
      due_at INTEGER NOT NULL,
      margin_min INTEGER NOT NULL DEFAULT 60,
      companions TEXT NOT NULL DEFAULT '',
      vehicle TEXT NOT NULL DEFAULT '',
      gear TEXT NOT NULL DEFAULT '',
      route_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      due_notified_at INTEGER,
      notified_at INTEGER,
      email_sent INTEGER NOT NULL DEFAULT 0,
      email_skipped INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      closed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_trip_checkins_owner ON trip_checkins(owner, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_trip_checkins_open ON trip_checkins(status, due_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_checkins_one_open ON trip_checkins(owner) WHERE status IN ('active','overdue');
    CREATE TABLE IF NOT EXISTS safety_email_log (
      owner TEXT NOT NULL,
      to_email TEXT NOT NULL,
      sent_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_safety_email_log_owner ON safety_email_log(owner, sent_at);
    CREATE INDEX IF NOT EXISTS idx_safety_email_log_to ON safety_email_log(to_email, sent_at);
  `);
  migrated.add(db);
}

const norm = (u: string) => u.trim().toLowerCase();

export function defaultDeps(): CheckinDeps {
  return {
    listContacts: listEmergencyContacts,
    displayName: (o) => getUserProfile(o)?.display_name?.trim() || o,
    mail: sendEmail,
  };
}

export function rowToPlan(r: CheckinRow): TripPlan {
  return {
    itinerary: r.itinerary,
    sport: r.sport,
    departAt: r.depart_at,
    returnAt: r.due_at,
    companions: r.companions,
    vehicle: r.vehicle,
    gear: r.gear,
  };
}

export function getActiveCheckin(db: Database.Database, owner: string): CheckinRow | null {
  return (
    (db.prepare(`SELECT * FROM trip_checkins WHERE owner = ? AND status IN ('active','overdue')`).get(norm(owner)) as CheckinRow | undefined) ??
    null
  );
}

export function listRecentCheckins(db: Database.Database, owner: string, limit = 5): CheckinRow[] {
  return db
    .prepare(`SELECT * FROM trip_checkins WHERE owner = ? AND status IN ('done','cancelled') ORDER BY created_at DESC LIMIT ?`)
    .all(norm(owner), limit) as CheckinRow[];
}

export function createCheckin(
  db: Database.Database,
  ownerRaw: string,
  input: TripPlanInput & { marginMin?: unknown; routeId?: unknown },
  now: number,
): { ok: true; checkin: CheckinRow } | { ok: false; error: string; status: number } {
  const owner = norm(ownerRaw);
  const v = validateTripPlan(input, now);
  if (!v.ok) return { ok: false, error: v.error, status: 400 };
  if (getActiveCheckin(db, owner)) {
    return { ok: false, error: "Hai già un check-in attivo: chiudilo o annullalo prima di crearne un altro", status: 409 };
  }
  const p = v.value;
  const id = crypto.randomUUID();
  const routeId = typeof input.routeId === "string" && input.routeId.length <= 80 ? input.routeId : null;
  try {
    db.prepare(
      `INSERT INTO trip_checkins (id, owner, itinerary, sport, depart_at, due_at, margin_min, companions, vehicle, gear, route_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run(id, owner, p.itinerary, p.sport, p.departAt, p.returnAt, clampMargin(input.marginMin), p.companions, p.vehicle, p.gear, routeId, now, now);
  } catch {
    return { ok: false, error: "Hai già un check-in attivo", status: 409 };
  }
  return { ok: true, checkin: db.prepare(`SELECT * FROM trip_checkins WHERE id = ?`).get(id) as CheckinRow };
}

/** Tetti giornalieri: un utente non puo' usare il server per spammare indirizzi arbitrari. */
export const EMAIL_CAP_PER_OWNER_DAY = 20;
export const EMAIL_CAP_PER_RECIPIENT_DAY = 4;

/** Invia via `deps.mail` solo entro i tetti (per mittente e per destinatario, su 24 h, persistenti al riavvio). */
async function sendCapped(
  db: Database.Database,
  owner: string,
  deps: CheckinDeps,
  msg: { to: string; subject: string; text: string },
  now: number,
): Promise<MailResult> {
  const since = now - 24 * 3_600_000;
  const to = msg.to.trim().toLowerCase();
  const byOwner = (db.prepare(`SELECT COUNT(*) AS n FROM safety_email_log WHERE owner = ? AND sent_at > ?`).get(owner, since) as { n: number }).n;
  const byTo = (db.prepare(`SELECT COUNT(*) AS n FROM safety_email_log WHERE to_email = ? AND sent_at > ?`).get(to, since) as { n: number }).n;
  if (byOwner >= EMAIL_CAP_PER_OWNER_DAY || byTo >= EMAIL_CAP_PER_RECIPIENT_DAY) return { ok: false, skipped: true, error: "limite giornaliero" };
  db.prepare(`INSERT INTO safety_email_log (owner, to_email, sent_at) VALUES (?, ?, ?)`).run(owner, to, now);
  const safeSubject = msg.subject.replace(/[\r\n]+/g, " ").slice(0, 200);
  return deps.mail({ ...msg, subject: safeSubject });
}

async function notifyAllClear(db: Database.Database, c: CheckinRow, now: number, deps: CheckinDeps): Promise<void> {
  const name = deps.displayName(c.owner);
  const body = buildAllClearMessage(rowToPlan(c), { name });
  for (const ct of deps.listContacts(c.owner)) {
    if (ct.app_username) {
      addNotification(db, {
        username: ct.app_username,
        kind: "checkin_overdue",
        title: `${name} è rientrato`,
        body,
        actor: c.owner,
        dedupKey: `checkin_clear:${c.id}`,
        now,
      });
    }
    if (ct.email) await sendCapped(db, c.owner, deps, { to: ct.email, subject: `${name} è rientrato`, text: `${body}\n\nMessaggio automatico di HMR Companion.` }, now);
  }
}

export type CheckinAction = "done" | "extend" | "cancel";

/** Azione del proprietario. `done`/`cancel` chiudono; `extend` sposta la scadenza (e riarma l'avviso). */
export async function updateCheckin(
  db: Database.Database,
  ownerRaw: string,
  id: string,
  action: CheckinAction,
  opts: { minutes?: number; now: number },
  deps: CheckinDeps = defaultDeps(),
): Promise<{ ok: true; checkin: CheckinRow } | { ok: false; error: string; status: number }> {
  const owner = norm(ownerRaw);
  const c = db.prepare(`SELECT * FROM trip_checkins WHERE id = ? AND owner = ?`).get(id, owner) as CheckinRow | undefined;
  if (!c) return { ok: false, error: "Check-in non trovato", status: 404 };
  if (c.status === "done" || c.status === "cancelled") return { ok: false, error: "Check-in già chiuso", status: 409 };
  const now = opts.now;
  if (action === "extend") {
    const due = extendedDueAt(c, opts.minutes ?? 30, now);
    db.prepare(
      `UPDATE trip_checkins SET due_at = ?, status = 'active', due_notified_at = NULL, notified_at = NULL, updated_at = ? WHERE id = ?`,
    ).run(due, now, id);
    // Se i contatti erano già stati avvisati, li si rassicura: l'utente è vivo e ha prorogato.
    if (c.notified_at != null) await notifyAllClear(db, c, now, deps);
  } else {
    db.prepare(`UPDATE trip_checkins SET status = ?, closed_at = ?, updated_at = ? WHERE id = ?`).run(
      action === "done" ? "done" : "cancelled",
      now,
      now,
      id,
    );
    if (c.notified_at != null) await notifyAllClear(db, c, now, deps);
  }
  return { ok: true, checkin: db.prepare(`SELECT * FROM trip_checkins WHERE id = ?`).get(id) as CheckinRow };
}

/**
 * Valuta tutti i check-in aperti. Idempotente: ogni transizione è "reclamata" con un UPDATE condizionato,
 * quindi due sweep concorrenti non inviano due volte.
 */
export async function sweepCheckins(
  db: Database.Database,
  now: number,
  deps: CheckinDeps = defaultDeps(),
): Promise<{ due: number; overdue: number }> {
  const open = db.prepare(`SELECT * FROM trip_checkins WHERE status IN ('active','overdue')`).all() as CheckinRow[];
  let due = 0;
  let overdue = 0;
  for (const c of open) {
    const act = evaluateCheckin(c, now);
    if (act === "notify_due") {
      const r = db.prepare(`UPDATE trip_checkins SET due_notified_at = ? WHERE id = ? AND due_notified_at IS NULL AND status = 'active'`).run(now, c.id);
      if (r.changes !== 1) continue;
      due++;
      const { overdueAt } = computeDeadlines(c.due_at, c.margin_min);
      addNotification(db, {
        username: c.owner,
        kind: "checkin_due",
        title: "Sei rientrato? Conferma",
        body: `Il rientro previsto da ${c.itinerary} era alle ${formatWhenRome(c.due_at, now)}. Conferma entro le ${formatWhenRome(overdueAt, now)} o i tuoi contatti verranno avvisati.`,
        dedupKey: `checkin_due:${c.id}:${c.due_at}`,
        now,
      });
    } else if (act === "mark_overdue") {
      const r = db
        .prepare(`UPDATE trip_checkins SET status = 'overdue', notified_at = ?, due_notified_at = COALESCE(due_notified_at, ?), updated_at = ? WHERE id = ? AND notified_at IS NULL AND status IN ('active','overdue')`)
        .run(now, now, now, c.id);
      if (r.changes !== 1) continue;
      overdue++;
      await alertContacts(db, { ...c, status: "overdue" }, now, deps);
    }
  }
  return { due, overdue };
}

async function alertContacts(db: Database.Database, c: CheckinRow, now: number, deps: CheckinDeps): Promise<void> {
  const name = deps.displayName(c.owner);
  const body = buildAlertMessage(rowToPlan(c), { name, now });
  const subject = `${name} non ha confermato il rientro`;
  let sent = 0;
  let skipped = 0;
  for (const ct of deps.listContacts(c.owner)) {
    if (ct.app_username) {
      addNotification(db, {
        username: ct.app_username,
        kind: "checkin_overdue",
        title: subject,
        body,
        actor: c.owner,
        dedupKey: `checkin_overdue:${c.id}:${c.due_at}`,
        now,
      });
    }
    if (ct.email) {
      const res = await sendCapped(db, c.owner, deps, { to: ct.email, subject, text: body }, now);
      if (res.ok) sent++;
      else skipped++;
    }
  }
  db.prepare(`UPDATE trip_checkins SET email_sent = ?, email_skipped = ? WHERE id = ?`).run(sent, skipped, c.id);
}

/** Lettura per un contatto-utente dell'app: solo check-in scaduti (o chiusi dopo l'allarme) che lo riguardano. */
export function getCheckinForContact(db: Database.Database, usernameRaw: string, id: string): CheckinRow | null {
  migrateEmergencyContacts(db);
  const u = norm(usernameRaw);
  const c = db.prepare(`SELECT * FROM trip_checkins WHERE id = ?`).get(id) as CheckinRow | undefined;
  if (!c || c.notified_at == null) return null;
  const ok = db.prepare(`SELECT 1 FROM emergency_contacts WHERE owner = ? AND app_username = ? LIMIT 1`).get(c.owner, u);
  return ok ? c : null;
}

// ---- Wrapper server (db di processo) ----

export function checkinDb(): Database.Database {
  const d = getDb();
  migrateCheckins(d);
  return d;
}

let sweeping = false;
/** Sweep globale sul db di processo; non rientrante (evita invii sovrapposti nello stesso processo). */
export async function runSweep(now = Date.now()): Promise<void> {
  if (sweeping) return;
  sweeping = true;
  try {
    await sweepCheckins(checkinDb(), now);
  } catch (e) {
    console.error("[checkins] sweep fallito", e);
  } finally {
    sweeping = false;
  }
}

const g = globalThis as unknown as { __hmrCheckinTimer?: ReturnType<typeof setInterval> };
export function startCheckinScheduler(everyMs = 60_000): void {
  if (g.__hmrCheckinTimer) return;
  g.__hmrCheckinTimer = setInterval(() => void runSweep(), everyMs);
  g.__hmrCheckinTimer.unref?.();
  void runSweep();
}

const hits = new Map<string, number[]>();
/** Rate limit semplice in memoria: max `max` azioni in `windowMs` per utente. */
export function allowCheckinWrite(owner: string, now = Date.now(), max = 20, windowMs = 10 * 60_000): boolean {
  const arr = (hits.get(owner) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    hits.set(owner, arr);
    return false;
  }
  arr.push(now);
  hits.set(owner, arr);
  return true;
}

export function serializeCheckin(c: CheckinRow) {
  return {
    id: c.id,
    itinerary: c.itinerary,
    sport: c.sport,
    depart_at: c.depart_at,
    due_at: c.due_at,
    overdue_at: computeDeadlines(c.due_at, c.margin_min).overdueAt,
    margin_min: c.margin_min,
    companions: c.companions,
    vehicle: c.vehicle,
    gear: c.gear,
    status: c.status,
    notified_at: c.notified_at,
    email_sent: c.email_sent,
    email_skipped: c.email_skipped,
    created_at: c.created_at,
    closed_at: c.closed_at,
  };
}
