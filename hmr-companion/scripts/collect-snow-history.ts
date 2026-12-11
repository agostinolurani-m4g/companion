/**
 * Raccoglie lo storico neve/valanghe: tutte le stazioni di tutti i provider + bollettini di oggi/domani.
 *
 *   npm run collect:snow
 *   npm run collect:snow -- --provider=slf,bolzano --refresh-stations
 *
 * Idempotente. Pensato per un cron ogni 1-3 ore.
 */
import { collectSnowHistory } from "../src/lib/snow-stations/collect";
import type { SnowProviderId } from "../src/lib/snow-stations/types";

void (async () => {
  const only = process.argv.find((a) => a.startsWith("--provider="))?.slice("--provider=".length).split(",") as SnowProviderId[] | undefined;
  const res = await collectSnowHistory({ providers: only, refreshStations: process.argv.includes("--refresh-stations") });
  console.log(JSON.stringify(res, null, 2));
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
