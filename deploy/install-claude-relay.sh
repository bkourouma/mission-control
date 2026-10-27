#!/usr/bin/env bash
# Installe le relais « Claude sur les dépôts » dans le conteneur OpenClaw :
#   scripts/relay-claude.mjs  → /home/node/mc-claude/relay-claude.mjs
#   scripts/relay/*.mjs       → /home/node/mc-claude/relay/   (sauf les *.test.mjs)
# Exécuté sur le VPS par deploy.sh. Les dossiers de travail (/home/node/mc-claude/work : caches git et worktrees) et d'état
# (/home/node/mc-claude/state : verrous, PR suivies, demandes de correction) sont volontairement HORS de /home/node/.openclaw,
# que Claude n'a pas le droit de lire (jetons WhatsApp, identifiants GitHub et Claude).
# Ne touche à rien d'autre dans le conteneur. N'installe QUE des fichiers : rien ne tourne tant que le cron `claude` ne lance pas le relais.
# Suivi des PR : le cron `pr-follow` (toutes les 5 min) n'est ajouté à la crontab de l'hôte que si MC_PR_FOLLOW_CRON=1
# (variable d'environnement ou ligne du .env). Le bloc est délimité, remplacé à chaque installation, et celui de deploy.sh n'est pas touché.
set -euo pipefail
cd "$(dirname "$0")/.."
C="${OPENCLAW_CONTAINER:-openclaw-openclaw-gateway-1}"
SRC="scripts/relay-claude.mjs"
SRC_DIR="scripts/relay"
DST_DIR="/home/node/mc-claude"

[ -f "$SRC" ] || { echo "   relais absent du dépôt ($SRC), étape ignorée"; exit 0; }

# Copie atomique d'un fichier local dans le conteneur : écriture dans un .tmp puis renommage.
install_file() { # $1 = source locale, $2 = destination dans le conteneur
  docker exec -i -u node "$C" sh -c "cat > '$2.tmp' && mv '$2.tmp' '$2'" < "$1"
}

docker exec -u node "$C" mkdir -p "$DST_DIR/work" "$DST_DIR/state" "$DST_DIR/relay"
# Modules du relais (hors tests) copiés AVANT le point d'entrée : un relais lancé pendant l'installation ne trouve jamais
# un relay-claude.mjs qui importe des modules absents ou anciens. On retire du conteneur ceux qui n'existent plus dans les sources.
keep=" "
count=0
if [ -d "$SRC_DIR" ]; then
  for f in "$SRC_DIR"/*.mjs; do
    [ -f "$f" ] || continue
    name="$(basename "$f")"
    case "$name" in *.test.mjs) continue ;; esac
    install_file "$f" "$DST_DIR/relay/$name"
    keep="$keep$name "
    count=$((count + 1))
  done
fi
install_file "$SRC" "$DST_DIR/relay-claude.mjs"
docker exec -u node "$C" sh -c '
  cd "$1/relay" || exit 0
  keep="$2"
  for f in *.mjs; do
    [ -e "$f" ] || continue
    case "$keep" in *" $f "*) ;; *) rm -f -- "$f" ;; esac
  done' sh "$DST_DIR" "$keep"
echo "   relais installé dans $DST_DIR ($count module(s) dans relay/)"

# Cron optionnel du suivi des PR : seulement si MC_PR_FOLLOW_CRON=1 (environnement, à défaut .env ; aucune autre ligne du .env n'est lue).
follow="${MC_PR_FOLLOW_CRON:-}"
if [ -z "$follow" ] && [ -f .env ]; then
  follow="$(grep -m1 '^MC_PR_FOLLOW_CRON=' .env | cut -d= -f2- || true)"
fi
follow="$(printf '%s' "$follow" | tr -d '[:space:]"' | tr -d "'")"
if [ "$follow" = 1 ]; then
  DIR="$(pwd)"
  START="# >>> mission-control pr-follow"; END="# <<< mission-control pr-follow"
  {
    crontab -l 2>/dev/null | sed "/^$START\$/,/^$END\$/d" || true
    printf '%s\n*/5 * * * * cd %s && ./deploy/run-job.sh pr-follow >> logs/pr-follow.log 2>&1\n%s\n' "$START" "$DIR" "$END"
  } | crontab -
  echo "   suivi des PR : cron toutes les 5 minutes activé (bloc « mission-control pr-follow »)"
else
  echo "   suivi des PR : cron non modifié (pour l'activer : MC_PR_FOLLOW_CRON=1 dans .env, puis relancer ce script)"
fi

echo "   contrôle →"
./deploy/run-job.sh claude-check 2>&1 | sed 's/^/     /' || true
