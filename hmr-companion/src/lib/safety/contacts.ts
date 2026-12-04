import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { getDb } from "@/lib/db";

/**
 * Contatti di emergenza dell'utente (SOS e "avvisa se non rientro").
 * Visibili solo al proprietario. Uno o più canali: telefono (SMS dal dispositivo),
 * email (avviso di mancato rientro), utente dell'app (notifica in app).
 */

export const MAX_EMERGENCY_CONTACTS = 5;

export type EmergencyContact = {
  id: string;
  owner: string;
  name: string;
  phone: string | null;
  email: string | null;
  app_username: string | null;
  created_at: number;
};

export type EmergencyContactInput = {
  name: string;
  phone?: string | null;
  email?: string | null;
  app_username?: string | null;
};

const migrated = new WeakSet<Database.Database>();

export function migrateEmergencyContacts(db: Database.Database): void {
  if (migrated.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS emergency_contacts (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      app_username TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_emergency_contacts_owner ON emergency_contacts(owner, created_at);
    CREATE INDEX IF NOT EXISTS idx_emergency_contacts_app_user ON emergency_contacts(app_username);
  `);
  migrated.add(db);
}

function db(): Database.Database {
  const d = getDb();
  migrateEmergencyContacts(d);
  return d;
}

const norm = (u: string) => u.trim().toLowerCase();

/** Telefono: cifre con eventuale + iniziale, 6–16 cifre. Restituisce la forma compatta o null se non valido. */
export function normalizePhone(raw: string): string | null {
  const t = raw.trim().replace(/[\s().-]/g, "");
  if (t.startsWith("00")) return normalizePhone(`+${t.slice(2)}`);
  if (!/^\+?\d{6,16}$/.test(t)) return null;
  return t;
}

export function normalizeEmail(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (t.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return null;
  return t;
}

/** Valida l'input: nome 1–60 caratteri e almeno un canale valido. */
export function validateEmergencyContact(
  input: EmergencyContactInput,
): { ok: true; value: Required<EmergencyContactInput> } | { ok: false; error: string } {
  const name = (input.name ?? "").trim();
  if (!name || name.length > 60) return { ok: false, error: "Nome obbligatorio (max 60 caratteri)" };
  const phone = input.phone?.trim() ? normalizePhone(input.phone) : null;
  if (input.phone?.trim() && !phone) return { ok: false, error: "Numero di telefono non valido" };
  const email = input.email?.trim() ? normalizeEmail(input.email) : null;
  if (input.email?.trim() && !email) return { ok: false, error: "Email non valida" };
  const appUser = input.app_username?.trim() ? norm(input.app_username) : null;
  if (!phone && !email && !appUser) return { ok: false, error: "Serve almeno un telefono, un'email o un utente dell'app" };
  return { ok: true, value: { name, phone, email, app_username: appUser } };
}

export function listEmergencyContacts(owner: string): EmergencyContact[] {
  return db()
    .prepare(`SELECT * FROM emergency_contacts WHERE owner = ? ORDER BY created_at`)
    .all(norm(owner)) as EmergencyContact[];
}

/** Proprietari che hanno `username` (utente dell'app) tra i contatti di emergenza. */
export function listOwnersWithAppContact(username: string): string[] {
  return (
    db().prepare(`SELECT DISTINCT owner FROM emergency_contacts WHERE app_username = ?`).all(norm(username)) as { owner: string }[]
  ).map((r) => r.owner);
}

export function addEmergencyContact(owner: string, input: EmergencyContactInput, now = Date.now()): EmergencyContact | { error: string } {
  const v = validateEmergencyContact(input);
  if (!v.ok) return { error: v.error };
  const o = norm(owner);
  if (v.value.app_username === o) return { error: "Non puoi aggiungere te stesso" };
  const d = db();
  const n = (d.prepare(`SELECT COUNT(*) AS n FROM emergency_contacts WHERE owner = ?`).get(o) as { n: number }).n;
  if (n >= MAX_EMERGENCY_CONTACTS) return { error: `Massimo ${MAX_EMERGENCY_CONTACTS} contatti` };
  const row: EmergencyContact = { id: crypto.randomUUID(), owner: o, ...v.value, created_at: now };
  d.prepare(
    `INSERT INTO emergency_contacts (id, owner, name, phone, email, app_username, created_at) VALUES (@id, @owner, @name, @phone, @email, @app_username, @created_at)`,
  ).run(row);
  return row;
}

export function deleteEmergencyContact(owner: string, id: string): boolean {
  return db().prepare(`DELETE FROM emergency_contacts WHERE owner = ? AND id = ?`).run(norm(owner), id).changes > 0;
}
