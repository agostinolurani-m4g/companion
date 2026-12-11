import { fetchLombardiaObservations, fetchLombardiaStations } from "@/lib/snow-stations/providers/arpa-lombardia";
import { fetchBolzanoObservations, fetchBolzanoStations } from "@/lib/snow-stations/providers/bolzano";
import { fetchGeosphereObservations, fetchGeosphereStations } from "@/lib/snow-stations/providers/geosphere";
import { fetchSwissObservations, fetchSwissStations } from "@/lib/snow-stations/providers/meteoswiss";
import { fetchTrentinoObservations, fetchTrentinoStations } from "@/lib/snow-stations/providers/meteotrentino";
import type { SnowObservation, StationMeta } from "@/lib/snow-stations/providers/shared";
import { fetchSlfObservations, fetchSlfStations } from "@/lib/snow-stations/providers/slf";
import type { SnowProviderId } from "@/lib/snow-stations/types";

/** Registro dei provider: anagrafica + ultime letture (con serie recente: alimenta anche lo storico giornaliero). */
export const SNOW_PROVIDER_FETCHERS: Record<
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
