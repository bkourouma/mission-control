#!/bin/sh
# Appelle l'API agent de Mission Control sans jamais afficher l'URL ni le jeton.
#   mc.sh GET   /api/agent/projects
#   mc.sh POST  /api/agent/projects/REF/cards  <<'JSON' … JSON     (corps JSON sur l'entrée standard)
#   mc.sh PATCH /api/agent/cards/ID            <<'JSON' … JSON
#   mc.sh enc "Évolution Immo"                  → encodage pour un chemin d'URL
# Les variables MC_URL et MC_TOKEN sont lues dans le fichier d'environnement de l'agent (hors workspace).
set -eu

if [ "${1:-}" = "enc" ]; then
  printf '%s' "${2:-}" | od -An -v -tx1 | tr -d '\n' | sed 's/ /%/g'
  echo
  exit 0
fi

method="${1:?usage: mc.sh GET|POST|PATCH /api/agent/... [corps JSON sur stdin]}"
path="${2:?chemin manquant}"
case "$path" in /api/agent/*) ;; *) echo "mc.sh : seuls les chemins /api/agent/ sont autorisés." >&2; exit 2 ;; esac
case "$method" in GET|POST|PATCH) ;; *) echo "mc.sh : méthode non autorisée (GET, POST, PATCH uniquement)." >&2; exit 2 ;; esac

env_file="${MC_ENV_FILE:-/home/node/.openclaw/mission-control.env}"
[ -r "$env_file" ] || { echo "mc.sh : fichier d'environnement introuvable." >&2; exit 2; }
set -a
# shellcheck disable=SC1090
. "$env_file"
set +a
: "${MC_URL:?MC_URL absent du fichier d'environnement}" "${MC_TOKEN:?MC_TOKEN absent du fichier d'environnement}"

if [ "$method" = "GET" ]; then
  curl -sS -m 20 -X GET -H "Authorization: Bearer $MC_TOKEN" -w '\nHTTP %{http_code}\n' "${MC_URL%/}$path"
else
  curl -sS -m 20 -X "$method" -H "Authorization: Bearer $MC_TOKEN" -H "Content-Type: application/json" --data-binary @- -w '\nHTTP %{http_code}\n' "${MC_URL%/}$path"
fi
