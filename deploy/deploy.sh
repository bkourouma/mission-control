#!/usr/bin/env bash
# Déploie (ou met à jour) Mission Control sur le VPS, depuis ton PC (Git Bash) :  bash deploy/deploy.sh
# Idempotent : on peut le relancer à chaque mise à jour. Il ne touche ni aux autres conteneurs, ni à nginx, ni aux autres ports.
#   MC_HOST  alias SSH du VPS            (défaut : CGCI)
#   MC_DIR   dossier sur le VPS          (défaut : /home/deployer/mission-control)
#
# ORDRE DE DÉPLOIEMENT avec le superviseur SEO (conteneur « superviseur-seo », deploy/superviseur) :
#   1. déployer d'abord la nouvelle version de deploy.sh (déploiement normal, le superviseur n'est pas encore installé, rien ne
#      change) ;
#   2. ENSUITE seulement lancer deploy/superviseur/install.sh sur le VPS (il coupe l'ancien relais).
#   Inverser l'ordre ou déployer depuis une ancienne version de deploy.sh remettrait l'ancienne ligne cron.
#   Vérification : install.sh refuse de couper l'ancien relais si le deploy.sh présent sur le VPS ne contient pas
#   « superviseur-actif.sh » (ancienne version).
# Superviseur actif (conteneur existant ET MC_SEO_SUPERVISOR_ENABLED différent de 0, voir deploy/superviseur-actif.sh) :
#   - la ligne de l'ancien relais reste dans la crontab mais EN COMMENTAIRE avec la marque d'install.sh : « desinstaller.sh
#     --retour-ancien-relais » la retrouve et la réactive ;
#   - les crons de l'hôte « pr-follow » et « integrate » (install-claude-relay.sh) sont mis en commentaire de la même façon : le
#     conteneur a ses propres suivis, jamais deux qui déposent des demandes de correction.
set -euo pipefail

HOST="${MC_HOST:-CGCI}"
DIR="${MC_DIR:-/home/deployer/mission-control}"
SSH=(ssh -o BatchMode=yes -o ServerAliveInterval=15 "$HOST")
cd "$(dirname "$0")/.."

echo "→ [1/4] Envoi du code vers $HOST:$DIR"
# On repart d'un dossier source propre (sans toucher à .env, aux logs ni aux données, qui vivent dans un volume Docker).
"${SSH[@]}" "mkdir -p '$DIR/logs' && cd '$DIR' && rm -rf src scripts prisma deploy public docs"
tar --exclude=./node_modules --exclude=./.next --exclude=./data --exclude=./.git --exclude=./.claude --exclude=./.github \
    --exclude='./.env*' --exclude=./src/generated --exclude=./tsconfig.tsbuildinfo -cf - . \
  | "${SSH[@]}" "tar -xf - -C '$DIR'"

echo "→ [2/4] Configuration (.env) et construction du conteneur"
# Réglages transmis au serveur par l'entrée standard (jamais dans la ligne de commande, visible dans la liste des processus).
DEPLOY_SHA="$(git rev-parse HEAD 2>/dev/null || echo 'unknown')"
PREAMBLE="$(printf 'export MC_PUBLIC_URL=%q GOOGLE_CLIENT_ID=%q GOOGLE_CLIENT_SECRET=%q GIT_COMMIT_SHA=%q' "${MC_PUBLIC_URL:-https://dashboard.allianceconsultants.net}" "${GOOGLE_CLIENT_ID:-}" "${GOOGLE_CLIENT_SECRET:-}" "$DEPLOY_SHA")"
{ printf '%s\n' "$PREAMBLE"; cat <<'REMOTE'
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
# Réglages « de configuration » (pas des secrets générés) : la valeur du déploiement fait foi.
put() { { grep -v "^$1=" .env || true; echo "$1=$2"; } > .env.tmp && mv .env.tmp .env; }
# Adresse publique : liens des alertes WhatsApp, retour de la connexion Google (OAuth). Voir docs/ACCES_MOBILE.md.
put APP_URL "$MC_PUBLIC_URL"
# Client OAuth Google (comptes Gmail) : renseigné seulement si le déploiement le fournit (secrets GitHub), sinon l'existant est conservé.
[ -z "$GOOGLE_CLIENT_ID" ] || put GOOGLE_CLIENT_ID "$GOOGLE_CLIENT_ID"
[ -z "$GOOGLE_CLIENT_SECRET" ] || put GOOGLE_CLIENT_SECRET "$GOOGLE_CLIENT_SECRET"
[ -z "$GIT_COMMIT_SHA" ] || put GIT_COMMIT_SHA "$GIT_COMMIT_SHA"
[ -z "$GIT_COMMIT_SHA" ] || put MC_BUILD_SHA "$GIT_COMMIT_SHA"
ensure WHATSAPP_PROVIDER "openclaw"
ensure SYNC_INTERVAL_SECONDS "60"
chmod 600 .env

# Umami (statistiques de visites) : ses secrets vivent dans .env.umami, générés une seule fois.
if [ ! -f .env.umami ]; then
  dbpw="$(openssl rand -hex 24)"
  cat > .env.umami <<UMAMI_ENV
POSTGRES_USER=umami
POSTGRES_DB=umami
POSTGRES_PASSWORD=$dbpw
DATABASE_URL=postgresql://umami:$dbpw@umami-db:5432/umami
APP_SECRET=$(openssl rand -hex 32)
TWO_FACTOR_ENCRYPTION_KEY=$(openssl rand -hex 32)
UMAMI_ENV
fi
chmod 600 .env.umami
# Umami est un « plus » : s'il ne démarre pas, on prévient mais on déploie quand même le dashboard.
# Images publiques : on les télécharge SANS les identifiants ghcr.io enregistrés sur le serveur (un jeton périmé suffit à faire
# répondre « denied » pour une image qui n'en demande aucun). On ne touche pas à ces identifiants : d'autres services peuvent s'en servir.
for img in ghcr.io/umami-software/umami:3.4.0; do
  docker image inspect "$img" >/dev/null 2>&1 || DOCKER_CONFIG="$(mktemp -d)" docker pull "$img" 2>&1 | tail -n 2 || true
done
if docker compose up -d umami umami-db 2>&1 | tail -n 5 && ./deploy/umami-bootstrap.sh .env; then
  :
else
  echo "   ⚠ Umami n'a pas pu être mis en route (voir ci-dessus) : le dashboard est déployé, l'onglet Trafic organique du module SEO restera vide. docker logs umami" >&2
fi

docker compose build 2>&1 | tail -n 25
# Seulement le dashboard : l'état d'Umami (traité plus haut, avec avertissement) ne doit jamais bloquer son déploiement.
docker compose up -d app
for i in $(seq 1 60); do
  s=$(docker inspect --format '{{.State.Health.Status}}' mission-control 2>/dev/null || echo absent)
  if [ "$s" = healthy ]; then
    echo "   conteneur en bonne santé"
    health_json=$(docker exec mission-control node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(d=>console.log(JSON.stringify(d))).catch(()=>console.log('{}'))" 2>/dev/null || echo '{}')
    served_sha=$(node -e "try { const d = JSON.parse(process.argv[1]); console.log(d.commitSha || ''); } catch { console.log(''); }" "$health_json" 2>/dev/null || echo '')
    if [ -n "$served_sha" ] && [ -n "$GIT_COMMIT_SHA" ] && [ "$served_sha" = "$GIT_COMMIT_SHA" ]; then
      echo "   ✓ Preuve de version : commit $served_sha attesté sur /api/health"
    elif [ -n "$served_sha" ]; then
      echo "   ⚠ Note : commit servi ($served_sha) vs attendu ($GIT_COMMIT_SHA)"
    fi
    exit 0
  fi
  sleep 3
done
echo "   ✗ le conteneur n'est pas devenu sain : docker logs mission-control" >&2
docker logs --tail 40 mission-control >&2 || true
exit 1
REMOTE
} | "${SSH[@]}" "DIR='$DIR' bash -s"

echo "→ [3/4] Tâches planifiées de l'hôte (relevé GitHub, relais WhatsApp, sauvegarde)"
"${SSH[@]}" "DIR='$DIR' bash -s" <<'REMOTE'
set -euo pipefail
START="# >>> mission-control >>>"; END="# <<< mission-control <<<"
# Superviseur SEO actif (conteneur superviseur-seo existant ET MC_SEO_SUPERVISOR_ENABLED différent de 0 : test commun dans
# deploy/superviseur-actif.sh, déjà envoyé à l'étape 1) : il remplace le relais Claude d'OpenClaw, donc la ligne « run-job.sh claude »
# n'est pas remise EN SERVICE (jamais deux relais). Elle reste dans la crontab en commentaire AVEC la marque d'install.sh (MARQUE_CRON,
# définie une seule fois dans superviseur-actif.sh) : « desinstaller.sh --retour-ancien-relais » la retrouve et la réactive.
# Fichier absent, conteneur absent ou MC_SEO_SUPERVISOR_ENABLED=0 : comportement inchangé (ligne active).
CLAUDE_CRON="* * * * * cd $DIR && ./deploy/run-job.sh claude >> logs/claude.log 2>&1"
if [ -r "$DIR/deploy/superviseur-actif.sh" ]; then
  # shellcheck disable=SC1091
  . "$DIR/deploy/superviseur-actif.sh"
  if superviseur_actif; then
    CLAUDE_CRON="# relais Claude d'OpenClaw remplacé par le superviseur SEO (deploy/superviseur) ; retour : desinstaller.sh --retour-ancien-relais
${MARQUE_CRON}$CLAUDE_CRON"
  fi
  # Lecture sûre de la crontab : si « crontab -l » échoue pour une autre raison que « no crontab for … », on ne réécrit RIEN
  # (un « crontab - » effacerait toutes les lignes de l'utilisateur).
  if crontab_lire_sure; then
    cron_hors_bloc="$(printf '%s\n' "$CRON_COURANTE" | sed "/$START/,/$END/d")"
    if {
      [ -z "$cron_hors_bloc" ] || printf '%s\n' "$cron_hors_bloc"
      cat <<CRON
$START
*/30 * * * * cd $DIR && ./deploy/run-job.sh collect >> logs/collect.log 2>&1
* * * * * cd $DIR && ./deploy/run-job.sh relay >> logs/relay.log 2>&1
$CLAUDE_CRON
17 3 * * * cd $DIR && ./deploy/backup.sh >> logs/backup.log 2>&1
5 4 * * 0 cd $DIR && for f in logs/*.log; do tail -n 2000 "\$f" > "\$f.tmp" && mv "\$f.tmp" "\$f"; done
$END
CRON
    } | crontab -; then
      crontab -l | sed -n "/$START/,/$END/p"
    else
      echo "   ⚠ écriture de la crontab refusée : crontab inchangée." >&2
    fi
  else
    echo "   ⚠ tâches planifiées NON mises à jour (crontab illisible, voir ci-dessus). Le reste du déploiement continue." >&2
  fi
else
  echo "   ⚠ deploy/superviseur-actif.sh absent du dossier envoyé : tâches planifiées NON mises à jour." >&2
fi
REMOTE

echo "→ [4/4] Skill OpenClaw (pilotage depuis WhatsApp) et relais Claude (issues → pull requests)"
"${SSH[@]}" "cd '$DIR' && ./deploy/install-skill.sh"
"${SSH[@]}" "cd '$DIR' && ./deploy/install-claude-relay.sh"

echo
echo "✓ Déployé. Accès depuis ton PC :"
echo "    ssh -N -L 3200:127.0.0.1:3200 $HOST      puis      http://localhost:3200"
echo "  Mot de passe du dashboard :  ssh $HOST \"grep DASHBOARD_PASSWORD $DIR/.env\""
echo "  ⚠ Sauvegarde ENCRYPTION_KEY (dans $DIR/.env) ailleurs que sur ce serveur."
echo "  Statistiques de visites : Umami écoute sur 127.0.0.1:3300 (tunnel SSH ou nginx + HTTPS) — voir docs/ANALYTICS.md."
