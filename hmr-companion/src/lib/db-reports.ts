import { addNotification, migrateNotifications } from "@/lib/notifications";
import { getDb, getFieldReport, type FieldReportRow } from "@/lib/db";
import {
  REPORT_KIND_LABELS,
  distanceMeters,
  type FieldReportKind,
  type ReportDetails,
} from "@/lib/field-reports";

/** Riga con le colonne aggiunte dalla migrazione `details`/`hidden`. */
export type FieldReportRowFull = FieldReportRow & { details?: string | null; hidden?: number };

function norm(u: string): string {
  return u.trim().toLowerCase();
}

/** Segnalazioni dell'autore create nell'ultima ora (rate limit). */
export function countRecentReportsByAuthor(author: string, sinceMs = Date.now() - 60 * 60 * 1000): number {
  const r = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM field_reports WHERE author = ? AND created_at >= ?`)
    .get(norm(author), sinceMs) as { n: number };
  return r.n;
}

export function setFieldReportDetails(id: string, details: ReportDetails | null): void {
  getDb()
    .prepare(`UPDATE field_reports SET details = ? WHERE id = ?`)
    .run(details ? JSON.stringify(details) : null, id);
}

export function updateFieldReportContent(
  id: string,
  patch: { description?: string; details?: ReportDetails | null },
): void {
  const now = Date.now();
  if (patch.description !== undefined) {
    getDb().prepare(`UPDATE field_reports SET description = ?, updated_at = ? WHERE id = ?`).run(patch.description, now, id);
  }
  if (patch.details !== undefined) {
    setFieldReportDetails(id, patch.details);
    getDb().prepare(`UPDATE field_reports SET updated_at = ? WHERE id = ?`).run(now, id);
  }
}

export function deleteFieldReport(id: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM field_report_confirmations WHERE report_id = ?`).run(id);
  db.prepare(`DELETE FROM field_report_resolve_votes WHERE report_id = ?`).run(id);
  db.prepare(`DELETE FROM field_reports WHERE id = ?`).run(id);
}

/** Moderazione: nasconde (chiude) la segnalazione, resta in DB per audit. */
export function hideFieldReport(id: string): void {
  getDb()
    .prepare(`UPDATE field_reports SET hidden = 1, status = 'resolved', updated_at = ? WHERE id = ?`)
    .run(Date.now(), id);
}

export function getLastConfirmationAt(reportId: string): number | null {
  const r = getDb()
    .prepare(`SELECT MAX(created_at) AS t FROM field_report_confirmations WHERE report_id = ?`)
    .get(reportId) as { t: number | null };
  return r.t;
}

export function hasResolveVoted(reportId: string, username: string): boolean {
  return !!getDb()
    .prepare(`SELECT 1 AS ok FROM field_report_resolve_votes WHERE report_id = ? AND username = ?`)
    .get(reportId, norm(username));
}

export type NearbyReport = FieldReportRowFull & { distance_m: number };

/** Segnalazioni attive dello stesso tipo entro `radiusM` metri (di qualsiasi autore). */
export function listNearbyActiveReports(
  lng: number,
  lat: number,
  kind: FieldReportKind,
  radiusM = 150,
  limit = 5,
): NearbyReport[] {
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  const rows = getDb()
    .prepare(
      `SELECT * FROM field_reports
       WHERE kind = @kind AND status = 'active' AND hidden = 0
         AND (expires_at IS NULL OR expires_at > @now)
         AND lat BETWEEN @s AND @n AND lng BETWEEN @w AND @e`,
    )
    .all({ kind, now: Date.now(), s: lat - dLat, n: lat + dLat, w: lng - dLng, e: lng + dLng }) as FieldReportRowFull[];
  return rows
    .map((r) => ({ ...r, distance_m: distanceMeters({ lng, lat }, { lng: r.lng, lat: r.lat }) }))
    .filter((r) => r.distance_m <= radiusM)
    .sort((a, b) => a.distance_m - b.distance_m)
    .slice(0, limit);
}

/** Notifica l'autore (se diverso dall'attore). Dedup per attore+segnalazione+tipo. */
export function notifyReportAuthor(
  report: FieldReportRow,
  actor: string,
  event: "confirmed" | "resolve_vote" | "resolved",
): void {
  const author = norm(report.author);
  const a = norm(actor);
  if (author === a) return;
  const db = getDb();
  migrateNotifications(db);
  const label = REPORT_KIND_LABELS[report.kind];
  addNotification(db, {
    username: author,
    actor: a,
    kind: event === "confirmed" ? "report_confirmed" : "report_resolved",
    title:
      event === "confirmed"
        ? `${a} ha confermato la tua segnalazione "${label}"`
        : event === "resolve_vote"
          ? `${a} segnala che "${label}" non c'è più`
          : `La tua segnalazione "${label}" è stata chiusa`,
    body:
      event === "confirmed"
        ? "Grazie: la segnalazione resta attiva più a lungo."
        : event === "resolve_vote"
          ? "Con un altro voto la segnalazione verrà chiusa."
          : "La community ha indicato che il problema non c'è più.",
    href: null,
    dedupKey: `report:${event}:${report.id}:${a}`,
    now: Date.now(),
  });
}

export { getFieldReport };
