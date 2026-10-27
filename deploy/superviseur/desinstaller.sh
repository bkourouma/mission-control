#!/usr/bin/env bash
# Désinstalle le conteneur cloisonné « superviseur-seo » (hôte VPS).
#   ./desinstaller.sh [--dry-run] [--purger] [--supprimer-image] [--oui] [--sans-sauvegarde] [--retour-ancien-relais] [--aide]
# Par défaut : arrête et retire le conteneur et le réseau dédié, et CONSERVE les volumes (connexion Claude, journaux…).
# Jamais de « docker system prune », ni de « docker volume prune », ni de « compose down -v ».
# Ne touche qu'aux ressources dont le nom commence par « superviseur-seo ». Ne supprime jamais le fichier de secrets (.env.superviseur).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=lib.sh
. ./lib.sh

PURGER=0
SUPPRIMER_IMAGE=0
OUI=0
SANS_SAUVEGARDE=0
RETOUR_ANCIEN=0

aide() {
  cat <<'AIDE'
Usage : ./desinstaller.sh [--dry-run] [--purger] [--supprimer-image] [--oui] [--sans-sauvegarde] [--retour-ancien-relais] [--aide]

Par défaut : retire le conteneur et le réseau dédié (docker compose down, sans -v). Les 6 volumes
superviseur-seo-* sont CONSERVÉS : une réinstallation retrouve la connexion Claude, l'état du relais, les journaux et les caches.

Options :
  --dry-run            affiche chaque action sans rien modifier
  --supprimer-image    retire aussi l'image du superviseur
  --purger             supprime aussi les 6 volumes superviseur-seo-* (IRRÉVERSIBLE) ; demande de taper « PURGER »
  --oui                ne demande pas la confirmation de --purger (et lance la sauvegarde sans question)
  --sans-sauvegarde    avec --purger : ne propose pas de sauvegarde préalable
  --retour-ancien-relais
                       APRÈS le retrait du conteneur, réactive l'ancien relais OpenClaw dans la crontab (retire la marque
                       « #superviseur-seo# », sinon relit la dernière sauvegarde crontab-*) et écrit
                       MC_SEO_SUPERVISOR_ENABLED=0 dans le fichier de secrets (pour que deploy.sh garde la ligne de l'ancien relais).
                       Utilisable seul, même si le conteneur est déjà retiré.
  --aide               affiche ce message

Le fichier de secrets (.env.superviseur, défaut ~/superviseur-seo/, ou SUP_ENV_FILE) n'est jamais supprimé.
AIDE
}

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --purger) PURGER=1 ;;
    --supprimer-image) SUPPRIMER_IMAGE=1 ;;
    --oui) OUI=1 ;;
    --sans-sauvegarde) SANS_SAUVEGARDE=1 ;;
    --retour-ancien-relais) RETOUR_ANCIEN=1 ;;
    --aide|-h|--help) aide; exit 0 ;;
    *) echo "Option inconnue : $arg (voir --aide)" >&2; exit 2 ;;
  esac
done

if [ "$DRY_RUN" = "1" ]; then info "Mode dry-run : aucune modification ne sera faite."; fi
garde_nom "$CONTENEUR" "$RESEAU" "${VOLUMES[@]}"
exiger_docker

IMAGE="$(image_superviseur)"
DOCKER_OK=0
if docker_disponible; then DOCKER_OK=1; fi

# État actuel (lectures inoffensives ; si Docker est indisponible en dry-run, tout est supposé présent).
a_conteneur=1; a_reseau=1; a_image=1
volumes_presents=("${VOLUMES[@]}")
if [ "$DOCKER_OK" = "1" ]; then
  conteneur_existe || a_conteneur=0
  reseau_existe || a_reseau=0
  docker image inspect "$IMAGE" >/dev/null 2>&1 || a_image=0
  volumes_presents=()
  for v in "${VOLUMES[@]}"; do
    if volume_existe "$v"; then volumes_presents+=("$v"); fi
  done
else
  info "Docker indisponible : l'état réel n'est pas lu (dry-run), toutes les ressources sont supposées présentes."
fi

# ── Confirmation et sauvegarde (avant toute suppression de volumes) ─────────────────────────────────────────
if [ "$PURGER" = "1" ] && [ "${#volumes_presents[@]}" -gt 0 ]; then
  info "PURGE demandée : les volumes suivants seront supprimés DÉFINITIVEMENT :"
  for v in "${volumes_presents[@]}"; do info "  - $v"; done
  if [ "$DRY_RUN" = "1" ]; then
    if [ "$OUI" = "1" ]; then info "[dry-run] confirmation « PURGER » ignorée (--oui)"; else info "[dry-run] demanderait de taper exactement « PURGER »"; fi
  elif [ "$OUI" != "1" ]; then
    if [ ! -t 0 ]; then abandon "confirmation impossible sans terminal : relance dans un terminal ou ajoute --oui."; fi
    printf 'Tape exactement PURGER pour confirmer : '
    read -r reponse
    if [ "$reponse" != "PURGER" ]; then info "Confirmation incorrecte : rien n'a été supprimé."; exit 1; fi
  fi

  if [ "$SANS_SAUVEGARDE" != "1" ]; then
    lancer_sauvegarde=1
    if [ "$OUI" != "1" ] && [ "$DRY_RUN" != "1" ]; then
      printf 'Lancer une sauvegarde (connexion Claude, état du relais, journaux) avant la purge ? [O/n] '
      read -r rep
      case "$rep" in n|N|non|NON) lancer_sauvegarde=0 ;; esac
    fi
    if [ "$lancer_sauvegarde" = "1" ]; then
      if [ "$DRY_RUN" = "1" ]; then
        info "[dry-run] ./sauvegarder.sh (sauvegarde préalable à la purge) ; aperçu :"
        bash ./sauvegarder.sh --dry-run
      else
        bash ./sauvegarder.sh || abandon "la sauvegarde a échoué : purge annulée (relance avec --sans-sauvegarde pour passer outre)."
      fi
    else
      avert "purge sans sauvegarde préalable"
    fi
  fi
fi

# ── Conteneur et réseau ──────────────────────────────────────────────────────────────────────────────────
if [ "$a_conteneur" = "0" ] && [ "$a_reseau" = "0" ]; then
  info "Conteneur et réseau déjà désinstallés : rien à retirer."
else
  info "Arrêt et retrait du conteneur $CONTENEUR et du réseau $RESEAU"
  if [ -f "$FICHIER_ENV" ]; then
    # Jamais « -v » : les volumes ne sont pas touchés par cette commande.
    executer compose down --remove-orphans
  else
    # Sans fichier de secrets, compose ne peut pas lire sa configuration : retrait direct, ressources nommées uniquement.
    if [ "$a_conteneur" = "1" ]; then executer docker rm -f "$CONTENEUR"; fi
    if [ "$a_reseau" = "1" ]; then executer docker network rm "$RESEAU"; fi
  fi
fi

# ── Image ────────────────────────────────────────────────────────────────────────────────────────────────
if [ "$SUPPRIMER_IMAGE" = "1" ]; then
  garde_nom "$IMAGE"
  if [ "$a_image" = "1" ]; then
    executer docker image rm "$IMAGE"
  else
    info "Image $IMAGE déjà absente."
  fi
fi

# ── Volumes ──────────────────────────────────────────────────────────────────────────────────────────────
if [ "$PURGER" = "1" ]; then
  if [ "${#volumes_presents[@]}" -eq 0 ]; then
    info "Aucun volume superviseur-seo-* : rien à purger."
  else
    for v in "${volumes_presents[@]}"; do
      garde_nom "$v"
      executer docker volume rm "$v" || echec "volume $v non supprimé (encore utilisé ?)"
    done
  fi
else
  if [ "${#volumes_presents[@]}" -gt 0 ]; then
    info "Volumes CONSERVÉS (aucune donnée supprimée) :"
    for v in "${volumes_presents[@]}"; do info "  - $v"; done
    info "Pour les supprimer aussi : ./desinstaller.sh --purger (après ./sauvegarder.sh)."
  else
    info "Aucun volume superviseur-seo-* n'existe."
  fi
fi

# ── Ancien relais OpenClaw ──────────────────────────────────────────────────────────────────────────────────
# Le conteneur est déjà retiré ci-dessus : jamais deux relais actifs en même temps.
if [ "$RETOUR_ANCIEN" = "1" ]; then
  info "Retour à l'ancien relais OpenClaw"
  if [ "$DRY_RUN" = "1" ]; then
    info "[dry-run] réactivation de la ligne « run-job.sh claude » de la crontab (retrait de la marque « ${MARQUE_CRON% } », sinon dernière sauvegarde crontab-*)"
    info "[dry-run] ecrire MC_SEO_SUPERVISOR_ENABLED=0 dans $FICHIER_ENV (s'il existe)"
  elif ! crontab_disponible; then
    avert "commande crontab introuvable : réactive à la main la ligne « run-job.sh claude » (EDITOR=nano crontab -e)"
  elif restaurer_ancien_relais; then
    ok "ancien relais OpenClaw réactivé"
    if [ -f "$FICHIER_ENV" ]; then ecrire_variable MC_SEO_SUPERVISOR_ENABLED 0 && info "MC_SEO_SUPERVISOR_ENABLED=0 écrit dans $FICHIER_ENV (deploy.sh gardera la ligne de l'ancien relais)."; fi
    info "Contrôle : crontab -l | grep run-job.sh"
  elif [ "$?" = "2" ]; then
    avert "crontab illisible : elle n'a PAS été modifiée. Réactive à la main la ligne « run-job.sh claude » (EDITOR=nano crontab -e)"
  else
    avert "aucune ligne de l'ancien relais à restaurer (ni marque dans la crontab, ni sauvegarde crontab-* dans $(dossier_sauvegardes)). Ajoute-la à la main : EDITOR=nano crontab -e"
  fi
elif [ "$DRY_RUN" != "1" ] && crontab_disponible && ancien_relais_marque; then
  avert "l'ancien relais OpenClaw reste DÉSACTIVÉ dans la crontab (lignes « ${MARQUE_CRON% } »). Plus aucun relais n'est actif. Pour le réactiver : ./desinstaller.sh --retour-ancien-relais"
fi

info "Le fichier de secrets $FICHIER_ENV est conservé (il n'est jamais supprimé par ce script)."
if [ "$a_conteneur" = "0" ] && [ "$a_reseau" = "0" ] && [ "$PURGER" != "1" ] && [ "$SUPPRIMER_IMAGE" != "1" ] && [ "$RETOUR_ANCIEN" != "1" ]; then
  info "Déjà désinstallé : rien d'autre à faire."
fi
if [ "$NB_ECHEC" -gt 0 ]; then exit 1; fi
exit 0
