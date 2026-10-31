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
# variable n'y arriverait pas. On l'écrit donc dans DEUX fichiers de session (tmpfs, jamais dans un volume), un par secret : la clé API
# (+ ANTHROPIC_BASE_URL) d'un côté, le jeton d'abonnement de l'autre. claude-wrapper.sh n'en relit qu'un, selon MC_CLAUDE_AUTH (choix du dashboard).
env_api="$HOME/.claude-env-api"
env_abo="$HOME/.claude-env-abonnement"
# Plus de fichier mixte : un ancien « ~/.claude-env » (deux secrets ensemble) est supprimé s'il existe.
rm -f "$HOME/.claude-env"
: > "$env_api"; : > "$env_abo"
chmod 600 "$env_api" "$env_abo"
for v in ANTHROPIC_API_KEY ANTHROPIC_BASE_URL; do
  if [ -n "${!v:-}" ]; then printf 'export %s=%q\n' "$v" "${!v}" >> "$env_api"; fi
done
if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then printf 'export %s=%q\n' CLAUDE_CODE_OAUTH_TOKEN "$CLAUDE_CODE_OAUTH_TOKEN" >> "$env_abo"; fi

# État du relais (verrous, fiches de PR suivies, compteurs de tentatives) : volume dédié monté sur /work/state. Sans MC_STATE_DIR,
# le relais écrirait dans dirname(WORK_ROOT)/state, donc ici /work/state : on le fixe explicitement pour que ce soit voulu.
export MC_STATE_DIR="${MC_STATE_DIR:-/work/state}"

mkdir -p /tmp/superviseur-verrous /work/logs /work/cache /work/worktrees /work/npm-cache "$MC_STATE_DIR"
for d in /work/logs /work/cache /work/worktrees /work/npm-cache "$MC_STATE_DIR" "$CLAUDE_CONFIG_DIR"; do
  [ -w "$d" ] || echo "AVERTISSEMENT : $d n'est pas accessible en écriture (volume manquant ou mauvais propriétaire)." >&2
done

# Démarrage du conteneur (processus principal, enfant de tini) : aucun processus ne survit à un redémarrage, donc TOUS les verrous
# du relais laissés dans le volume d'état sont périmés. On les vide (évite aussi qu'un pid réutilisé fasse croire qu'un verrou est vivant).
# Jamais depuis « docker exec » ni un autre mode : un second entrypoint ne doit pas effacer les verrous d'un relais vivant.
if [ "$mode" = planificateur ] && [ "$PPID" = 1 ] && [ -d "$MC_STATE_DIR/locks" ]; then
  find "$MC_STATE_DIR/locks" -mindepth 1 -delete 2>/dev/null || echo "AVERTISSEMENT : verrous périmés non purgés dans $MC_STATE_DIR/locks." >&2
fi

case "$mode" in
  planificateur) exec /opt/superviseur/bin/planificateur.sh ;;
  shell)         exec bash -l "$@" ;;
  controle)      exec /opt/superviseur/bin/controle-interne.sh "$@" ;;
  *)             exec "$mode" "$@" ;;
esac
