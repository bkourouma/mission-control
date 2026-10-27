#!/usr/bin/env bash
# Planificateur du conteneur (remplace cron : aucune capacité spéciale, un seul processus à surveiller).
#   chaque minute          : jusqu'à N relais Claude en parallèle, N = MC_CLAUDE_MAX_PARALLEL normalisé (1..8, défaut 2). Le relais i
#                            reçoit MC_SLOT=i ; un emplacement déjà occupé par un run en cours est simplement sauté.
#   toutes les N minutes   : suivi des pull requests (SUP_PRFOLLOW_MINUTES, défaut 10)
#   toutes les N minutes   : intégration des PR (SUP_INTEGRATE_MINUTES, défaut 10), décalée de pr-follow ; seulement si
#                            MC_INTEGRATION_ENABLED n'est pas 0/false/no/non/off
# Actif par défaut. Avec MC_SEO_SUPERVISOR_ENABLED=0 (0/false/no/non/off), le conteneur reste en vie mais ne lance RIEN.
# Arrêt (SIGTERM de Docker) : le signal est relayé aux tâches en cours (lancer-tache.sh le transmet au relais node, qui
# rapporte « Relais interrompu » au dashboard) ; on attend au plus 50 s, sous le délai d'arrêt du conteneur (60 s).
set -uo pipefail

BIN=/opt/superviseur/bin
# shellcheck source=commun.sh
. "$(dirname "${BASH_SOURCE[0]}")/commun.sh"
BATTEMENT=/tmp/superviseur-battement
PRFOLLOW_MIN="$(entier_positif "${SUP_PRFOLLOW_MINUTES:-}" 10)"
INTEGRATE_MIN="$(entier_positif "${SUP_INTEGRATE_MINUTES:-}" 10)"
# Décalage de l'intégration par rapport au suivi des PR (qui part à tick % N == 0) pour ne pas tout lancer à la même minute.
INTEGRATE_DECALAGE=$((5 % INTEGRATE_MIN))

actif() {
  case "$(printf '%s' "${MC_SEO_SUPERVISOR_ENABLED:-1}" | tr '[:upper:]' '[:lower:]')" in
    0|false|no|non|off) return 1 ;;
    *) return 0 ;;
  esac
}

# lancer_cycle TICK : lance les tâches de la minute (en arrière-plan).
lancer_cycle() {
  local tick="$1" n i
  n="$(max_parallel)"
  for ((i = 1; i <= n; i++)); do "$BIN/lancer-tache.sh" claude "$i" & done
  if [ $((tick % PRFOLLOW_MIN)) -eq 0 ]; then "$BIN/lancer-tache.sh" pr-follow & fi
  if integration_active && [ $((tick % INTEGRATE_MIN)) -eq "$INTEGRATE_DECALAGE" ]; then "$BIN/lancer-tache.sh" integrate & fi
}

# Chargé sans lancer la boucle (essais) : PLANIFICATEUR_SANS_BOUCLE=1
if [ "${PLANIFICATEUR_SANS_BOUCLE:-0}" = 1 ]; then return 0 2>/dev/null || exit 0; fi

arret=0
trap 'arret=1' TERM INT

echo "$(date -Is) planificateur démarré : superviseur $(actif && echo ACTIVÉ || echo DÉSACTIVÉ), $(max_parallel) relais Claude en parallèle, suivi des PR toutes les ${PRFOLLOW_MIN} min, intégration toutes les ${INTEGRATE_MIN} min ($(integration_active && echo active || echo désactivée))"
etat_precedent=""
tick=0
while [ "$arret" = 0 ]; do
  touch "$BATTEMENT"
  if actif; then
    [ "$etat_precedent" = "actif" ] || echo "$(date -Is) superviseur activé"
    etat_precedent="actif"
    lancer_cycle "$tick"
  else
    [ "$etat_precedent" = "inactif" ] || echo "$(date -Is) superviseur désactivé (MC_SEO_SUPERVISOR_ENABLED) : aucune tâche lancée"
    etat_precedent="inactif"
  fi
  tick=$((tick + 1))
  # Attente jusqu'au début de la minute suivante, interrompue immédiatement par un signal d'arrêt.
  sec="$(date +%S)"; sec=$((10#$sec))
  sleep $((60 - sec)) &
  wait $! || true
done

echo "$(date -Is) arrêt demandé : SIGTERM relayé aux tâches en cours, on leur laisse jusqu'à 50 s"
pids="$(jobs -p || true)"
[ -z "$pids" ] || kill -TERM $pids 2>/dev/null || true
for _ in $(seq 1 50); do
  [ -z "$(jobs -rp)" ] && break
  sleep 1
done
restant="$(jobs -rp || true)"
[ -z "$restant" ] || { echo "$(date -Is) tâches encore actives après 50 s : arrêt forcé"; kill -KILL $restant 2>/dev/null || true; }
echo "$(date -Is) planificateur arrêté"
exit 0
