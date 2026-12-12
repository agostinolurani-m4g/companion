import { getConditionsCache, setConditionsCache } from "@/lib/db";
import { fetchJson } from "@/lib/snow-stations/providers/shared";
import type { Driver } from "@/lib/snow-forecast/model";
import { addDay } from "@/lib/snow-forecast/model";

/**
 * Driver meteo giornalieri (neve fresca prevista/rianalizzata in cm, temperatura media a 2 m) da Open-Meteo,
 * alla quota della stazione. Passato: archive API (ERA5, ritardo ~5 giorni) + forecast API con `past_days` per i giorni
 * più recenti; futuro: forecast API. Open-Meteo: CC BY 4.0, uso non commerciale gratuito (commerciale: piano a pagamento).
 */
const TTL_MS = 6 * 3_600_000;

type OmDaily = { time?: string[]; snowfall_sum?: (number | null)[]; temperature_2m_mean?: (number | null)[] };

function toMap(d: OmDaily | undefined, into: Map<string, Driver>): void {
  if (!d?.time) return;
  d.time.forEach((day, i) => {
    const sf = d.snowfall_sum?.[i];
    const t = d.temperature_2m_mean?.[i];
    if (sf == null || t == null) return;
    into.set(day, { snowfallCm: sf, tMeanC: t });
  });
}

function loc(lat: number, lng: number, ele: number | null): string {
  return `latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}${ele != null ? `&elevation=${Math.round(ele)}` : ""}`;
}

/** Driver per [fromDay, today + 3 giorni] (YYYY-MM-DD, `today` incluso come ultimo giorno osservato). */
export async function fetchDrivers(
  lat: number,
  lng: number,
  ele: number | null,
  fromDay: string,
  today: string,
): Promise<Map<string, Driver>> {
  const key = `snow-forecast:drivers:v1:${lat.toFixed(2)},${lng.toFixed(2)},${Math.round((ele ?? 0) / 50)}:${fromDay}:${today}`;
  const hit = getConditionsCache(key);
  if (hit) return new Map(JSON.parse(hit) as [string, Driver][]);
  const out = new Map<string, Driver>();
  const daily = "snowfall_sum,temperature_2m_mean";
  const archiveEnd = addDay(today, -7);
  if (fromDay <= archiveEnd) {
    const j = await fetchJson<{ daily?: OmDaily }>(
      `https://archive-api.open-meteo.com/v1/archive?${loc(lat, lng, ele)}&start_date=${fromDay}&end_date=${archiveEnd}&daily=${daily}&timezone=Europe%2FRome`,
      { timeoutMs: 30_000 },
    );
    toMap(j.daily, out);
  }
  const f = await fetchJson<{ daily?: OmDaily }>(
    `https://api.open-meteo.com/v1/forecast?${loc(lat, lng, ele)}&past_days=7&forecast_days=4&daily=${daily}&timezone=Europe%2FRome`,
    { timeoutMs: 30_000 },
  );
  toMap(f.daily, out);
  setConditionsCache(key, JSON.stringify([...out.entries()]), TTL_MS);
  return out;
}
