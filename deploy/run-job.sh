#!/usr/bin/env bash
# Lance une tâche planifiée de l'hôte VPS (appelée par cron) :  deploy/run-job.sh collect | relay | claude | claude-check
#   collect      : relève les dépôts GitHub via la CLI `gh` du conteneur OpenClaw et envoie l'état au dashboard.
#   relay        : envoie via OpenClaw les alertes WhatsApp mises en file d'attente par le dashboard.
#   claude       : prend les issues confiées à Claude depuis le dashboard, le fait travailler sur le dépôt et ouvre la PR
#                  (le relais tourne DANS le conteneur OpenClaw : c'est là que `claude`, `gh` et `git` sont connectés).
#   claude-check : vérifie ce relais (gh, git, claude, dashboard) sans rien prendre.
# collect/relay utilisent le Node de l'hôte (>= 20 suffit : aucune dépendance). Un verrou évite tout chevauchement.
set -euo pipefail
cd "$(dirname "$0")/.."
job="${1:?usage: run-job.sh collect|relay|claude|claude-check}"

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
  claude|claude-check)
    # Dans le conteneur : INGEST_TOKEN est transmis par son nom (la valeur ne figure jamais dans la liste des processus).
    # Un seul run Claude à la fois, tous dépôts confondus (même verrou pour les deux commandes).
    exec 9>"/tmp/mission-control-claude.lock"
    flock -n 9 || { echo "$(date -Is) $job : un run est déjà en cours, on saute"; exit 0; }
    relay_args=()
    if [ "$job" = claude-check ]; then relay_args=(--check); else echo "$(date -Is) $job"; fi
    exec docker exec -u node -e INGEST_TOKEN -e APP_URL -e DASHBOARD_URL=http://mission-control:3000 \
      "$OPENCLAW_CONTAINER" node /home/node/mc-claude/relay-claude.mjs "${relay_args[@]}" ;;
  *) echo "tâche inconnue : $job" >&2; exit 2 ;;
esac

exec 9>"/tmp/mission-control-$job.lock"
flock -n 9 || { echo "$(date -Is) $job déjà en cours, on saute"; exit 0; }
echo "$(date -Is) $job"
exec node "$script"
