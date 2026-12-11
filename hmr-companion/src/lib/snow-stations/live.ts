import { getConditionsCache, getDb, setConditionsCache } from "@/lib/db";
import { fetchLombardiaObservations } from "@/lib/snow-stations/providers/arpa-lombardia";
import { fetchBolzanoObservations } from "@/lib/snow-stations/providers/bolzano";
import { fetchGeosphereObservations } from "@/lib/snow-stations/providers/geosphere";
import { fetchSwissObservations } from "@/lib/snow-stations/providers/meteoswiss";
import { fetchTrentinoObservations } from "@/lib/snow-stations/providers/meteotrentino";
import { fetchSlfObservations } from "@/lib/snow-stations/providers/slf";
import type { SnowObservation } from "@/lib/snow-stations/providers/shared";
import { installDailySink } from "@/lib/snow-stations/daily";
import { migrateSnowStations, stationsNear, upsertSnowObservations } from "@/lib/snow-stations/store";
import {
  SNOW_PROVIDERS,
  type SnowProviderId,
  type SnowStationDto,
  type SnowStationsPayload,
} from "@/lib/snow-stations/types";

/** Le letture cambiano ogni 10-60 min: un'ora di cache basta e non martella le API. */
const OBS_TTL_MS = 60 * 60 * 1000;

const FETCHERS: Record<SnowProviderId, (codes: string[]) => Promise<SnowObservation[]>> = {
  slf: fetchSlfObservations,
  geosphere: (c) => fetchGeosphereObservations(c),
  "arpa-lombardia": (c) => fetchLombardiaObservations(c),
  bolzano: (c) => fetchBolzanoObservations(c),
  meteotrentino: fetchTrentinoObservations,
  meteoswiss: fetchSwissObservations,
};

let migrated = false;

/**
 * Stazioni con neve misurata vicino a un punto (default 25 km, max 5), ordinate per distanza.
 * Le letture mancanti o scadute (> 1 h) si rinfrescano dalle API dei provider; se falliscono
 * si restituisce l'ultimo valore salvato in SQLite.
 */
export async function nearestStations(
  lat: number,
  lng: number,
  opts: { radiusKm?: number; limit?: number } = {},
): Promise<SnowStationsPayload> {
  const radiusKm = opts.radiusKm ?? 25;
  const limit = opts.limit ?? 5;
  const db = getDb();
  if (!migrated) {
    migrateSnowStations(db);
    installDailySink(db); // ogni serie scaricata alimenta anche lo storico giornaliero
    migrated = true;
  }
  const now = Date.now();
  const found = stationsNear(db, lat, lng, radiusKm, limit);

  // quali stazioni vanno rinfrescate (cache per stazione, così regioni diverse non si invalidano a vicenda)
  const stale = found.filter((s) => getConditionsCache(`snow-stations:obs:v1:${s.id}`) == null);
  if (stale.length) {
    const byProvider = new Map<SnowProviderId, string[]>();
    for (const s of stale) byProvider.set(s.provider, [...(byProvider.get(s.provider) ?? []), s.code]);
    await Promise.all(
      [...byProvider.entries()].map(async ([provider, codes]) => {
        try {
          const obs = await FETCHERS[provider](codes);
          upsertSnowObservations(db, obs, now);
          // la cache si imposta anche per le stazioni senza dati: niente ritentativi a ogni richiesta
          for (const c of codes) setConditionsCache(`snow-stations:obs:v1:${provider}:${c}`, "1", OBS_TTL_MS);
        } catch {
          /* API non raggiungibile: restano i dati già salvati */
        }
      }),
    );
  }

  const stations: SnowStationDto[] = stale.length ? stationsNear(db, lat, lng, radiusKm, limit) : found;
  const used = new Set(stations.map((s) => s.provider));
  return {
    stations,
    providers: [...used].map((p) => SNOW_PROVIDERS[p]),
    fetched_at: now,
  };
}
