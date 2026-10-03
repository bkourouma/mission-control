#!/usr/bin/env bash
# Installe le relais « Claude sur les dépôts » dans le conteneur OpenClaw (scripts/relay-claude.mjs → /home/node/mc-claude/).
# Exécuté sur le VPS par deploy.sh. Le dossier de travail (/home/node/mc-claude/work : clones des dépôts) est volontairement
# HORS de /home/node/.openclaw, que Claude n'a pas le droit de lire (jetons WhatsApp, identifiants GitHub et Claude).
# Ne touche à rien d'autre dans le conteneur. N'installe QUE le fichier : il ne fait rien tant que le cron `claude` ne le lance pas.
set -euo pipefail
cd "$(dirname "$0")/.."
C="${OPENCLAW_CONTAINER:-openclaw-openclaw-gateway-1}"
SRC="scripts/relay-claude.mjs"
DST_DIR="/home/node/mc-claude"

[ -f "$SRC" ] || { echo "   relais absent du dépôt ($SRC), étape ignorée"; exit 0; }
docker exec -u node "$C" mkdir -p "$DST_DIR/work"
docker exec -i -u node "$C" sh -c "cat > $DST_DIR/relay-claude.mjs.tmp && mv $DST_DIR/relay-claude.mjs.tmp $DST_DIR/relay-claude.mjs" < "$SRC"
echo "   relais installé dans $DST_DIR"
echo "   contrôle →"
./deploy/run-job.sh claude-check 2>&1 | sed 's/^/     /' || true
