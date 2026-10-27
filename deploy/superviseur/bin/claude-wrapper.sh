#!/usr/bin/env bash
# Lance Claude Code avec les identifiants de session (fichier tmpfs écrit par entrypoint.sh) : le relais filtre l'environnement
# de Claude, donc un jeton passé en variable n'y arriverait pas. Sans jeton, Claude utilise la connexion enregistrée dans
# le volume d'état (~/.claude). Sert de CLAUDE_CMD au relais.
set -euo pipefail
f="$HOME/.claude-env"
# shellcheck disable=SC1090
[ ! -r "$f" ] || . "$f"
exec claude "$@"
