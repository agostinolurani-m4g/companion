/**
 * Importa i waypoint camptocamp (rifugi, gîtes, bivacchi, passi, vette, punti di accesso) come feature outdoor
 * e salva le associazioni itinerario ↔ waypoint (`c2c_route_waypoints`) per «dove si parte».
 *
 * Uso:
 *   npm run import:c2c:waypoints
 *   C2C_WAYPOINT_TYPES=access,hut C2C_PAUSE_MS=500 npm run import:c2c:waypoints
 *   C2C_WAYPOINT_BBOX=6.8,45.4,7.95,46.0 HMR_DB_PATH=/tmp/prova.db npm run import:c2c:waypoints
 *
 * Variabili: C2C_WAYPOINT_TYPES (default hut,gite,shelter,access,pass,summit), C2C_PAUSE_MS (default 400),
 * C2C_WAYPOINT_DETAIL=0 per saltare i dettagli (nessun contatto/associazione), C2C_WAYPOINT_REFRESH=1 per
 * rileggere anche i dettagli già salvati, C2C_WAYPOINT_BBOX=ovest,sud,est,nord (WGS84) per limitare l'area.
 * Va lanciato DOPO outdoor:import (il collegamento usa le feature OSM presenti). Idempotente e riprendibile.
 * Dettaglio: 1 richiesta per rifugio/gîte/bivacco/accesso (contiene gli itinerari collegati).
 */
import {
  C2C_COVERAGE_BBOXES,
  getWaypoint,
  searchRoutesByWaypoint,
  searchWaypoints,
  tileBbox,
  wgs84BboxTo3857,
  type C2cBbox3857,
  type C2cWaypointDetail,
} from "../src/lib/camptocamp";
import { getDb, getDbPath } from "../src/lib/db";
import { migrateC2cWaypoints } from "../src/lib/outdoor/c2c-waypoints-store";
import { importC2cWaypoints } from "../src/lib/outdoor/enrich";
import {
  C2C_DEFAULT_WAYPOINT_TYPES,
  C2C_DETAIL_WAYPOINT_TYPES,
  parseC2cWaypoint,
  type C2cWaypoint,
} from "../src/lib/outdoor/sources/camptocamp-waypoints";
import { migrateOutdoorStore } from "../src/lib/outdoor/store";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

void (async () => {
  const types = (process.env.C2C_WAYPOINT_TYPES ?? C2C_DEFAULT_WAYPOINT_TYPES.join(","))
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const pauseMs = Number(process.env.C2C_PAUSE_MS ?? 400) || 400;
  const withDetail = process.env.C2C_WAYPOINT_DETAIL !== "0";
  const refresh = process.env.C2C_WAYPOINT_REFRESH === "1";

  let areas: { label: string; bbox: C2cBbox3857 }[] = C2C_COVERAGE_BBOXES;
  const bboxEnv = process.env.C2C_WAYPOINT_BBOX?.split(",").map(Number);
  if (bboxEnv?.length === 4 && bboxEnv.every(Number.isFinite)) {
    areas = [{ label: "bbox", bbox: wgs84BboxTo3857(bboxEnv[0], bboxEnv[1], bboxEnv[2], bboxEnv[3]) }];
  }

  const db = getDb();
  migrateOutdoorStore(db);
  migrateC2cWaypoints(db);
  console.log(`[c2c-wp] DB ${getDbPath()} — tipi ${types.join(",")} — dettagli ${withDetail ? "si" : "no"} — pausa ${pauseMs} ms`);

  const hasDetail = db.prepare(`SELECT detail_at FROM c2c_waypoints WHERE waypoint_id = ?`);
  const totals: Record<string, { fetched: number; linked: number; created: number; skipped: number }> = {};
  let detailReqs = 0;

  for (const type of types) {
    const seen = new Set<number>();
    for (const area of areas) {
      let tiles;
      try {
        tiles = await tileBbox(area.bbox, async (b) => (await searchWaypoints(type, b, { limit: 0 })).total);
      } catch (e) {
        console.warn(`[c2c-wp] ${type} · ${area.label}: conteggio fallito`, e instanceof Error ? e.message : e);
        continue;
      }
      await sleep(pauseMs);
      console.log(`[c2c-wp] ${type} · ${area.label}: ${tiles.reduce((n, x) => n + x.total, 0)} waypoint in ${tiles.length} riquadri`);
      for (const tile of tiles) {
        for (let offset = 0; offset < tile.total; offset += 100) {
          let page;
          try {
            page = await searchWaypoints(type, tile.bbox, { limit: 100, offset });
          } catch (e) {
            console.warn(`[c2c-wp] ${type} offset ${offset}:`, e instanceof Error ? e.message : e);
            break;
          }
          if (!page.documents.length) break;
          const batch: C2cWaypoint[] = [];
          for (const doc of page.documents) {
            if (seen.has(doc.document_id)) continue;
            seen.add(doc.document_id);
            let parsed = parseC2cWaypoint(doc);
            if (!parsed) continue;
            const known = hasDetail.get(doc.document_id) as { detail_at: number | null } | undefined;
            if (withDetail && C2C_DETAIL_WAYPOINT_TYPES.has(type) && (refresh || !known?.detail_at)) {
              await sleep(pauseMs);
              try {
                const d: C2cWaypointDetail = await getWaypoint(doc.document_id);
                detailReqs++;
                const all = d.associations?.all_routes;
                // `all_routes` può essere troncato: completa con /routes?w=.
                if (all && all.total != null && all.documents && all.total > all.documents.length) {
                  const docs = [...all.documents];
                  while (docs.length < all.total) {
                    await sleep(pauseMs);
                    const more = await searchRoutesByWaypoint(doc.document_id, { offset: docs.length });
                    if (!more.documents.length) break;
                    docs.push(...more.documents);
                  }
                  all.documents = docs;
                }
                parsed = parseC2cWaypoint(d) ?? parsed;
              } catch (e) {
                console.warn(`[c2c-wp] dettaglio ${doc.document_id}:`, e instanceof Error ? e.message : e);
              }
            }
            batch.push(parsed);
          }
          const s = importC2cWaypoints(db, batch);
          for (const [t, v] of Object.entries(s)) {
            const tot = (totals[t] ??= { fetched: 0, linked: 0, created: 0, skipped: 0 });
            tot.fetched += v.fetched;
            tot.linked += v.linked;
            tot.created += v.created;
            tot.skipped += v.skipped;
          }
          console.log(`[c2c-wp] ${type}: ${seen.size}/${tiles.reduce((n, x) => n + x.total, 0)} letti (${detailReqs} dettagli)`);
          await sleep(pauseMs);
        }
      }
    }
  }

  const rw = db.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT route_id) AS r FROM c2c_route_waypoints`).get() as {
    n: number;
    r: number;
  };
  console.log(`[c2c-wp] totale per tipo: ${JSON.stringify(totals)}`);
  console.log(`[c2c-wp] associazioni itinerario↔waypoint: ${rw.n} su ${rw.r} itinerari`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
