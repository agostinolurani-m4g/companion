import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { getDb } from "@/lib/db";
import { addNotification } from "@/lib/notifications";
import {
  MAX_PENDING_PER_USER,
  canReview,
  effectiveStatus,
  isBadgeVisible,
  isSafeDocName,
  isCertKind,
  shortBadgeLabel,
  validateCertificationInput,
  validateDocBytes,
  validateReviewNote,
  type CertBadgeInfo,
  type CertInput,
  type PublicCert,
  type CertKind,
  type ReviewAction,
} from "@/lib/certifications";

export type CertRow = {
  id: string;
  username: string;
  kind: CertKind;
  cai_title: string | null;
  title_label: string;
  issuer: string;
  region: string;
  license_number: string;
  valid_until: string | null;
  status: "pending" | "approved" | "rejected" | "revoked";
  document_path: string | null;
  reviewed_by: string | null;
  reviewed_at: number | null;
  review_note: string | null;
  created_at: number;
  updated_at: number;
};

const migrated = new WeakSet<Database.Database>();

export function migrateCertifications(db: Database.Database): void {
  if (migrated.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_certifications (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      kind TEXT NOT NULL,
      cai_title TEXT,
      title_label TEXT NOT NULL,
      issuer TEXT NOT NULL,
      region TEXT NOT NULL,
      license_number TEXT NOT NULL,
      valid_until TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
      document_path TEXT,
      reviewed_by TEXT,
      reviewed_at INTEGER,
      review_note TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_certs_user ON user_certifications(username, status);
    CREATE INDEX IF NOT EXISTS idx_user_certs_status ON user_certifications(status, created_at);
  `);
  migrated.add(db);
}

function db(): Database.Database {
  const d = getDb();
  migrateCertifications(d);
  return d;
}

const norm = (u: string) => u.trim().toLowerCase();

/** Cartella dati: accanto al db (HMR_DB_PATH) oppure <cwd>/data. */
export function dataDir(): string {
  const override = process.env.HMR_DB_PATH?.trim();
  if (override) return path.dirname(path.isAbsolute(override) ? override : path.join(process.cwd(), override));
  return path.join(process.cwd(), "data");
}

/** Cartella PRIVATA dei tesserini: mai servita staticamente. */
export function certDocsDir(): string {
  return path.join(dataDir(), "private", "certifications");
}

function docAbsPath(name: string): string | null {
  return isSafeDocName(name) ? path.join(certDocsDir(), name) : null;
}

function deleteDocFile(name: string | null): void {
  if (!name) return;
  const p = docAbsPath(name);
  if (!p) return;
  try {
    fs.unlinkSync(p);
  } catch {
    /* gia' assente */
  }
}

export function saveCertDocument(bytes: Uint8Array): { name: string } | { error: string } {
  const v = validateDocBytes(bytes);
  if (!v.ok) return { error: v.error };
  const dir = certDocsDir();
  fs.mkdirSync(dir, { recursive: true });
  const name = `${crypto.randomUUID()}.${v.type.ext}`;
  fs.writeFileSync(path.join(dir, name), bytes, { flag: "wx" });
  return { name };
}

export function createCertification(
  username: string,
  input: CertInput,
  documentName: string | null,
  now = Date.now(),
): CertRow | { error: string } {
  const v = validateCertificationInput(input, now);
  if (!v.ok) return { error: v.error };
  const d = db();
  const u = norm(username);
  const pending = (d.prepare(`SELECT COUNT(*) AS n FROM user_certifications WHERE username = ? AND status = 'pending'`).get(u) as { n: number }).n;
  if (pending >= MAX_PENDING_PER_USER) return { error: `Hai gia' ${MAX_PENDING_PER_USER} richieste in verifica` };
  const row: CertRow = {
    id: crypto.randomUUID(),
    username: u,
    ...v.value,
    status: "pending",
    document_path: documentName,
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    created_at: now,
    updated_at: now,
  };
  d.prepare(
    `INSERT INTO user_certifications (id, username, kind, cai_title, title_label, issuer, region, license_number, valid_until, status, document_path, reviewed_by, reviewed_at, review_note, created_at, updated_at)
     VALUES (@id, @username, @kind, @cai_title, @title_label, @issuer, @region, @license_number, @valid_until, @status, @document_path, @reviewed_by, @reviewed_at, @review_note, @created_at, @updated_at)`,
  ).run(row);
  return row;
}

/** Richieste dell'utente (senza numero di albo: lo vede solo l'admin). */
export function listOwnCertifications(username: string): Omit<CertRow, "license_number" | "document_path">[] {
  const rows = db().prepare(`SELECT * FROM user_certifications WHERE username = ? ORDER BY created_at DESC`).all(norm(username)) as CertRow[];
  return rows.map(({ license_number: _l, document_path: _d, ...rest }) => rest);
}

export function listPendingCertifications(): (CertRow & { has_document: boolean })[] {
  const rows = db().prepare(`SELECT * FROM user_certifications WHERE status = 'pending' ORDER BY created_at`).all() as CertRow[];
  return rows.map((r) => ({ ...r, has_document: !!r.document_path }));
}

export function listApprovedCertificationsAdmin(): CertRow[] {
  return db().prepare(`SELECT * FROM user_certifications WHERE status = 'approved' ORDER BY reviewed_at DESC LIMIT 200`).all() as CertRow[];
}

export function getCertification(id: string): CertRow | null {
  return (db().prepare(`SELECT * FROM user_certifications WHERE id = ?`).get(id) as CertRow | undefined) ?? null;
}

export function getCertificationDocument(id: string): { abs: string; name: string } | null {
  const row = getCertification(id);
  if (!row?.document_path) return null;
  const abs = docAbsPath(row.document_path);
  if (!abs || !fs.existsSync(abs)) return null;
  return { abs, name: row.document_path };
}

export function reviewCertification(
  id: string,
  action: ReviewAction,
  adminUsername: string,
  noteRaw: unknown,
  now = Date.now(),
): { ok: true; row: CertRow } | { ok: false; error: string; status: number } {
  const d = db();
  const row = getCertification(id);
  if (!row) return { ok: false, error: "Richiesta non trovata", status: 404 };
  if (!canReview(row.status, action)) return { ok: false, error: "Azione non consentita nello stato attuale", status: 409 };
  const n = validateReviewNote(action, noteRaw);
  if (!n.ok) return { ok: false, error: n.error, status: 400 };
  const status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "revoked";
  // il documento serve solo per la verifica: via dal disco dopo la decisione
  deleteDocFile(row.document_path);
  d.prepare(
    `UPDATE user_certifications SET status = ?, document_path = NULL, reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ?`,
  ).run(status, norm(adminUsername), now, n.note || null, now, id);
  if (action !== "revoke") {
    const approved = action === "approve";
    addNotification(d, {
      username: row.username,
      kind: approved ? "certification_approved" : "certification_rejected",
      title: approved ? "Titolo verificato" : "Verifica del titolo non riuscita",
      body: approved ? `Il tuo titolo (${row.title_label}) e' stato verificato.` : `Richiesta non accettata${n.note ? `: ${n.note}` : "."}`,
      href: `/v2/u/${encodeURIComponent(row.username)}`,
      dedupKey: `cert:${row.id}:${action}`,
      actor: norm(adminUsername),
      now,
    });
  }
  return { ok: true, row: getCertification(id) as CertRow };
}

/** Badge pubblici per un gruppo di username: solo titoli approvati e non scaduti. */
export function badgesForUsernames(usernames: string[], now = Date.now()): Record<string, CertBadgeInfo[]> {
  const names = [...new Set(usernames.map(norm).filter(Boolean))].slice(0, 100);
  const out: Record<string, CertBadgeInfo[]> = {};
  if (!names.length) return out;
  const rows = db()
    .prepare(`SELECT * FROM user_certifications WHERE status = 'approved' AND username IN (${names.map(() => "?").join(",")}) ORDER BY reviewed_at`)
    .all(...names) as CertRow[];
  for (const r of rows) {
    if (!isBadgeVisible(r, now) || !isCertKind(r.kind)) continue;
    (out[r.username] ??= []).push({
      kind: r.kind,
      short: shortBadgeLabel(r.kind, r.cai_title),
      title_label: r.title_label,
      reviewed_at: r.reviewed_at,
      valid_until: r.valid_until,
    });
  }
  return out;
}


/** Titoli pubblici di un utente (senza numero di albo). */
export function publicCertificationsFor(username: string, now = Date.now()): PublicCert[] {
  const rows = db().prepare(`SELECT * FROM user_certifications WHERE username = ? AND status = 'approved' ORDER BY reviewed_at`).all(norm(username)) as CertRow[];
  return rows
    .filter((r) => effectiveStatus(r, now) === "approved")
    .map((r) => ({ id: r.id, kind: r.kind, title_label: r.title_label, issuer: r.issuer, region: r.region, reviewed_at: r.reviewed_at, valid_until: r.valid_until }));
}

export type DirectoryEntry = { username: string; certs: PublicCert[] };

export function directoryProfessionals(filter: { kind?: string; region?: string }, now = Date.now()): DirectoryEntry[] {
  const rows = db().prepare(`SELECT * FROM user_certifications WHERE status = 'approved' ORDER BY reviewed_at DESC LIMIT 1000`).all() as CertRow[];
  const region = filter.region?.trim().toLowerCase();
  const byUser = new Map<string, PublicCert[]>();
  for (const r of rows) {
    if (effectiveStatus(r, now) !== "approved") continue;
    if (filter.kind && r.kind !== filter.kind) continue;
    if (region && r.region.trim().toLowerCase() !== region) continue;
    const list = byUser.get(r.username) ?? [];
    list.push({ id: r.id, kind: r.kind, title_label: r.title_label, issuer: r.issuer, region: r.region, reviewed_at: r.reviewed_at, valid_until: r.valid_until });
    byUser.set(r.username, list);
  }
  return [...byUser.entries()].map(([username, certs]) => ({ username, certs }));
}

export function listApprovedRegions(now = Date.now()): string[] {
  const rows = db().prepare(`SELECT DISTINCT region, valid_until FROM user_certifications WHERE status = 'approved'`).all() as { region: string; valid_until: string | null }[];
  return [...new Set(rows.filter((r) => effectiveStatus({ status: "approved", valid_until: r.valid_until }, now) === "approved").map((r) => r.region))].sort((a, b) => a.localeCompare(b, "it"));
}
