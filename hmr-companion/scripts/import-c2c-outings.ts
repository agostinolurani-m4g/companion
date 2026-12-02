/**
 * Importa le uscite camptocamp (relazioni datate con condizioni, segnali di valanga, traccia GPS)
 * nelle aree di copertura, per attività e intervallo di date.
 *
 *   npm run import:c2c:outings
 *   C2C_OUTING_ACTS=skitouring,snowshoeing C2C_OUTINGS_SINCE=2024-10-01 npm run import:c2c:outings
 *   C2C_OUTINGS_DETAIL=0 npm run import:c2c:outings     # solo elenco (niente testi/tracce): molto più veloce
 *
 * Licenza uscite: CC-BY-NC-ND 3.0 (salvata riga per riga). Idempotente: i dettagli già scaricati
 * si riscaricano solo per le uscite degli ultimi 3 giorni (l'autore può ancora modificarle).
 */
import {
  C2C_COVERAGE_BBOXES,
  getOuting,
  searchOutings,
  tileBbox,
  type C2cActivity,
  type C2cBbox3857,
} from "../src/lib/camptocamp";
import { getDb, getDbPath } from "../src/lib/db";
import { outingDetailAt, upsertOutingDetail, upsertOutingSummary } from "../src/lib/c2c-outings/store";
import { sleep } from "./lib/c2c-import";

const ACTS = (process.env.C2C_OUTING_ACTS ?? "skitouring,snowshoeing")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean) as C2cActivity[];
const PAUSE_MS = Number(process.env.C2C_PAUSE_MS ?? 400);
const WITH_DETAIL = process.env.C2C_OUTINGS_DETAIL !== "0";

/** Default: inizio della stagione invernale precedente (1° ottobre). */
function defaultSince(now = new Date()): string {
  const y = now.getUTCMonth() >= 9 ? now.getUTCFullYear() - 1 : now.getUTCFullYear() - 2;
  return `${y}-10-01`;
}

const SINCE = process.env.C2C_OUTINGS_SINCE ?? defaultSince();
const UNTIL = new Date().toISOString().slice(0, 10);
const DATE = `${SINCE},${UNTIL}`;
const RECENT_MS = 3 * 86_400_000;

async function main() {
  const db = getDb();
  console.log(`[c2c-outings] DB ${getDbPath()} · ${ACTS.join(",")} · ${DATE} · dettaglio ${WITH_DETAIL ? "sì" : "no"}`);
  const totals = { listed: 0, details: 0, detailErrors: 0 };
  for (const act of ACTS) {
    const tiles: C2cBbox3857[] = [];
    for (const area of C2C_COVERAGE_BBOXES) {
      const t = await tileBbox(area.bbox, async (b) => (await searchOutings({ act, bbox: b, date: DATE, limit: 1 })).total);
      console.log(`[c2c-outings] ${act} · ${area.label}: ${t.reduce((n, x) => n + x.total, 0)} uscite in ${t.length} riquadri`);
      tiles.push(...t.map((x) => x.bbox));
    }
    const seen = new Set<number>();
    for (const bbox of tiles) {
      for (let offset = 0; ; offset += 100) {
        let page;
        try {
          page = await searchOutings({ act, bbox, date: DATE, limit: 100, offset });
        } catch (e) {
          console.warn(`[c2c-outings] ${act} offset ${offset}:`, e instanceof Error ? e.message : e);
          break;
        }
        const now = Date.now();
        const fresh = page.documents.filter((o) => !seen.has(o.document_id));
        db.transaction(() => {
          for (const o of fresh) {
            seen.add(o.document_id);
            upsertOutingSummary(db, o, now);
          }
        })();
        totals.listed += fresh.length;
        if (WITH_DETAIL) {
          for (const o of fresh) {
            const at = outingDetailAt(db, o.document_id);
            const recent = now - Date.parse(`${o.date_end ?? o.date_start}T23:59:59Z`) < RECENT_MS;
            if (at != null && !recent) continue;
            await sleep(PAUSE_MS);
            try {
              upsertOutingDetail(db, await getOuting(o.document_id));
              totals.details++;
            } catch (e) {
              totals.detailErrors++;
              console.warn(`[c2c-outings] dettaglio ${o.document_id}:`, e instanceof Error ? e.message : e);
            }
          }
        }
        if (totals.listed % 1000 < fresh.length) console.log(`[c2c-outings] ${JSON.stringify(totals)}`);
        if (page.documents.length === 0 || offset + 100 >= page.total) break;
        await sleep(PAUSE_MS);
      }
    }
  }
  const n = db.prepare(`SELECT COUNT(*) AS n, SUM(has_track) AS t, SUM(detail_at IS NOT NULL) AS d FROM c2c_outings`).get();
  console.log(`[c2c-outings] fatto: ${JSON.stringify(totals)} · in DB: ${JSON.stringify(n)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
