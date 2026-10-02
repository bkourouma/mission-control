#!/usr/bin/env bash
# Déploie (ou met à jour) Mission Control sur le VPS, depuis ton PC (Git Bash) :  bash deploy/deploy.sh
# Idempotent : on peut le relancer à chaque mise à jour. Il ne touche ni aux autres conteneurs, ni à nginx, ni aux autres ports.
#   MC_HOST  alias SSH du VPS            (défaut : CGCI)
#   MC_DIR   dossier sur le VPS          (défaut : /home/deployer/mission-control)
set -euo pipefail

HOST="${MC_HOST:-CGCI}"
DIR="${MC_DIR:-/home/deployer/mission-control}"
SSH=(ssh -o BatchMode=yes -o ServerAliveInterval=15 "$HOST")
cd "$(dirname "$0")/.."

echo "→ [1/4] Envoi du code vers $HOST:$DIR"
# On repart d'un dossier source propre (sans toucher à .env, aux logs ni aux données, qui vivent dans un volume Docker).
"${SSH[@]}" "mkdir -p '$DIR/logs' && cd '$DIR' && rm -rf src scripts prisma deploy public docs"
tar --exclude=./node_modules --exclude=./.next --exclude=./data --exclude=./.git --exclude=./.claude \
    --exclude='./.env*' --exclude=./src/generated --exclude=./tsconfig.tsbuildinfo -cf - . \
  | "${SSH[@]}" "tar -xf - -C '$DIR'"

echo "→ [2/4] Configuration (.env) et construction du conteneur"
"${SSH[@]}" "DIR='$DIR' bash -s" <<'REMOTE'
set -euo pipefail
cd "$DIR"
chmod +x deploy/*.sh
umask 077
touch .env
# Ajoute une variable seulement si elle est absente : les secrets déjà générés ne changent JAMAIS.
ensure() { grep -q "^$1=" .env || echo "$1=$2" >> .env; }
ensure ENCRYPTION_KEY "$(openssl rand -base64 32)"
ensure INGEST_TOKEN "$(openssl rand -hex 24)"
ensure AGENT_TOKEN "$(openssl rand -hex 24)"
ensure DASHBOARD_PASSWORD "$(openssl rand -hex 12)"
ensure APP_URL "http://localhost:3200"
ensure WHATSAPP_PROVIDER "openclaw"
ensure SYNC_INTERVAL_SECONDS "60"
chmod 600 .env

docker compose build 2>&1 | tail -n 25
docker compose up -d
for i in $(seq 1 60); do
  s=$(docker inspect --format '{{.State.Health.Status}}' mission-control 2>/dev/null || echo absent)
  [ "$s" = healthy ] && { echo "   conteneur en bonne santé"; exit 0; }
  sleep 3
done
echo "   ✗ le conteneur n'est pas devenu sain : docker logs mission-control" >&2
docker logs --tail 40 mission-control >&2 || true
exit 1
REMOTE

echo "→ [3/4] Tâches planifiées de l'hôte (relevé GitHub, relais WhatsApp, sauvegarde)"
"${SSH[@]}" "DIR='$DIR' bash -s" <<'REMOTE'
set -euo pipefail
START="# >>> mission-control >>>"; END="# <<< mission-control <<<"
{
  crontab -l 2>/dev/null | sed "/$START/,/$END/d" || true
  cat <<CRON
$START
*/30 * * * * cd $DIR && ./deploy/run-job.sh collect >> logs/collect.log 2>&1
* * * * * cd $DIR && ./deploy/run-job.sh relay >> logs/relay.log 2>&1
17 3 * * * cd $DIR && ./deploy/backup.sh >> logs/backup.log 2>&1
5 4 * * 0 cd $DIR && for f in logs/*.log; do tail -n 2000 "\$f" > "\$f.tmp" && mv "\$f.tmp" "\$f"; done
$END
CRON
} | crontab -
crontab -l | sed -n "/$START/,/$END/p"
REMOTE

echo "→ [4/4] Skill OpenClaw (pilotage depuis WhatsApp)"
"${SSH[@]}" "cd '$DIR' && ./deploy/install-skill.sh"

echo
echo "✓ Déployé. Accès depuis ton PC :"
echo "    ssh -N -L 3200:127.0.0.1:3200 $HOST      puis      http://localhost:3200"
echo "  Mot de passe du dashboard :  ssh $HOST \"grep DASHBOARD_PASSWORD $DIR/.env\""
echo "  ⚠ Sauvegarde ENCRYPTION_KEY (dans $DIR/.env) ailleurs que sur ce serveur."
