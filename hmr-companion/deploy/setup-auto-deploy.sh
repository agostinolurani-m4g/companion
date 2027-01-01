#!/usr/bin/env bash
# Da lanciare UNA volta sul VPS: aggiorna subito l'app e attiva l'aggiornamento automatico (cron, ogni 5 minuti).
# Per disattivarlo: crontab -e e togli la riga con auto-deploy.sh.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

die() { echo "!!! $*" >&2; exit 1; }

command -v crontab >/dev/null || die "Manca cron: sudo apt install cron, poi riprova."
# Stesso ambiente di cron: niente agente SSH né richieste di password.
as_cron() { env -i HOME="$HOME" PATH=/usr/bin:/bin GIT_TERMINAL_PROMPT=0 "$@" </dev/null; }
as_cron docker info >/dev/null 2>&1 || die "L'utente $(whoami) non può usare Docker: entra con l'utente con cui fai di solito il deploy."
[ -n "$(docker compose ps -aq hmr)" ] || die "In $PWD non c'è l'app già avviata: lancia lo script dalla cartella usata per 'docker compose up'."
[ "$(git branch --show-current)" = main ] || die "Il codice sul server non è sul branch main: git checkout main, poi riprova."
as_cron git fetch -q origin main || die "Il server non riesce a scaricare il codice da GitHub senza password."

bash auto-deploy.sh --force

{ crontab -l 2>/dev/null | grep -v '/auto-deploy\.sh' || true
  echo "*/5 * * * * bash '$PWD/auto-deploy.sh' >> '$PWD/auto-deploy.log' 2>&1"
} | crontab -
echo "Fatto: da ora ogni merge su main va online da solo entro pochi minuti. Registro: $PWD/auto-deploy.log"
