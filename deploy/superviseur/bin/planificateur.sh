#!/usr/bin/env bash
# Planificateur du conteneur (remplace cron : aucune capacité spéciale, un seul processus à surveiller).
#   chaque minute          : relais Claude (issues et analyses SEO confiées depuis le dashboard)
#   toutes les N minutes   : suivi des pull requests (SUP_PRFOLLOW_MINUTES, défaut 10)
# Actif par défaut. Avec MC_SEO_SUPERVISOR_ENABLED=0 (0/false/no/non/off), le conteneur reste en vie mais ne lance RIEN.
# Arrêt (SIGTERM de Docker) : le signal est relayé aux tâches en cours (lancer-tache.sh le transmet au relais node, qui
# rapporte « Relais interrompu » au dashboard) ; on attend au plus 50 s, sous le délai d'arrêt du conteneur (60 s).
set -uo pipefail

BIN=/opt/superviseur/bin
BATTEMENT=/tmp/superviseur-battement
PRFOLLOW_MIN="${SUP_PRFOLLOW_MINUTES:-10}"
case "$PRFOLLOW_MIN" in ''|*[!0-9]*|0) PRFOLLOW_MIN=10 ;; esac

actif() {
  case "$(printf '%s' "${MC_SEO_SUPERVISOR_ENABLED:-1}" | tr '[:upper:]' '[:lower:]')" in
    0|false|no|non|off) return 1 ;;
    *) return 0 ;;
  esac
}

arret=0
trap 'arret=1' TERM INT

echo "$(date -Is) planificateur démarré : superviseur $(actif && echo ACTIVÉ || echo DÉSACTIVÉ), suivi des PR toutes les ${PRFOLLOW_MIN} min"
etat_precedent=""
tick=0
while [ "$arret" = 0 ]; do
  touch "$BATTEMENT"
  if actif; then
    [ "$etat_precedent" = "actif" ] || echo "$(date -Is) superviseur activé"
    etat_precedent="actif"
    "$BIN/lancer-tache.sh" claude &
    if [ $((tick % PRFOLLOW_MIN)) -eq 0 ]; then "$BIN/lancer-tache.sh" pr-follow & fi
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
