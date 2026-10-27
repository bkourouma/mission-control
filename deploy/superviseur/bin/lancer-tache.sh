#!/usr/bin/env bash
# Lance une tâche du superviseur :  lancer-tache.sh claude [emplacement] | claude-check | pr-follow | integrate
#   claude [i]    relais Claude (scripts/relay-claude.mjs, ou son successeur MC_RELAY_ENTRY) dans l'emplacement i (1..N, N =
#                 MC_CLAUDE_MAX_PARALLEL normalisé, défaut 2). Verrou flock non bloquant /tmp/superviseur-verrous/claude-slot-<i>.lock :
#                 emplacement pris => sortie 0 sans bruit. Sans numéro : premier emplacement libre (lancement à la main).
#                 Le relais reçoit MC_SLOT=<i> et MC_CLAUDE_MAX_PARALLEL=<N>.
#   claude-check  vérifie gh, git, claude et le dashboard sans rien prendre (aucun emplacement, aucun verrou, aucun MC_SLOT)
#   pr-follow     suivi des pull requests (scripts/relay/pr-follow.mjs ; MC_PRFOLLOW_ENTRY) : absent = tâche ignorée
#   integrate     intégration des PR (scripts/relay/integration-follow.mjs ; MC_INTEGRATE_ENTRY), verrou propre, sort toujours 0 :
#                 absent = tâche ignorée
# Jetons (moindre privilège, retirés de l'environnement de la seule tâche, jamais du conteneur) :
#   claude        INGEST_TOKEN oui · AGENT_TOKEN NON
#   claude-check  INGEST_TOKEN oui · AGENT_TOKEN NON
#   pr-follow     INGEST_TOKEN (facultatif) et AGENT_TOKEN oui · jetons Claude NON
#   integrate     INGEST_TOKEN oui (liste des dépôts) · AGENT_TOKEN NON · jetons Claude NON
#   GH_TOKEN reste visible de toutes les tâches (git et gh en ont besoin). Les jetons Claude (CLAUDE_CODE_OAUTH_TOKEN,
#   ANTHROPIC_API_KEY) ne servent qu'à claude-wrapper.sh, qui les relit dans un fichier de session.
# Journaux : /work/logs/<tâche>.log (tronqué à 2000 lignes au-delà de 5 Mo). Sortie à l'écran pour claude-check.
set -uo pipefail

job="${1:?usage: lancer-tache.sh claude [emplacement]|claude-check|pr-follow|integrate}"
slot_arg="${2:-}"
# shellcheck source=commun.sh
. "$(dirname "${BASH_SOURCE[0]}")/commun.sh"
RELAY="${MC_RELAY_ENTRY:-/opt/superviseur/scripts/relay-claude.mjs}"
PRFOLLOW="${MC_PRFOLLOW_ENTRY:-/opt/superviseur/scripts/relay/pr-follow.mjs}"
INTEGRATE="${MC_INTEGRATE_ENTRY:-/opt/superviseur/scripts/relay/integration-follow.mjs}"
LOGDIR=/work/logs
LOCKDIR=/tmp/superviseur-verrous
mkdir -p "$LOCKDIR" "$LOGDIR"

args=()
lock=""
# Variables retirées de l'environnement de la tâche (« env -u »).
sans=(-u MC_SLOT)
case "$job" in
  claude)       entry="$RELAY";     sans=(-u AGENT_TOKEN) ;;
  claude-check) entry="$RELAY";     sans=(-u AGENT_TOKEN -u MC_SLOT); args=(--check) ;;
  pr-follow)    entry="$PRFOLLOW";  lock=pr-follow; sans=(-u MC_SLOT -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_API_KEY) ;;
  integrate)    entry="$INTEGRATE"; lock=integrate; sans=(-u MC_SLOT -u AGENT_TOKEN -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_API_KEY) ;;
  *) echo "tâche inconnue : $job" >&2; exit 2 ;;
esac

if [ ! -f "$entry" ]; then
  echo "$(date -Is) $job : point d'entrée absent ($entry)." >> "$LOGDIR/$job.log"
  case "$job" in pr-follow|integrate) exit 0 ;; esac   # pas encore déployé dans cette image : sans conséquence
  echo "point d'entrée absent : $entry (reconstruire l'image avec install.sh)" >&2
  exit 1
fi

export DASHBOARD_URL="${DASHBOARD_URL:?DASHBOARD_URL manquant dans .env.superviseur}"
export APP_URL="${APP_URL:-$DASHBOARD_URL}"
export CLAUDE_CMD="${CLAUDE_CMD:-/opt/superviseur/bin/claude-wrapper.sh}"

n="$(max_parallel)"
slot=""
case "$job" in
  claude-check)
    export MC_CLAUDE_MAX_PARALLEL="$n"
    exec env "${sans[@]}" node "$entry" "${args[@]}"   # lecture seule : ni verrou ni emplacement
    ;;
  claude)
    export MC_CLAUDE_MAX_PARALLEL="$n"
    if [ -n "$slot_arg" ]; then
      case "$slot_arg" in ''|*[!0-9]*) echo "emplacement invalide : $slot_arg" >&2; exit 2 ;; esac
      slot="$(entier_positif "$slot_arg" 0)"
      if [ "$slot" -lt 1 ] || [ "$slot" -gt "$n" ]; then echo "emplacement $slot_arg hors de 1..$n" >&2; exit 2; fi
      exec 9>"$LOCKDIR/claude-slot-$slot.lock"
      flock -n 9 || exit 0          # emplacement déjà pris : rien à faire, sans bruit
    else
      for ((i = 1; i <= n; i++)); do
        exec 9>"$LOCKDIR/claude-slot-$i.lock"   # fd 9 rouvert à chaque essai : le verrou précédent est relâché
        if flock -n 9; then slot="$i"; break; fi
      done
      [ -n "$slot" ] || exit 0
    fi
    export MC_SLOT="$slot"
    ;;
  *)
    exec 9>"$LOCKDIR/$lock.lock"
    flock -n 9 || exit 0
    ;;
esac

log="$LOGDIR/$job.log"
if [ -f "$log" ] && [ "$(stat -c %s "$log" 2>/dev/null || echo 0)" -gt 5242880 ]; then
  tail -n 2000 "$log" > "$log.tmp" && mv "$log.tmp" "$log"
fi
if [ "$job" = claude ]; then echo "$(date -Is) claude (emplacement $slot/$n)" >> "$log"; fi
# node tourne en arrière-plan : un shell ne traite un signal qu'à la fin de sa commande au premier plan. Avec « wait »,
# le SIGTERM d'arrêt est relayé tout de suite à node, dont le gestionnaire rapporte « Relais interrompu » au dashboard ;
# on attend ensuite sa vraie fin (le planificateur coupe de force au bout de 50 s). Le descripteur 9 (verrou) reste
# ouvert dans node : l'emplacement est tenu tant que le relais vit.
env "${sans[@]}" node "$entry" "${args[@]}" >> "$log" 2>&1 &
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
