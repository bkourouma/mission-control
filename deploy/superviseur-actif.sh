#!/usr/bin/env bash
# Fichier SOURCÉ (". superviseur-actif.sh"), jamais exécuté seul. Commun à deploy.sh (côté VPS), install-claude-relay.sh
# et deploy/superviseur/lib.sh. Il doit rester dans l'archive envoyée par deploy.sh (dossier deploy/).
#   MARQUE_CRON            marque posée devant une ligne de crontab mise en commentaire par le superviseur. UNE SEULE définition :
#                          lib.sh la reprend d'ici, desinstaller.sh --retour-ancien-relais la retire pour réactiver la ligne.
#   superviseur_actif      vrai si le conteneur « superviseur-seo » existe ET que MC_SEO_SUPERVISOR_ENABLED n'est pas 0/false/no/non/off
#                          (réglage lu dans SUP_ENV_FILE, défaut ~/superviseur-seo/.env.superviseur). Fichier ou conteneur absent = faux
#                          (garde-fou : sans conteneur, on garde les lignes de l'ancien relais, jamais « plus aucun relais »).
#   crontab_lire_sure      lit la crontab dans CRON_COURANTE. Retour 0 = lue (ou « no crontab for … » : vide) ; 1 = lecture impossible
#                          pour une autre raison : l'appelant NE DOIT PAS réécrire la crontab (un « crontab - » l'effacerait).
# Sans effet de bord à la lecture ; sûr sous « set -euo pipefail ».
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  echo "superviseur-actif.sh se source, il ne s'exécute pas." >&2
  exit 2
fi

MARQUE_CRON="#superviseur-seo# "

superviseur_actif() {
  local env="${SUP_ENV_FILE:-$HOME/superviseur-seo/.env.superviseur}" v
  [ -f "$env" ] || return 1
  command -v docker >/dev/null 2>&1 || return 1
  docker inspect --type container superviseur-seo >/dev/null 2>&1 || return 1
  v="$(grep -E '^MC_SEO_SUPERVISOR_ENABLED=' "$env" | tail -n 1 | cut -d= -f2- | tr -d "\"' \r" | tr '[:upper:]' '[:lower:]' || true)"
  case "$v" in 0|false|no|non|off) return 1 ;; esac
  return 0
}

CRON_COURANTE=""
crontab_lire_sure() {
  local err
  CRON_COURANTE=""
  if ! command -v crontab >/dev/null 2>&1; then
    echo "   ⚠ commande crontab introuvable : crontab non modifiée" >&2
    return 1
  fi
  err="$(mktemp)" || { echo "   ⚠ fichier temporaire impossible : crontab non modifiée" >&2; return 1; }
  if CRON_COURANTE="$(crontab -l 2>"$err")"; then rm -f "$err"; return 0; fi
  if grep -qi 'no crontab' "$err"; then CRON_COURANTE=""; rm -f "$err"; return 0; fi
  echo "   ⚠ lecture de la crontab impossible ($(head -n 1 "$err" | cut -c1-120)) : crontab non modifiée" >&2
  CRON_COURANTE=""
  rm -f "$err"
  return 1
}
