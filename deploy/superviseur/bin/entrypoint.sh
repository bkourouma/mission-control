#!/usr/bin/env bash
# Point d'entrée du conteneur superviseur (derrière tini). Prépare l'environnement de session, puis lance le mode demandé :
#   planificateur (défaut) · shell · controle · toute autre commande (exécutée telle quelle).
# Rien n'est écrit hors des volumes et des tmpfs : le système de fichiers racine est en lecture seule.
set -euo pipefail

mode="${1:-planificateur}"
[ "$#" -gt 0 ] && shift || true

umask 077

# Identité git et authentification HTTPS via la CLI gh (jeton lu dans GH_TOKEN : il n'est écrit nulle part sur disque).
git config --global user.name "${SUP_GIT_NAME:-Superviseur SEO}"
git config --global user.email "${SUP_GIT_EMAIL:-superviseur-seo@users.noreply.github.com}"
git config --global init.defaultBranch main
git config --global core.autocrlf false
git config --global --add safe.directory '*'
git config --global --replace-all credential.helper ''
git config --global --add credential.https://github.com.helper '!gh auth git-credential'

# Authentification de Claude Code. Le relais lance Claude avec un environnement filtré (liste blanche) : un jeton passé par
# variable n'y arriverait pas. On l'écrit donc dans un fichier de session (tmpfs, jamais dans un volume), que claude-wrapper.sh relit.
env_claude="$HOME/.claude-env"
: > "$env_claude"
chmod 600 "$env_claude"
for v in CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY ANTHROPIC_BASE_URL; do
  if [ -n "${!v:-}" ]; then printf 'export %s=%q\n' "$v" "${!v}" >> "$env_claude"; fi
done

mkdir -p /tmp/superviseur-verrous /work/logs /work/cache /work/worktrees /work/npm-cache
for d in /work/logs /work/cache /work/worktrees /work/npm-cache "$CLAUDE_CONFIG_DIR"; do
  [ -w "$d" ] || echo "AVERTISSEMENT : $d n'est pas accessible en écriture (volume manquant ou mauvais propriétaire)." >&2
done

case "$mode" in
  planificateur) exec /opt/superviseur/bin/planificateur.sh ;;
  shell)         exec bash -l "$@" ;;
  controle)      exec /opt/superviseur/bin/controle-interne.sh "$@" ;;
  *)             exec "$mode" "$@" ;;
esac
