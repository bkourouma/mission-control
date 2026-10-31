#!/usr/bin/env bash
# Lance Claude Code avec UNE SEULE authentification, choisie par le dashboard pour ce run (variable MC_CLAUDE_AUTH,
# transmise par le relais) : API (clé ANTHROPIC_API_KEY) ou SUBSCRIPTION (jeton d'abonnement CLAUDE_CODE_OAUTH_TOKEN).
# Les secrets vivent dans deux fichiers de session distincts (tmpfs, écrits par entrypoint.sh) ; le wrapper n'en lit qu'un,
# donc Claude ne reçoit JAMAIS les deux ensemble. Le relais filtre l'environnement de Claude : un jeton passé en variable
# n'y arriverait pas, d'où ces fichiers. Aucune valeur de secret n'est affichée. Sert de CLAUDE_CMD au relais.
set -euo pipefail

# Rien ne doit venir de l'environnement hérité : on repart de zéro, même s'il contenait déjà un secret.
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_BASE_URL

f_api="$HOME/.claude-env-api"
f_abo="$HOME/.claude-env-abonnement"

# contient_secret FICHIER VARIABLE : vrai si le fichier fournit la variable non vide. Lecture dans un sous-shell :
# rien ne fuit dans le shell du wrapper, et rien n'est affiché.
contient_secret() {
  ( [ -r "$1" ] || exit 1
    # shellcheck disable=SC1090
    . "$1" >/dev/null 2>&1 || exit 1
    [ -n "${!2:-}" ] ) 2>/dev/null
}

erreur() { printf 'claude-wrapper : %s\n' "$*" >&2; exit 1; }

mode="${MC_CLAUDE_AUTH:-}"
case "$mode" in
  API|SUBSCRIPTION) ;;
  "")
    # Ancien relais qui ne transmet pas encore le choix : on n'accepte que le cas sans ambiguïté (un seul secret disponible).
    a=0; b=0
    contient_secret "$f_api" ANTHROPIC_API_KEY && a=1
    contient_secret "$f_abo" CLAUDE_CODE_OAUTH_TOKEN && b=1
    if [ "$a$b" = "10" ]; then mode=API
    elif [ "$a$b" = "01" ]; then mode=SUBSCRIPTION
    elif [ "$a$b" = "11" ]; then
      erreur "MC_CLAUDE_AUTH absent ou invalide alors que la clé API ET le jeton d'abonnement sont fournis : choix ambigu, refus de lancer Claude (valeurs attendues : API ou SUBSCRIPTION)."
    else
      erreur "MC_CLAUDE_AUTH absent ou invalide et aucun secret Claude fourni (valeurs attendues : API ou SUBSCRIPTION)."
    fi
    ;;
  *) erreur "MC_CLAUDE_AUTH absent ou invalide (valeur reçue non reconnue ; valeurs attendues : API ou SUBSCRIPTION). Refus de lancer Claude." ;;
esac

case "$mode" in
  API)
    # shellcheck disable=SC1090
    [ ! -r "$f_api" ] || . "$f_api"
    if [ -z "${ANTHROPIC_API_KEY:-}" ]; then
      erreur "mode API demandé mais ANTHROPIC_API_KEY est vide dans le conteneur. Pas de repli sur l'abonnement (dépense non prévue) : renseignez la clé avec ./saisir-secret.sh ANTHROPIC_API_KEY puis relancez ./install.sh."
    fi
    unset CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN
    ;;
  SUBSCRIPTION)
    # shellcheck disable=SC1090
    [ ! -r "$f_abo" ] || . "$f_abo"
    if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
      echo "claude-wrapper : AVERTISSEMENT : aucun jeton d'abonnement fourni ; Claude utilisera la connexion enregistrée dans le volume d'état (~/.claude), si elle existe." >&2
    fi
    unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN ANTHROPIC_BASE_URL
    ;;
esac

exec claude "$@"
