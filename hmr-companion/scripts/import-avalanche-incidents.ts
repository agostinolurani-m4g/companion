/**
 * Importa gli incidenti da valanga storici in SQLite (idempotente).
 *
 *   npm run import:avalanche-incidents
 *   C2C_XREPORTS=1 npm run import:avalanche-incidents   # include i rapporti camptocamp (CC-BY-NC-ND, non commerciali)
 *
 * Fonti con licenza riusabile: SLF/EnviDat (CC BY 4.0). camptocamp solo con C2C_XREPORTS=1.
 */
import { getDb, getDbPath } from "../src/lib/db";
import { migrateAvalancheIncidents, upsertIncidents } from "../src/lib/avalanche-incidents/store";
import { fetchSlfIncidents } from "../src/lib/avalanche-incidents/sources/slf";
import { fetchC2cXreportIncidents } from "../src/lib/avalanche-incidents/sources/c2c-xreports";

void (async () => {
  const db = getDb();
  migrateAvalancheIncidents(db);
  console.log(`[avalanche-incidents] DB ${getDbPath()}`);
  const slf = await fetchSlfIncidents();
  console.log(`[avalanche-incidents] SLF: ${upsertIncidents(db, slf)} righe`);
  if (process.env.C2C_XREPORTS === "1") {
    const c2c = await fetchC2cXreportIncidents();
    console.log(`[avalanche-incidents] camptocamp xreports: ${upsertIncidents(db, c2c)} righe`);
  } else {
    console.log("[avalanche-incidents] camptocamp xreports saltati (C2C_XREPORTS!=1)");
  }
  const n = db.prepare(`SELECT source, COUNT(*) AS n FROM avalanche_incidents GROUP BY source`).all();
  console.log(`[avalanche-incidents] in DB: ${JSON.stringify(n)}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
