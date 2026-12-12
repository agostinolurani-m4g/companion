/**
 * Backfill dello storico giornaliero neve (riprendibile, idempotente, rate-limited).
 *
 *   npm run backfill:snow -- --provider=geosphere --from=2026-10-01
 *   npm run backfill:snow -- --provider=all --from=2025-10-01 --max-stations=5
 *   opzioni: --to=YYYY-MM-DD  --force  (ignora il progresso salvato)
 *
 * Licenze per provider: vedi BACKFILL_LICENSE in src/lib/snow-stations/backfill.ts.
 */
import { getDb } from "../src/lib/db";
import { BACKFILL_LICENSE, defaultFrom, runBackfill, type BackfillProviderId } from "../src/lib/snow-stations/backfill";
import { migrateSnowStations } from "../src/lib/snow-stations/store";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);

void (async () => {
  const db = getDb();
  migrateSnowStations(db);
  const all = Object.keys(BACKFILL_LICENSE) as BackfillProviderId[];
  const p = arg("provider") ?? "all";
  const list = p === "all" ? all : (p.split(",") as BackfillProviderId[]);
  for (const id of list) {
    if (!all.includes(id)) {
      console.error(`Provider non supportato: ${id} (ammessi: ${all.join(", ")}; meteotrentino non ha API storica)`);
      continue;
    }
    console.log(`== ${id} [${BACKFILL_LICENSE[id]}]`);
    const r = await runBackfill(db, {
      provider: id,
      from: arg("from") ?? defaultFrom(),
      to: arg("to"),
      maxStations: arg("max-stations") ? Number(arg("max-stations")) : undefined,
      force: process.argv.includes("--force"),
      log: console.log,
    });
    console.log(JSON.stringify(r));
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
