/**
 * Backtest della previsione HS (24/48/72 h) contro la persistenza, sulle stazioni con storico sufficiente.
 *
 *   npm run backtest:snow
 *   npm run backtest:snow -- --min-days=30 --max-stations=40
 *
 * Usa Open-Meteo (archive + forecast) per neve e temperatura: rete richiesta, ~2 richieste per stazione.
 */
import { getDb } from "../src/lib/db";
import { fetchDrivers } from "../src/lib/snow-forecast/drivers";
import { addDay, backtest, type DayHs } from "../src/lib/snow-forecast/model";
import { dailyForStation, romeDay } from "../src/lib/snow-stations/daily";
import { sleep } from "../src/lib/snow-stations/providers/shared";
import { migrateSnowStations } from "../src/lib/snow-stations/store";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);

void (async () => {
  const db = getDb();
  migrateSnowStations(db);
  const minDays = Number(arg("min-days") ?? 30);
  const max = Number(arg("max-stations") ?? 40);
  const today = romeDay(Date.now());
  const from = addDay(today, -200);
  const stations = db
    .prepare(
      `SELECT s.id, s.name, s.lat, s.lng, s.elevation_m FROM snow_stations s
        JOIN (SELECT station_id, COUNT(*) n FROM snow_station_daily WHERE hs_cm IS NOT NULL AND day >= ? GROUP BY station_id HAVING n >= ?) d
          ON d.station_id = s.id ORDER BY d.n DESC LIMIT ?`,
    )
    .all(from, minDays, max) as { id: string; name: string; lat: number; lng: number; elevation_m: number | null }[];
  console.log(`${stations.length} stazioni con >= ${minDays} giorni di HS`);
  const tot = { n: 0, beats: 0, m: [0, 0, 0], p: [0, 0, 0], origins: 0 };
  for (const s of stations) {
    const series: DayHs[] = dailyForStation(db, s.id, from, today).filter((r) => r.hs_cm != null).map((r) => ({ day: r.day, hs: r.hs_cm as number }));
    try {
      const drivers = await fetchDrivers(s.lat, s.lng, s.elevation_m, series[0].day, today);
      const r = backtest(series, drivers);
      console.log(`${s.id} ${s.name}: origini ${r.origins}, MAE modello ${r.maeModel.join("/")} cm, persistenza ${r.maePersistence.join("/")} cm -> ${r.beats ? "BATTE" : "no"}`);
      if (r.origins) {
        tot.n++;
        tot.beats += r.beats ? 1 : 0;
        tot.origins += r.origins;
        r.maeModel.forEach((v, i) => (tot.m[i] += v));
        r.maePersistence.forEach((v, i) => (tot.p[i] += v));
      }
    } catch (e) {
      console.log(`${s.id}: errore ${e instanceof Error ? e.message : e}`);
    }
    await sleep(700);
  }
  if (tot.n) {
    const f = (a: number[]) => a.map((v) => (v / tot.n).toFixed(1)).join("/");
    console.log(`\nMedia su ${tot.n} stazioni (${tot.origins} origini): MAE 24/48/72 h modello ${f(tot.m)} cm vs persistenza ${f(tot.p)} cm; batte la persistenza in ${tot.beats}/${tot.n}`);
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
