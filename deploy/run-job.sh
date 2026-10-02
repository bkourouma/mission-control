#!/usr/bin/env bash
# Lance une tâche planifiée de l'hôte VPS (appelée par cron) :  deploy/run-job.sh collect | relay
#   collect : relève les dépôts GitHub via la CLI `gh` du conteneur OpenClaw et envoie l'état au dashboard.
#   relay   : envoie via OpenClaw les alertes WhatsApp mises en file d'attente par le dashboard.
# Utilise le Node de l'hôte (>= 20 suffit : les scripts n'ont aucune dépendance). Un verrou évite tout chevauchement.
set -euo pipefail
cd "$(dirname "$0")/.."
job="${1:?usage: run-job.sh collect|relay}"

set -a
# shellcheck disable=SC1091
. ./.env
set +a
export DASHBOARD_URL="${DASHBOARD_URL:-http://127.0.0.1:3200}"
OPENCLAW_CONTAINER="${OPENCLAW_CONTAINER:-openclaw-openclaw-gateway-1}"

case "$job" in
  collect)
    export GH_CMD="docker exec $OPENCLAW_CONTAINER gh"
    script=scripts/collect-github.mjs ;;
  relay)
    export OPENCLAW_CMD="docker exec $OPENCLAW_CONTAINER openclaw"
    script=scripts/relay-outbox.mjs ;;
  *) echo "tâche inconnue : $job" >&2; exit 2 ;;
esac

exec 9>"/tmp/mission-control-$job.lock"
flock -n 9 || { echo "$(date -Is) $job déjà en cours, on saute"; exit 0; }
echo "$(date -Is) $job"
exec node "$script"
