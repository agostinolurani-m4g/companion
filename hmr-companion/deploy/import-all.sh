#!/usr/bin/env sh
# Tutti gli import open data sul DB di produzione (volume hmr_db), in sequenza, con l'app accesa.
# Idempotenti: se si interrompe, rilancialo e riprende saltando quanto già presente.
# Da hmr-companion/deploy/:
#   nohup sh import-all.sh > import-all.log 2>&1 &
#   tail -f import-all.log
set -u
cd "$(dirname "$0")"

dc_run() { docker compose --profile tools run --rm -T "$@"; }
step() { echo "=== $(date '+%F %T') $*"; }
run() {
  step "$*"
  dc_run tools "$@" || echo "!!! FALLITO: $*"
}

step "build immagine tools"
docker compose --profile tools build tools || exit 1

step "backup consistente del DB → /data/hmr-backup.db (nel volume)"
dc_run --entrypoint node tools -e \
  "require('better-sqlite3')('/data/hmr.db').backup('/data/hmr-backup.db').then(() => console.log('backup ok'))" || exit 1

run scripts/import-avalanche-incidents.ts      # incidenti valanghe SLF dal 1970 (pochi secondi)
run scripts/import-snow-stations.ts --obs      # stazioni neve automatiche + ultime letture
run scripts/import-camptocamp-ski.ts           # itinerari scialpinismo Alpi/Pirenei/Appennini (ore)
run scripts/import-c2c-waypoints.ts            # rifugi, bivacchi, accessi, vette (~1-2 h)
run scripts/import-c2c-outings.ts              # uscite recenti (stagione in corso)

step "scripts/import-camptocamp.ts (tutti gli sport)"
dc_run -e C2C_MAX_PER_ACT=all tools scripts/import-camptocamp.ts || echo "!!! FALLITO: import-camptocamp"

step "fine"
