#!/usr/bin/env bash
# Lance une tâche planifiée de l'hôte VPS (appelée par cron) :
#   deploy/run-job.sh collect | relay | claude | claude-check | pr-follow | integrate
#   collect      : relève les dépôts GitHub via la CLI `gh` du conteneur OpenClaw et envoie l'état au dashboard.
#   relay        : envoie via OpenClaw les alertes WhatsApp mises en file d'attente par le dashboard.
#   claude       : prend un run confié à Claude depuis le dashboard (issue, superviseur, correction de CI), le fait travailler
#                  sur le dépôt et ouvre la PR (le relais tourne DANS le conteneur OpenClaw : c'est là que `claude`, `gh` et
#                  `git` sont connectés). Script : /home/node/mc-claude/relay-claude.mjs, modules : /home/node/mc-claude/relay/.
#   claude-check : vérifie ce relais (gh, git, claude, dashboard) sans rien prendre ni occuper d'emplacement.
#   pr-follow    : relève l'état des PR ouvertes par Claude (branches claude/...), l'envoie au dashboard et dépose les demandes
#                  de correction de CI (/home/node/mc-claude/relay/pr-follow.mjs). N'occupe aucun emplacement de run.
#   integrate    : intègre les PR de Claude prêtes (relais d'intégration : /home/node/mc-claude/relay/integration-follow.mjs, outil
#                  /home/node/mc-claude/integration/integrate.mjs). Verrou hôte /tmp/mission-control-integrate.lock, aucun emplacement
#                  de run, sort toujours 0 (jusqu'à ~35 min par passage). Sans cron par défaut : MC_INTEGRATE_CRON=1 à l'installation.
#
# Emplacements (job claude) : au plus N runs Claude en parallèle, N = MC_CLAUDE_MAX_PARALLEL (entier 1..8, défaut 2).
# Chaque invocation de `claude` prend le premier emplacement libre (verrou /tmp/mission-control-claude-slot-<i>.lock) et le
# garde jusqu'à la fin du relais ; s'il n'y en a aucun de libre elle sort sans rien faire. Le relais reçoit MC_SLOT=<i>.
# Variables : toutes les MC_* définies sont transmises au conteneur par leur NOM (jamais leur valeur sur la ligne de commande),
# ainsi que APP_URL et les jetons, par job (moindre privilège) : claude / claude-check = INGEST_TOKEN ; pr-follow = INGEST_TOKEN +
# AGENT_TOKEN ; integrate = INGEST_TOKEN (liste des dépôts) SANS AGENT_TOKEN. DOCKER_CMD (défaut « docker ») permet de tester avec un faux docker.
# collect/relay utilisent le Node de l'hôte (>= 20 suffit : aucune dépendance). Un verrou évite tout chevauchement.
set -euo pipefail
cd "$(dirname "$0")/.."
job="${1:?usage: run-job.sh collect|relay|claude|claude-check|pr-follow|integrate}"

set -a
# shellcheck disable=SC1091
. ./.env
set +a
export DASHBOARD_URL="${DASHBOARD_URL:-http://127.0.0.1:3200}"
OPENCLAW_CONTAINER="${OPENCLAW_CONTAINER:-openclaw-openclaw-gateway-1}"
DOCKER_CMD="${DOCKER_CMD:-docker}"

# Remplit mc_args avec `-e NOM` pour chaque variable MC_* définie (hors MC_SLOT et MC_CLAUDE_MAX_PARALLEL, transmis à part avec leur valeur normalisée) : la valeur ne quitte pas l'environnement.
mc_args=()
mc_env_args() {
  local name
  mc_args=()
  while IFS= read -r name; do
    if [ -n "$name" ] && [ "$name" != MC_SLOT ] && [ "$name" != MC_CLAUDE_MAX_PARALLEL ]; then mc_args+=(-e "$name"); fi
  done < <(compgen -v MC_ || true)
}

# Nombre d'emplacements : entier 1..8 ; tout ce qui n'est pas un entier valide (ou < 1) => 2 ; plus de 8 => 8.
max_parallel() {
  local raw="${MC_CLAUDE_MAX_PARALLEL:-}"
  case "$raw" in
    ''|*[!0-9]*) echo 2; return ;;
  esac
  raw=$((10#$raw))
  if [ "$raw" -lt 1 ]; then echo 2
  elif [ "$raw" -gt 8 ]; then echo 8
  else echo "$raw"
  fi
}

case "$job" in
  collect)
    export GH_CMD="docker exec $OPENCLAW_CONTAINER gh"
    script=scripts/collect-github.mjs ;;
  relay)
    export OPENCLAW_CMD="docker exec $OPENCLAW_CONTAINER openclaw"
    script=scripts/relay-outbox.mjs ;;
  claude|claude-check)
    # Dans le conteneur : INGEST_TOKEN est transmis par son nom (la valeur ne figure jamais dans la liste des processus).
    mc_env_args
    relay_args=()
    slot_args=()
    if [ "$job" = claude-check ]; then
      # Lecture seule : aucun emplacement pris.
      relay_args=(--check)
    else
      n="$(max_parallel)"
      slot=""
      for ((i = 1; i <= n; i++)); do
        # fd 9 reste ouvert jusqu'à la fin du `exec docker exec` ci-dessous : l'emplacement est tenu pendant tout le run.
        exec 9>"/tmp/mission-control-claude-slot-$i.lock"
        if flock -n 9; then slot="$i"; break; fi
      done
      if [ -z "$slot" ]; then
        echo "$(date -Is) claude : $n run(s) déjà en cours (tous les emplacements sont pris), on saute"
        exit 0
      fi
      echo "$(date -Is) $job (emplacement $slot/$n)"
      slot_args=(-e "MC_SLOT=$slot" -e "MC_CLAUDE_MAX_PARALLEL=$n")
    fi
    # ${tableau[@]+...} : tableaux vides tolérés avec `set -u` (bash < 4.4).
    exec "$DOCKER_CMD" exec -u node -e INGEST_TOKEN -e APP_URL -e DASHBOARD_URL=http://mission-control:3000 \
      ${mc_args[@]+"${mc_args[@]}"} ${slot_args[@]+"${slot_args[@]}"} \
      "$OPENCLAW_CONTAINER" node /home/node/mc-claude/relay-claude.mjs ${relay_args[@]+"${relay_args[@]}"} ;;
  pr-follow)
    # Suivi des PR : verrou propre, aucun emplacement de run. AGENT_TOKEN peut être vide (le script node le gère).
    mc_env_args
    exec 9>"/tmp/mission-control-pr-follow.lock"
    flock -n 9 || { echo "$(date -Is) pr-follow déjà en cours, on saute"; exit 0; }
    echo "$(date -Is) $job"
    exec "$DOCKER_CMD" exec -u node -e INGEST_TOKEN -e AGENT_TOKEN -e APP_URL -e DASHBOARD_URL=http://mission-control:3000 \
      ${mc_args[@]+"${mc_args[@]}"} \
      "$OPENCLAW_CONTAINER" node /home/node/mc-claude/relay/pr-follow.mjs ;;
  integrate)
    # Intégration des PR : verrou propre, aucun emplacement de run. INGEST_TOKEN (liste des dépôts) mais PAS AGENT_TOKEN.
    mc_env_args
    exec 9>"/tmp/mission-control-integrate.lock"
    flock -n 9 || { echo "$(date -Is) integrate déjà en cours, on saute"; exit 0; }
    echo "$(date -Is) $job"
    exec "$DOCKER_CMD" exec -u node -e INGEST_TOKEN -e APP_URL -e DASHBOARD_URL=http://mission-control:3000 \
      ${mc_args[@]+"${mc_args[@]}"} \
      "$OPENCLAW_CONTAINER" node /home/node/mc-claude/relay/integration-follow.mjs ;;
  *) echo "tâche inconnue : $job" >&2; exit 2 ;;
esac

exec 9>"/tmp/mission-control-$job.lock"
flock -n 9 || { echo "$(date -Is) $job déjà en cours, on saute"; exit 0; }
echo "$(date -Is) $job"
exec node "$script"
