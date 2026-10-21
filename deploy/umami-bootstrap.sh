#!/usr/bin/env bash
# Première mise en route d'Umami (appelé par deploy.sh, une seule fois) :
#   1. remplace le mot de passe par défaut d'Umami (admin / umami, connu de tout le monde) par un mot de passe généré ;
#   2. l'enregistre dans le .env du dashboard (UMAMI_URL / UMAMI_USERNAME / UMAMI_PASSWORD) pour que le module SEO (écran Paramètres du site) puisse lire les chiffres.
# Idempotent : si UMAMI_PASSWORD est déjà dans le .env, il ne fait rien. Le mot de passe n'est JAMAIS affiché.
#   usage : deploy/umami-bootstrap.sh [fichier .env]        (UMAMI_LOCAL_URL : adresse d'Umami vue de l'hôte, défaut http://127.0.0.1:3300)
set -euo pipefail

ENV_FILE="${1:-.env}"
URL="${UMAMI_LOCAL_URL:-http://127.0.0.1:3300}"
ADMIN="admin"
DEFAULT_PASSWORD="umami"

if grep -q '^UMAMI_PASSWORD=.' "$ENV_FILE" 2>/dev/null; then
  echo "   Umami : identifiants déjà enregistrés dans $ENV_FILE"
  exit 0
fi

ready=0
for _ in $(seq 1 40); do
  if curl -sf "$URL/api/heartbeat" >/dev/null 2>&1; then ready=1; break; fi
  sleep 3
done
if [ "$ready" != 1 ]; then
  echo "   ✗ Umami ne répond pas sur $URL : docker logs umami" >&2
  exit 1
fi

# Lit un champ d'un JSON sur l'entrée standard (Node est déjà requis par les autres tâches de l'hôte).
json_field() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const v=JSON.parse(s)[process.argv[1]];if(v)console.log(v)}catch{}})' "$1"
}

token="$(curl -s -X POST "$URL/api/auth/login" -H 'Content-Type: application/json' \
  -d "{\"username\":\"$ADMIN\",\"password\":\"$DEFAULT_PASSWORD\"}" | json_field token || true)"

if [ -z "$token" ]; then
  # Le mot de passe par défaut ne marche plus : quelqu'un l'a déjà changé. On ne devine rien, on explique.
  echo "   ⚠ Umami : le mot de passe par défaut a déjà été changé. Ajoute à $ENV_FILE :" >&2
  echo "       UMAMI_URL=http://umami:3000   UMAMI_USERNAME=$ADMIN   UMAMI_PASSWORD=<ton mot de passe Umami>" >&2
  exit 0
fi

password="$(openssl rand -hex 16)"
status="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$URL/api/me/password" \
  -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
  -d "{\"currentPassword\":\"$DEFAULT_PASSWORD\",\"newPassword\":\"$password\"}")"
if [ "$status" != 200 ]; then
  echo "   ✗ Umami a refusé le changement de mot de passe (HTTP $status)." >&2
  exit 1
fi

umask 077
touch "$ENV_FILE"
# On retire d'éventuelles lignes UMAMI_* vides ou périmées avant d'écrire les bonnes.
grep -v '^UMAMI_' "$ENV_FILE" > "$ENV_FILE.tmp" || true
{
  echo "UMAMI_URL=http://umami:3000"
  echo "UMAMI_USERNAME=$ADMIN"
  echo "UMAMI_PASSWORD=$password"
} >> "$ENV_FILE.tmp"
mv "$ENV_FILE.tmp" "$ENV_FILE"
chmod 600 "$ENV_FILE"
echo "   Umami : mot de passe par défaut remplacé et enregistré dans $ENV_FILE"
