import { collectBulletinArchive } from "@/lib/avalanche-bulletin";
import { getDb } from "@/lib/db";
import { installDailySink, rollupObservationsToDaily } from "@/lib/snow-stations/daily";
import { SNOW_PROVIDER_FETCHERS } from "@/lib/snow-stations/providers";
import { sleep } from "@/lib/snow-stations/providers/shared";
import { migrateSnowStations, stationCodes, upsertSnowObservations, upsertSnowStations } from "@/lib/snow-stations/store";
import type { SnowProviderId } from "@/lib/snow-stations/types";

export type CollectResult = {
  providers: Record<string, { stations: number; observations: number; error?: string }>;
  bulletins: { files: number; rows: number; error?: string };
  rolledUpDays: number;
  durationMs: number;
};

/**
 * Raccolta dello storico: rinfresca TUTTE le stazioni di tutti i provider (non solo quelle vicine a un punto),
 * aggiorna gli aggregati giornalieri (via hook sulle serie scaricate) e archivia i bollettini valanghe di oggi e domani.
 * Idempotente: si può lanciare ogni 1-3 ore.
 */
export async function collectSnowHistory(opts: { providers?: SnowProviderId[]; refreshStations?: boolean } = {}): Promise<CollectResult> {
  const t0 = Date.now();
  const db = getDb();
  migrateSnowStations(db);
  installDailySink(db);
  const result: CollectResult = { providers: {}, bulletins: { files: 0, rows: 0 }, rolledUpDays: 0, durationMs: 0 };

  result.rolledUpDays = rollupObservationsToDaily(db); // prima che la potatura a 7 giorni li cancelli

  for (const [id, p] of Object.entries(SNOW_PROVIDER_FETCHERS) as [SnowProviderId, (typeof SNOW_PROVIDER_FETCHERS)[SnowProviderId]][]) {
    if (opts.providers && !opts.providers.includes(id)) continue;
    const entry = { stations: 0, observations: 0 } as CollectResult["providers"][string];
    result.providers[id] = entry;
    try {
      let codes = stationCodes(db, id);
      if (!codes.length || opts.refreshStations) {
        upsertSnowStations(db, await p.stations());
        codes = stationCodes(db, id);
      }
      entry.stations = codes.length;
      const obs = await p.obs(codes);
      upsertSnowObservations(db, obs);
      entry.observations = obs.length;
    } catch (e) {
      entry.error = e instanceof Error ? e.message : String(e);
    }
    await sleep(500);
  }

  try {
    result.bulletins = await collectBulletinArchive();
  } catch (e) {
    result.bulletins = { files: 0, rows: 0, error: e instanceof Error ? e.message : String(e) };
  }
  result.durationMs = Date.now() - t0;
  return result;
}
