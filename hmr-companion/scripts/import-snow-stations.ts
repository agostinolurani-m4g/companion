/**
 * Importa l'anagrafica delle stazioni con neve misurata (SLF IMIS, GeoSphere Austria, ARPA Lombardia,
 * Provincia di Bolzano, Meteotrentino, MeteoSvizzera SwissMetNet) e, con --obs, anche le ultime letture (HS, HN24/72 derivati, temperatura).
 *
 *   npm run import:snow-stations
 *   npm run import:snow-stations -- --obs
 *   npm run import:snow-stations -- --obs --provider=slf,bolzano
 *
 * Idempotente (upsert). Licenze e attribuzioni sono salvate per stazione.
 */
import { getDb, getDbPath } from "../src/lib/db";
import { fetchLombardiaObservations, fetchLombardiaStations } from "../src/lib/snow-stations/providers/arpa-lombardia";
import { fetchBolzanoObservations, fetchBolzanoStations } from "../src/lib/snow-stations/providers/bolzano";
import { fetchGeosphereObservations, fetchGeosphereStations } from "../src/lib/snow-stations/providers/geosphere";
import { sleep, type SnowObservation, type StationMeta } from "../src/lib/snow-stations/providers/shared";
import { fetchSwissObservations, fetchSwissStations } from "../src/lib/snow-stations/providers/meteoswiss";
import { fetchTrentinoObservations, fetchTrentinoStations } from "../src/lib/snow-stations/providers/meteotrentino";
import { fetchSlfObservations, fetchSlfStations } from "../src/lib/snow-stations/providers/slf";
import { migrateSnowStations, stationCodes, upsertSnowObservations, upsertSnowStations } from "../src/lib/snow-stations/store";
import type { SnowProviderId } from "../src/lib/snow-stations/types";

const PROVIDERS: Record<
  SnowProviderId,
  { stations: () => Promise<StationMeta[]>; obs: (codes: string[]) => Promise<SnowObservation[]> }
> = {
  slf: { stations: fetchSlfStations, obs: fetchSlfObservations },
  geosphere: { stations: () => fetchGeosphereStations(), obs: (c) => fetchGeosphereObservations(c) },
  "arpa-lombardia": { stations: fetchLombardiaStations, obs: (c) => fetchLombardiaObservations(c) },
  bolzano: { stations: () => fetchBolzanoStations(), obs: (c) => fetchBolzanoObservations(c) },
  meteotrentino: { stations: fetchTrentinoStations, obs: fetchTrentinoObservations },
  meteoswiss: { stations: fetchSwissStations, obs: fetchSwissObservations },
};

void (async () => {
  const withObs = process.argv.includes("--obs");
  const only = process.argv.find((a) => a.startsWith("--provider="))?.slice("--provider=".length).split(",");
  const db = getDb();
  migrateSnowStations(db);
  console.log(`DB: ${getDbPath()}`);

  for (const [id, p] of Object.entries(PROVIDERS) as [SnowProviderId, (typeof PROVIDERS)[SnowProviderId]][]) {
    if (only && !only.includes(id)) continue;
    try {
      const stations = await p.stations();
      upsertSnowStations(db, stations);
      console.log(`${id}: ${stations.length} stazioni`);
      if (withObs) {
        const obs = await p.obs(stationCodes(db, id));
        upsertSnowObservations(db, obs);
        const fresh = obs.filter((o) => Date.now() - o.observedAt < 48 * 3_600_000).length;
        console.log(`${id}: ${obs.length} letture (${fresh} entro 48 h)`);
        const sample = obs[0];
        if (sample) console.log(`  es. ${sample.code}: HS ${sample.hsCm} cm, HN24 ${sample.hn24Cm}, HN72 ${sample.hn72Cm}, T ${sample.taC} °C, ${new Date(sample.observedAt).toISOString()}`);
      }
    } catch (e) {
      console.error(`${id}: errore`, e instanceof Error ? e.message : e);
    }
    await sleep(500);
  }
})();
