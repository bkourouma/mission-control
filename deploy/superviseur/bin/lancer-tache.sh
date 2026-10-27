#!/usr/bin/env bash
# Lance une tâche du superviseur :  lancer-tache.sh claude | claude-check | pr-follow
#   claude        relais Claude (scripts/relay-claude.mjs, ou son successeur MC_RELAY_ENTRY) : un seul à la fois (verrou flock)
#   claude-check  vérifie gh, git, claude et le dashboard sans rien prendre (même verrou que claude)
#   pr-follow     suivi des pull requests (scripts/relay/pr-follow.mjs, lot 4 ; MC_PRFOLLOW_ENTRY) : absent = tâche ignorée
# Journaux : /work/logs/<tâche>.log (tronqué à 2000 lignes au-delà de 5 Mo). Sortie à l'écran pour claude-check.
set -uo pipefail

job="${1:?usage: lancer-tache.sh claude|claude-check|pr-follow}"
RELAY="${MC_RELAY_ENTRY:-/opt/superviseur/scripts/relay-claude.mjs}"
PRFOLLOW="${MC_PRFOLLOW_ENTRY:-/opt/superviseur/scripts/relay/pr-follow.mjs}"
LOGDIR=/work/logs
LOCKDIR=/tmp/superviseur-verrous
mkdir -p "$LOCKDIR" "$LOGDIR"

args=()
case "$job" in
  claude)       entry="$RELAY";    lock=claude ;;
  claude-check) entry="$RELAY";    lock=claude; args=(--check) ;;
  pr-follow)    entry="$PRFOLLOW"; lock=pr-follow ;;
  *) echo "tâche inconnue : $job" >&2; exit 2 ;;
esac

if [ ! -f "$entry" ]; then
  echo "$(date -Is) $job : point d'entrée absent ($entry)." >> "$LOGDIR/$job.log"
  if [ "$job" = pr-follow ]; then exit 0; fi   # lot 4 pas encore déployé dans cette image : sans conséquence
  echo "point d'entrée absent : $entry (reconstruire l'image avec install.sh)" >&2
  exit 1
fi

# Un seul run à la fois par tâche (le relais gère lui-même le parallélisme interne via MC_CLAUDE_MAX_PARALLEL).
exec 9>"$LOCKDIR/$lock.lock"
flock -n 9 || { [ "$job" = claude-check ] && echo "un run est en cours : contrôle sauté"; exit 0; }

export DASHBOARD_URL="${DASHBOARD_URL:?DASHBOARD_URL manquant dans .env.superviseur}"
export APP_URL="${APP_URL:-$DASHBOARD_URL}"
export CLAUDE_CMD="${CLAUDE_CMD:-/opt/superviseur/bin/claude-wrapper.sh}"

if [ "$job" = claude-check ]; then
  exec node "$entry" "${args[@]}"
fi

log="$LOGDIR/$job.log"
if [ -f "$log" ] && [ "$(stat -c %s "$log" 2>/dev/null || echo 0)" -gt 5242880 ]; then
  tail -n 2000 "$log" > "$log.tmp" && mv "$log.tmp" "$log"
fi
# node tourne en arrière-plan : un shell ne traite un signal qu'à la fin de sa commande au premier plan. Avec « wait »,
# le SIGTERM d'arrêt est relayé tout de suite à node, dont le gestionnaire rapporte « Relais interrompu » au dashboard ;
# on attend ensuite sa vraie fin (le planificateur coupe de force au bout de 50 s).
node "$entry" "${args[@]}" >> "$log" 2>&1 &
enfant=$!
trap 'kill -TERM "$enfant" 2>/dev/null || true' TERM INT
code=0
while :; do
  wait "$enfant"; code=$?
  kill -0 "$enfant" 2>/dev/null || break   # wait interrompu par un signal : l'enfant tourne encore, on réattend
done
trap - TERM INT
[ "$code" = 0 ] || echo "$(date -Is) $job : sortie avec le code $code" >> "$log"
exit 0
