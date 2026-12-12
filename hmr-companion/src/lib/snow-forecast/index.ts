import type Database from "better-sqlite3";
import { getConditionsCache, setConditionsCache } from "@/lib/db";
import { dailyForStation, romeDay } from "@/lib/snow-stations/daily";
import { fetchDrivers } from "@/lib/snow-forecast/drivers";
import { addDay, backtest, fitModel, forecastPath, type BacktestResult, type DayHs, type ModelParams } from "@/lib/snow-forecast/model";

/** Giorni minimi di HS nella stagione per tentare la previsione. */
export const MIN_HISTORY_DAYS = 30;

export type StationForecast =
  | { status: "ok"; hsNow: number; baseDay: string; horizons: { hours: 24 | 48 | 72; hsCm: number }[]; params: ModelParams; backtest: BacktestResult }
  | { status: "insufficient"; reason: string; backtest?: BacktestResult };

const SEASON_DAYS = 200;

/**
 * Previsione sperimentale HS a 24/48/72 h per una stazione. Mostrata solo se lo storico è sufficiente e il backtest
 * (parametri stimati sul 60% iniziale, valutati sul resto) batte la persistenza; altrimenti `insufficient`.
 */
export async function forecastForStation(db: Database.Database, stationId: string, now = Date.now()): Promise<StationForecast> {
  const cacheKey = `snow-forecast:station:v1:${stationId}:${romeDay(now)}`;
  const hit = getConditionsCache(cacheKey);
  if (hit) return JSON.parse(hit) as StationForecast;

  const st = db.prepare(`SELECT lat, lng, elevation_m FROM snow_stations WHERE id = ?`).get(stationId) as
    | { lat: number; lng: number; elevation_m: number | null }
    | undefined;
  if (!st) return { status: "insufficient", reason: "stazione sconosciuta" };
  const today = romeDay(now);
  const from = addDay(today, -SEASON_DAYS);
  const rows = dailyForStation(db, stationId, from, today).filter((r) => r.hs_cm != null);
  const series: DayHs[] = rows.map((r) => ({ day: r.day, hs: r.hs_cm as number }));
  const result = await compute(st, series, today);
  setConditionsCache(cacheKey, JSON.stringify(result), 6 * 3_600_000);
  return result;
}

async function compute(
  st: { lat: number; lng: number; elevation_m: number | null },
  series: DayHs[],
  today: string,
): Promise<StationForecast> {
  if (series.length < MIN_HISTORY_DAYS) return { status: "insufficient", reason: `storico insufficiente (${series.length} giorni)` };
  const last = series[series.length - 1];
  if (last.day < addDay(today, -2)) return { status: "insufficient", reason: "dato di neve non aggiornato" };
  let drivers;
  try {
    drivers = await fetchDrivers(st.lat, st.lng, st.elevation_m, series[0].day, today);
  } catch {
    return { status: "insufficient", reason: "previsione meteo non disponibile" };
  }
  const bt = backtest(series, drivers);
  if (!bt.beats) return { status: "insufficient", reason: "il modello non batte la persistenza su questa stazione", backtest: bt };
  const params = fitModel(series, drivers);
  if (!params) return { status: "insufficient", reason: "storico insufficiente", backtest: bt };
  const future = [1, 2, 3].map((h) => drivers.get(addDay(last.day, h)));
  if (future.some((d) => !d)) return { status: "insufficient", reason: "previsione meteo incompleta", backtest: bt };
  const path = forecastPath(last.hs, future as NonNullable<(typeof future)[number]>[], params);
  return {
    status: "ok",
    hsNow: last.hs,
    baseDay: last.day,
    horizons: path.map((hs, i) => ({ hours: ([24, 48, 72] as const)[i], hsCm: Math.round(hs) })),
    params,
    backtest: bt,
  };
}
