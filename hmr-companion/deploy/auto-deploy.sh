#!/usr/bin/env bash
# Aggiorna l'app se main è cambiato. Lo lancia cron sul VPS ogni 5 minuti (setup-auto-deploy.sh).
# L'app resta accesa durante il build; se la versione nuova non risponde torna su la precedente.
# Una versione fallita non viene ritentata da sola: bash auto-deploy.sh --force
set -euo pipefail

say() { echo "=== $(date '+%F %T') $*"; }
die() { echo "!!! $*" >&2; exit 1; }

# /v2/sos: pagina pubblica che passa da server Next e database.
wait_ready() {
  local i
  for i in $(seq 60); do
    docker compose exec -T hmr node -e \
      'fetch("http://127.0.0.1:3002/v2/sos").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' \
      </dev/null >/dev/null 2>&1 && return 0
    sleep 3
  done
  return 1
}

# Tutto in una funzione: il merge aggiorna anche questo file mentre bash lo sta leggendo.
main() {
  cd "$(dirname "$(readlink -f "$0")")"
  exec 9< .
  flock -n 9 || { say "C'è già un deploy in corso."; exit 0; }

  # Ultimo commit provato: non basta HEAD, il codice sul server può essere già aggiornato e l'app no.
  local done_file target last
  done_file=$(git rev-parse --git-path amaro-auto-deploy)
  git fetch -q origin main
  target=$(git rev-parse FETCH_HEAD)
  last=$(cat "$done_file" 2>/dev/null || true)
  [ "$target" != "$last" ] || [ "${1:-}" = --force ] || exit 0

  local container image old_image previous stale
  container=$(docker compose ps -aq hmr)
  [ -n "$container" ] || die "In $PWD non c'è l'app già avviata: mi fermo, per non crearne una con un database vuoto."
  image=$(docker inspect -f '{{.Config.Image}}' "$container")
  old_image=$(docker inspect -f '{{.Image}}' "$container")
  previous="${image%%:*}:previous"

  [ -z "$(git status --porcelain --untracked-files=no)" ] ||
    die "Sul server ci sono file modificati a mano: salvali o annullali (git status in $PWD)."
  git merge-base --is-ancestor HEAD "$target" ||
    die "Il server è su un commit che non fa parte di main: $(git log -1 --format='%h %s')"
  git merge -q --ff-only "$target"
  echo "$target" > "$done_file"
  # Il repo contiene anche altro: niente riavvio se hmr-companion/ non è cambiata.
  if [ -n "$last" ] && [ "${1:-}" != --force ] && git diff --quiet "$last" "$target" -- .. 2>/dev/null; then exit 0; fi
  say "Versione $(git log -1 --format='%h %s')"

  # Immagine attuale al sicuro prima del build, che riusa lo stesso nome.
  stale=$(docker image inspect -f '{{.Id}}' "$previous" 2>/dev/null || true)
  docker tag "$old_image" "$previous"

  say "Build (l'app resta accesa)"
  docker compose build --pull hmr </dev/null || die "Build non riuscito: l'app in uso non è stata toccata."

  say "Backup del database in /data/hmr-predeploy.db"
  docker compose run --rm -T --no-deps -u nextjs --entrypoint node hmr -e \
    "require('better-sqlite3')('/data/hmr.db', { fileMustExist: true }).backup('/data/hmr-predeploy.db').then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); })" \
    </dev/null || die "Backup non riuscito: l'app in uso non è stata toccata."

  say "Avvio la versione nuova"
  docker compose up -d </dev/null
  if ! wait_ready; then
    say "Non risponde: rimetto la versione precedente"
    docker tag "$previous" "$image"
    docker compose up -d --no-build hmr </dev/null
    wait_ready || die "Non risponde nemmeno la versione precedente: serve un controllo sul server (docker compose logs hmr)."
    die "La versione nuova non parte. È di nuovo online quella precedente."
  fi

  # Solo l'immagine di due deploy fa: sul server possono esserci immagini di altri progetti.
  if [ -n "$stale" ] && [ "$stale" != "$old_image" ]; then docker image rm "$stale" >/dev/null 2>&1 || true; fi
  say "Online"
}

main "$@"
exit
