#!/usr/bin/env bash
# Déploie (ou met à jour) Mission Control sur le VPS, depuis ton PC (Git Bash) :  bash deploy/deploy.sh
# Idempotent : on peut le relancer à chaque mise à jour. Il ne touche ni aux autres conteneurs, ni à nginx, ni aux autres ports.
#   MC_HOST  alias SSH du VPS            (défaut : CGCI)
#   MC_DIR   dossier sur le VPS          (défaut : /home/deployer/mission-control)
#   MC_HEALTH_TIMEOUT / MC_HEALTH_INTERVAL / MC_PUBLIC_TRIES : attente du conteneur (300 s), pause entre essais (5 s),
#   essais de l'adresse publique (6)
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

DEPLOY_SHA="$(git rev-parse HEAD 2>/dev/null || echo 'unknown')"
IMAGE_REF="${MC_IMAGE_REF:-}"
if [ -n "$IMAGE_REF" ]; then
  if [[ ! "$IMAGE_REF" =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._-]+@sha256:[a-f0-9]{64}$ || ! "$DEPLOY_SHA" =~ ^[a-f0-9]{40}$ ]]; then
    echo "Référence GHCR ou SHA Git invalide." >&2
    exit 1
  fi
  : "${MC_REGISTRY_USER:?Utilisateur GHCR manquant}" "${MC_REGISTRY_TOKEN:?Jeton GHCR manquant}"
fi

echo "→ [1/4] Envoi du code vers $HOST:$DIR"
# On repart d'un dossier source propre (sans toucher à .env, aux logs ni aux données, qui vivent dans un volume Docker).
"${SSH[@]}" "mkdir -p '$DIR/logs' && cd '$DIR' && rm -rf src scripts prisma deploy public docs"
tar --exclude=./node_modules --exclude=./.next --exclude=./data --exclude=./.git --exclude=./.claude --exclude=./.github \
    --exclude='./.env*' --exclude=./src/generated --exclude=./tsconfig.tsbuildinfo -cf - . \
  | "${SSH[@]}" "tar -xf - -C '$DIR'"

echo "→ [2/4] Préparation de l'image, démarrage et vérification"
# Réglages transmis au serveur par l'entrée standard (jamais dans la ligne de commande, visible dans la liste des processus).
PREAMBLE="$(printf 'export MC_PUBLIC_URL=%q GOOGLE_CLIENT_ID=%q GOOGLE_CLIENT_SECRET=%q GIT_COMMIT_SHA=%q' "${MC_PUBLIC_URL:-https://dashboard.allianceconsultants.net}" "${GOOGLE_CLIENT_ID:-}" "${GOOGLE_CLIENT_SECRET:-}" "$DEPLOY_SHA")"
{ printf '%s\n' "$PREAMBLE"
  printf 'HEALTH_TIMEOUT=%q HEALTH_INTERVAL=%q PUBLIC_TRIES=%q\n' "${MC_HEALTH_TIMEOUT:-300}" "${MC_HEALTH_INTERVAL:-5}" "${MC_PUBLIC_TRIES:-6}"
  printf 'IMAGE_REF=%q REGISTRY_USER=%q REGISTRY_TOKEN=%q\n' "$IMAGE_REF" "${MC_REGISTRY_USER:-}" "${MC_REGISTRY_TOKEN:-}"
  cat <<'REMOTE'
set -euo pipefail
cd "$DIR"
chmod +x deploy/*.sh
umask 077

if [ -n "$IMAGE_REF" ]; then
  echo "   Téléchargement de $IMAGE_REF"
  (
    registry_config="$(mktemp -d)"
    trap 'rm -f -- "$registry_config/config.json"; rmdir -- "$registry_config"' EXIT
    # Uniquement le temps du pull, sans modifier les identifiants Docker de l'hôte.
    auth="$(printf '%s:%s' "$REGISTRY_USER" "$REGISTRY_TOKEN" | base64 -w0)"
    printf '{"auths":{"ghcr.io":{"auth":"%s"}}}\n' "$auth" > "$registry_config/config.json"
    docker --config "$registry_config" pull "$IMAGE_REF"
  )
  unset REGISTRY_TOKEN REGISTRY_USER

  image_id="$(docker image inspect --format '{{.Id}}' "$IMAGE_REF")"
  image_sha="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE_REF")"
  if [ "$image_sha" != "$GIT_COMMIT_SHA" ]; then
    echo "L'image téléchargée annonce $image_sha, commit attendu $GIT_COMMIT_SHA." >&2
    exit 1
  fi
  previous_image="$(docker container inspect --format '{{.Image}}' mission-control 2>/dev/null || true)"
  if [ -n "$previous_image" ] && [ "$previous_image" != "$image_id" ]; then
    docker image tag "$previous_image" mission-control:previous
  fi
  docker image tag "$image_id" mission-control:latest
fi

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

if [ -z "$IMAGE_REF" ]; then
  docker compose build --build-arg GIT_COMMIT_SHA="$GIT_COMMIT_SHA" 2>&1 | tail -n 25
fi
# Seulement le dashboard : l'état d'Umami (traité plus haut, avec avertissement) ne doit jamais bloquer son déploiement.
docker compose up -d --no-build --pull never --no-deps app
if [ -n "$IMAGE_REF" ]; then
  test "$(docker container inspect --format '{{.Image}}' mission-control)" = "$image_id"
fi
started_at="$(docker container inspect --format '{{.State.StartedAt}}' mission-control)"
# Sonde exécutée dans le conteneur (le jeton n'en sort pas) ; $1 = adresse de /api/health.
sonde() {
  docker exec mission-control node -e '
      const [url, expectedSha, startedAt] = process.argv.slice(1);
      const token = process.env.AGENT_TOKEN || "";
      if (token && url !== "http://127.0.0.1:3000/api/health" && new URL(url).protocol !== "https:") {
        throw new Error("HTTPS requis pour la sonde distante");
      }
      fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        redirect: "error",
        signal: AbortSignal.timeout(10000)
      })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        const proof = {
          http: r.status, sha: data.commitSha, database: data.database,
          worker: data.worker?.status, heartbeat: data.worker?.lastHeartbeatAt
        };
        console.log(JSON.stringify(proof));
        if (proof.http !== 200 || proof.sha !== expectedSha || proof.database !== "CONNECTED" ||
            proof.worker !== "ONLINE" || !(Date.parse(proof.heartbeat) >= Date.parse(startedAt))) {
          process.exitCode = 1;
        }
      })
      .catch((err) => {
        console.error("Sonde de déploiement :", err.name, err.cause?.code || err.cause?.message || "");
        process.exitCode = 1;
      });
  ' "$1" "$GIT_COMMIT_SHA" "$started_at"
}
# La preuve indispensable est locale : nouveau conteneur sain, bon SHA, base connectée, worker en ligne.
local_url=http://127.0.0.1:3000/api/health
local_ok=0
deadline=$((SECONDS + HEALTH_TIMEOUT))
while [ "$SECONDS" -lt "$deadline" ]; do
  s=$(docker inspect --format '{{.State.Health.Status}}' mission-control 2>/dev/null || echo absent)
  if [ "$s" = healthy ] && sonde "$local_url"; then
    local_ok=1
    break
  fi
  sleep "$HEALTH_INTERVAL"
done

if [ "$local_ok" != 1 ]; then
  echo "   ✗ Santé non confirmée après le démarrage (commit attendu : $GIT_COMMIT_SHA)." >&2
  docker logs --tail 40 mission-control >&2 || true
  exit 1
fi
echo "   ✓ Déploiement vérifié sur $local_url"

# L'adresse publique (DNS, certificat, nginx) est vérifiée aussi, mais son échec seul n'annule pas un déploiement sain : il est
# signalé en avertissement GitHub et les étapes suivantes (tâches planifiées, skill, relais) tournent quand même.
[ -n "$IMAGE_REF" ] || exit 0
public_url="${MC_PUBLIC_URL%/}/api/health"
for ((try = 1; try <= PUBLIC_TRIES; try++)); do
  if result="$(sonde "$public_url" 2>&1)"; then
    printf '%s\n' "$result"
    echo "   ✓ Adresse publique vérifiée : $public_url"
    exit 0
  fi
  printf '%s\n' "$result"
  [ "$try" -ge "$PUBLIC_TRIES" ] || sleep "$HEALTH_INTERVAL"
done
echo "::warning::Adresse publique $public_url NON vérifiée après $PUBLIC_TRIES essais ($(printf '%s\n' "$result" | grep -m1 -E 'Sonde|Error|^\{' || true)). Le nouveau conteneur est sain en local : contrôler DNS, certificat et nginx."
exit 0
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
