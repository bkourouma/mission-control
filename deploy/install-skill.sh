#!/usr/bin/env bash
# Installe le skill « mission-control » dans le workspace de l'agent OpenClaw + le fichier d'accès (URL + jeton d'agent).
# Exécuté sur le VPS par deploy.sh. Le jeton va dans /home/node/.openclaw/mission-control.env, volontairement HORS du
# workspace de l'agent (dossier de travail, versionné par git) ; le skill le lit au moment d'appeler l'API.
set -euo pipefail
cd "$(dirname "$0")/.."
C="${OPENCLAW_CONTAINER:-openclaw-openclaw-gateway-1}"
SKILL_SRC="docs/openclaw/skills/mission-control"
SKILL_DST="/home/node/.openclaw/workspace/skills/mission-control"

if ! docker inspect "$C" >/dev/null 2>&1; then
  echo "   conteneur $C absent, étape ignorée"
  exit 0
fi

[ -f "$SKILL_SRC/SKILL.md" ] || { echo "   skill absent du dépôt ($SKILL_SRC), étape ignorée"; exit 0; }

docker exec -u node "$C" mkdir -p "$SKILL_DST"
# Tous les fichiers du skill (SKILL.md + annexes éventuelles), copiés via tar pour conserver l'arborescence.
tar -C "$SKILL_SRC" -cf - . | docker exec -i -u node "$C" tar -xf - -C "$SKILL_DST"

# Jeton d'agent : lu dans .env sans jamais l'afficher.
token="$(grep '^AGENT_TOKEN=' .env | cut -d= -f2-)"
printf 'MC_URL=http://mission-control:3000\nMC_TOKEN=%s\n' "$token" \
  | docker exec -i -u node "$C" sh -c 'umask 077 && cat > /home/node/.openclaw/mission-control.env'

echo "   skill installé dans $SKILL_DST"
echo "   l'agent atteint le dashboard ? →  $(docker exec -u node "$C" sh -c '. /home/node/.openclaw/mission-control.env && curl -s -o /dev/null -w "HTTP %{http_code}" -H "Authorization: Bearer $MC_TOKEN" "$MC_URL/api/agent/projects"' 2>&1 || true)"
