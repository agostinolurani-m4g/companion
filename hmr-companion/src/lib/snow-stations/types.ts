/**
 * Stazioni automatiche con neve MISURATA (client-safe: nessun import di SQLite).
 * Integrano la griglia neve modellata (`snow-depth.ts`) con dati reali: HS, neve fresca 24/72 h, temperatura.
 */

export type SnowProviderId = "slf" | "geosphere" | "arpa-lombardia" | "bolzano" | "meteotrentino" | "meteoswiss";

export type SnowProviderInfo = {
  id: SnowProviderId;
  label: string;
  license: string;
  attribution: string;
  sourceUrl: string;
};

/** Fonti attive con licenza (tutte riutilizzabili anche commercialmente, con attribuzione dove richiesta). */
export const SNOW_PROVIDERS: Record<SnowProviderId, SnowProviderInfo> = {
  slf: {
    id: "slf",
    label: "SLF IMIS",
    license: "CC BY 4.0",
    attribution: "WSL Institute for Snow and Avalanche Research SLF (www.slf.ch)",
    sourceUrl: "https://www.slf.ch/en/services-and-products/slf-data-service",
  },
  geosphere: {
    id: "geosphere",
    label: "GeoSphere Austria",
    license: "CC BY 4.0",
    attribution: "GeoSphere Austria (data.hub.geosphere.at)",
    sourceUrl: "https://data.hub.geosphere.at/dataset/tawes-v1-10min",
  },
  "arpa-lombardia": {
    id: "arpa-lombardia",
    label: "ARPA Lombardia",
    license: "CC0 1.0",
    attribution: "ARPA - Regione Lombardia (dati.lombardia.it)",
    sourceUrl: "https://www.dati.lombardia.it/Ambiente/Stazioni-Idro-Nivo-Meteorologiche/nf78-nj6b",
  },
  bolzano: {
    id: "bolzano",
    label: "Provincia di Bolzano",
    license: "CC0 1.0",
    attribution: "Provincia autonoma di Bolzano - Servizio meteorologico, via Open Data Hub",
    sourceUrl: "https://opendatahub.com/datasets/meteorology/",
  },
  meteotrentino: {
    id: "meteotrentino",
    label: "Meteotrentino",
    license: "CC BY 4.0",
    attribution: "Provincia autonoma di Trento - Meteotrentino (dati.meteotrentino.it)",
    sourceUrl: "https://dati.trentino.it/dataset/dati-recenti-dei-campi-neve",
  },
  meteoswiss: {
    id: "meteoswiss",
    label: "MeteoSvizzera SwissMetNet",
    license: "CC BY 4.0 (OGD-CH)",
    attribution: "Federal Office of Meteorology and Climatology MeteoSwiss (data.geo.admin.ch)",
    sourceUrl: "https://data.geo.admin.ch/browser/#/collections/ch.meteoschweiz.ogd-smn",
  },
};

/** Una lettura più vecchia di 48 h è considerata non aggiornata. */
export const SNOW_STALE_MS = 48 * 60 * 60 * 1000;

export type SnowStationDto = {
  id: string;
  provider: SnowProviderId;
  code: string;
  name: string;
  lat: number;
  lng: number;
  /** Quota stazione (m); null se la fonte non la pubblica. */
  elevation_m: number | null;
  distance_km: number;
  license: string;
  attribution: string;
  source_url: string;
  /** Ultima lettura (null se non ancora scaricata). */
  hs_cm: number | null;
  hn24_cm: number | null;
  hn72_cm: number | null;
  ta_c: number | null;
  /** Istante della lettura (ms epoch UTC). */
  observed_at: number | null;
};

export type SnowStationsPayload = {
  stations: SnowStationDto[];
  /** Fonti presenti nei risultati (per le attribuzioni in calce). */
  providers: SnowProviderInfo[];
  fetched_at: number;
};

/** Distanza (km) tra due punti WGS84. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0088;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function isStale(observedAt: number | null, now = Date.now()): boolean {
  return observedAt == null || now - observedAt > SNOW_STALE_MS;
}

/** "10 min fa", "3 h fa", "2 giorni fa". */
export function fmtAge(observedAt: number | null, now = Date.now()): string {
  if (observedAt == null) return "n.d.";
  const min = Math.max(0, Math.round((now - observedAt) / 60_000));
  if (min < 60) return `${Math.max(1, min)} min fa`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h fa`;
  return `${Math.round(h / 24)} giorni fa`;
}

export function fmtCm(v: number | null): string {
  return v == null ? "n.d." : `${Math.round(v)} cm`;
}

export function fmtTemp(v: number | null): string {
  return v == null ? "n.d." : `${v.toFixed(1).replace(".", ",")} °C`;
}

/** Differenza di quota rispetto al punto di riferimento: "+120 m" / "-80 m" (null se manca la quota). */
export function fmtElevationDiff(stationM: number | null, refM: number | null): string | null {
  if (stationM == null || refM == null) return null;
  const d = Math.round(stationM - refM);
  return `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)} m`;
}
