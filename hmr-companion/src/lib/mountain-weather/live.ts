import { getConditionsCache, setConditionsCache } from "@/lib/db";
import { findEawsRegion } from "@/lib/avalanche-bulletin";
import { BZ_URL, parseBolzanoWeather } from "@/lib/mountain-weather/providers/bolzano";
import {
  MA_FEED_BASE,
  maCountriesForPoint,
  parseMeteoAlarmCountry,
  warningsForPoint,
  type MaCountry,
  type MaRawWarning,
} from "@/lib/mountain-weather/providers/meteoalarm";
import {
  emptyPayload,
  METEOALARM_ATTRIBUTION,
  METEOALARM_URL,
  type MountainWeatherBulletin,
  type MountainWeatherPayload,
} from "@/lib/mountain-weather/types";

const BULLETIN_TTL_MS = 90 * 60 * 1000;
const WARNINGS_TTL_MS = 30 * 60 * 1000;
const UA = "hmr-companion/0.1";

export type BulletinProviderId = "bolzano";

/** Fornitori di bollettino testuale che coprono il punto (regionId = micro-regione EAWS, se nota). */
export function bulletinProvidersFor(regionId: string | null): BulletinProviderId[] {
  return regionId?.startsWith("IT-32-BZ") ? ["bolzano"] : [];
}

async function loadBolzano(): Promise<MountainWeatherBulletin | null> {
  const key = "mountain-weather:bz:v1";
  const cached = getConditionsCache(key);
  if (cached) {
    try {
      return JSON.parse(cached) as MountainWeatherBulletin;
    } catch {
      /* riscarica */
    }
  }
  // italiano se disponibile, altrimenti tedesco
  for (const lang of ["it", "de"]) {
    try {
      const res = await fetch(`${BZ_URL}?language=${lang}`, {
        headers: { Accept: "application/json", "User-Agent": UA },
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) continue;
      const b = parseBolzanoWeather(await res.json());
      if (b) {
        setConditionsCache(key, JSON.stringify(b), BULLETIN_TTL_MS);
        return b;
      }
    } catch {
      /* prova la lingua successiva */
    }
  }
  return null;
}

async function loadMeteoAlarm(country: MaCountry, now: number): Promise<MaRawWarning[] | null> {
  const key = `mountain-weather:ma:${country.id}:v1`;
  const cached = getConditionsCache(key);
  if (cached) {
    try {
      return (JSON.parse(cached) as MaRawWarning[]).filter((w) => !w.expires || Date.parse(w.expires) > now);
    } catch {
      /* riscarica */
    }
  }
  try {
    const res = await fetch(MA_FEED_BASE + country.feed, {
      headers: { Accept: "application/json", "User-Agent": UA },
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) return null;
    const list = parseMeteoAlarmCountry(await res.json(), country, now);
    setConditionsCache(key, JSON.stringify(list), WARNINGS_TTL_MS);
    return list;
  } catch {
    return null;
  }
}

/**
 * Bollettino meteo montagna per un punto: testo ufficiale dei servizi regionali (dove c'è un feed aperto)
 * e allerte MeteoAlarm fuori Italia. Fuori copertura: payload vuoto.
 */
export async function mountainWeatherFor(lat: number, lng: number, now = Date.now()): Promise<MountainWeatherPayload> {
  let regionId: string | null = null;
  try {
    regionId = findEawsRegion(lat, lng, now)?.id ?? null;
  } catch {
    regionId = null;
  }
  const countries = maCountriesForPoint(lat, lng);
  const providers = bulletinProvidersFor(regionId);
  if (!providers.length && !countries.length) return emptyPayload();

  const [bulletins, warningSets] = await Promise.all([
    Promise.all(providers.map(() => loadBolzano())),
    Promise.all(
      countries.map(async (c) => {
        const raw = await loadMeteoAlarm(c, now);
        return raw ? warningsForPoint(raw, c, lat, lng, now) : [];
      }),
    ),
  ]);
  return {
    bulletins: bulletins.filter((b): b is MountainWeatherBulletin => b != null),
    warnings: warningSets.flat().sort((a, b) => b.level - a.level),
    warnings_source: countries.length
      ? { label: countries.map((c) => c.label).join(", "), attribution: METEOALARM_ATTRIBUTION, url: METEOALARM_URL }
      : null,
  };
}
