#!/usr/bin/env bash
# Bibliothèque commune des scripts du superviseur SEO (install.sh, verifier.sh, desinstaller.sh, sauvegarder.sh).
# Elle est SOURCÉE (". ./lib.sh"), jamais exécutée seule. À exécuter sur l'HÔTE VPS.
# Garde-fou central : aucune action ne touche à une ressource Docker dont le nom ne commence pas par « superviseur-seo »
# (jamais mission-control, umami, openclaw). Voir garde_nom.

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  echo "lib.sh est une bibliothèque : elle se source, elle ne s'exécute pas." >&2
  exit 2
fi

# ── Contrat fixe ─────────────────────────────────────────────────────────────────────────────────
DIR_SUP="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJET="superviseur-seo"
SERVICE="superviseur"
CONTENEUR="superviseur-seo"
RESEAU="superviseur-seo-net"
VOLUMES=(
  superviseur-seo-claude-state
  superviseur-seo-cache-git
  superviseur-seo-worktrees
  superviseur-seo-journaux
  superviseur-seo-npm-cache
)
FICHIER_COMPOSE="$DIR_SUP/docker-compose.superviseur.yml"
# Secrets : HORS du dépôt (deploy.sh efface deploy/ à chaque déploiement).
# Défaut : ~/superviseur-seo/.env.superviseur ; autre emplacement : variable SUP_ENV_FILE.
FICHIER_ENV="${SUP_ENV_FILE:-$HOME/superviseur-seo/.env.superviseur}"
case "$FICHIER_ENV" in /*|[A-Za-z]:*) ;; *) FICHIER_ENV="$PWD/$FICHIER_ENV" ;; esac
# Le compose lit le même fichier (env_file: ${SUP_ENV_FILE}) : export obligatoire avant tout appel compose.
export SUP_ENV_FILE="$FICHIER_ENV"
FICHIER_ENV_EXEMPLE="$DIR_SUP/.env.superviseur.example"
CONTROLE_INTERNE="/opt/superviseur/bin/controle-interne.sh"

# Git Bash (Windows) : pas de conversion des chemins de conteneur (/opt/...) en chemins Windows.
export MSYS_NO_PATHCONV=1

DRY_RUN="${DRY_RUN:-0}"
NB_ECHEC=0
NB_AVERT=0

# ── Messages ─────────────────────────────────────────────────────────────────────────────────────
info()   { printf '%s\n' "$*"; }
ok()     { printf 'OK     %s\n' "$*"; }
avert()  { printf 'AVERT  %s\n' "$*" >&2; NB_AVERT=$((NB_AVERT + 1)); }
echec()  { printf 'ECHEC  %s\n' "$*" >&2; NB_ECHEC=$((NB_ECHEC + 1)); }
# Échec fatal : message puis arrêt immédiat.
abandon() { echec "$*"; exit 1; }

# Image du superviseur (valeur d'environnement, sinon celle de .env.superviseur, sinon le défaut du compose).
image_superviseur() {
  local v="${SUP_IMAGE:-}"
  [ -n "$v" ] || v="$(lire_variable SUP_IMAGE)"
  printf '%s' "${v:-superviseur-seo:local}"
}

# ── Exécution (avec --dry-run) ───────────────────────────────────────────────────────────────────
# Affiche la commande qui serait lancée (compose est développé en commande complète).
afficher_commande() {
  if [ "${1:-}" = "compose" ]; then
    shift
    printf 'docker compose -p %s -f %s --env-file %s %s' "$PROJET" "$FICHIER_COMPOSE" "$FICHIER_ENV" "$*"
  else
    printf '%s' "$*"
  fi
}

# executer CMD [ARGS...] : lance la commande, ou en dry-run l'affiche sans rien faire.
executer() {
  if [ "$DRY_RUN" = "1" ]; then
    printf '[dry-run] %s\n' "$(afficher_commande "$@")"
    return 0
  fi
  "$@"
}

# compose ARGS... : enveloppe unique de docker compose (--env-file sert à l'interpolation des ${SUP_*}).
compose() {
  docker compose -p "$PROJET" -f "$FICHIER_COMPOSE" --env-file "$FICHIER_ENV" "$@"
}

# ── Variables de .env.superviseur (valeurs jamais affichées) ─────────────────────────────────────────
# lire_variable NOM : écrit la valeur sur la sortie standard (vide si absente). À n'utiliser que pour des tests
# « vide / non vide » ou pour des réglages non secrets (SUP_SUBNET, MC_SEO_SUPERVISOR_ENABLED…).
lire_variable() {
  local nom="${1:-}" v=""
  case "$nom" in ''|*[!A-Za-z0-9_]*) return 0 ;; esac
  [ -r "$FICHIER_ENV" ] || return 0
  v="$(grep -E "^${nom}=" "$FICHIER_ENV" 2>/dev/null | tail -n 1 | cut -d= -f2- || true)"
  v="${v%$'\r'}"
  v="${v#\"}"; v="${v%\"}"
  v="${v#\'}"; v="${v%\'}"
  printf '%s' "$v"
}

variable_remplie() { [ -n "$(lire_variable "${1:-}")" ]; }

# ── Dossiers privés ────────────────────────────────────────────────────────────────────────────────
# creer_dossier_prive DOSSIER : crée le dossier (et ses parents) en 700 s'il manque ; en dry-run, l'affiche seulement.
creer_dossier_prive() {
  local d="$1"
  if [ -d "$d" ]; then return 0; fi
  if [ "$DRY_RUN" = "1" ]; then printf '[dry-run] mkdir -p %s (droits 700)\n' "$d"; return 0; fi
  ( umask 077; mkdir -p "$d" )
  chmod 700 "$d"
}
# preparer_dossier_env : dossier parent du fichier de secrets (700).
preparer_dossier_env() { creer_dossier_prive "$(dirname "$FICHIER_ENV")"; }

# ── Garde : uniquement des ressources « superviseur-seo* » ──────────────────────────────────────────
# garde_nom NOM... : abandonne si un nom (conteneur, réseau, volume, image) ne commence pas par superviseur-seo.
garde_nom() {
  local n
  for n in "$@"; do
    case "$n" in
      superviseur-seo|superviseur-seo-*|superviseur-seo:*) ;;
      *) abandon "garde-fou : « ${n:-<vide>} » n'est pas une ressource du superviseur (préfixe superviseur-seo exigé). Rien n'est touché." ;;
    esac
  done
}

# ── Docker ───────────────────────────────────────────────────────────────────────────────────────
# docker_disponible : le démon répond-il ? (lecture inoffensive)
docker_disponible() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1
}

# exiger_docker : docker et compose v2 présents. En dry-run, simple avertissement.
exiger_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    if [ "$DRY_RUN" = "1" ]; then avert "docker est introuvable (le dry-run continue sans lui)"; return 0; fi
    abandon "docker est introuvable. Installe Docker Engine sur le VPS puis relance."
  fi
  if ! docker compose version >/dev/null 2>&1; then
    if [ "$DRY_RUN" = "1" ]; then avert "docker compose v2 est introuvable (le dry-run continue sans lui)"; return 0; fi
    abandon "docker compose v2 est introuvable (commande « docker compose »). Installe le plugin compose v2."
  fi
  if ! docker info >/dev/null 2>&1; then
    if [ "$DRY_RUN" = "1" ]; then avert "le démon Docker ne répond pas (le dry-run continue sans lui)"; return 0; fi
    abandon "le démon Docker ne répond pas (droits sur le socket ? service arrêté ?)."
  fi
  return 0
}

# Existence d'une ressource (lectures inoffensives ; faux si docker est indisponible).
conteneur_existe() { docker inspect --type container "$CONTENEUR" >/dev/null 2>&1; }
reseau_existe()    { docker network inspect "$RESEAU" >/dev/null 2>&1; }
volume_existe()    { docker volume inspect "$1" >/dev/null 2>&1; }

# ── Ancien relais OpenClaw (cron de l'hôte) : jamais deux relais actifs ────────────────────────────────────
# L'ancien relais est la ligne « run-job.sh claude » de la crontab de l'utilisateur (posée par deploy/deploy.sh).
# On la met en commentaire avec la marque ci-dessous, ce qui permet de la remettre à l'identique.
MARQUE_CRON="#superviseur-seo# "
# run-job.sh pose ce verrou (flock) tant qu'un run de l'ancien relais travaille.
VERROU_ANCIEN_RELAIS="/tmp/mission-control-claude.lock"
# Ligne active : ni vide, ni commentée, contient « run-job.sh claude » (« claude-check » n'est pas concerné).
MOTIF_ANCIEN_RELAIS='^[[:space:]]*[^#[:space:]].*run-job\.sh[[:space:]]+claude([[:space:]]|$)'

dossier_sauvegardes() { printf '%s' "${SUP_BACKUP_DIR:-$HOME/superviseur-seo/sauvegardes}"; }

# superviseur_actif : vrai sauf si MC_SEO_SUPERVISOR_ENABLED vaut 0/false/no/non/off (variable absente = actif, comme le planificateur).
superviseur_actif() {
  case "$(printf '%s' "$(lire_variable MC_SEO_SUPERVISOR_ENABLED)" | tr '[:upper:]' '[:lower:]')" in
    0|false|no|non|off) return 1 ;;
    *) return 0 ;;
  esac
}

# ecrire_variable NOM VALEUR : fixe une variable NON secrète dans le fichier de réglages (remplace ou ajoute ; n'affiche rien).
ecrire_variable() {
  local nom="$1" valeur="$2"
  case "$nom" in ''|*[!A-Za-z0-9_]*) return 1 ;; esac
  [ -f "$FICHIER_ENV" ] || return 1
  if grep -q -E "^${nom}=" "$FICHIER_ENV"; then
    sed -i "s|^${nom}=.*|${nom}=${valeur}|" "$FICHIER_ENV"
  else
    printf '%s=%s\n' "$nom" "$valeur" >> "$FICHIER_ENV"
  fi
}

crontab_disponible() { command -v crontab >/dev/null 2>&1; }
crontab_courante()   { crontab -l 2>/dev/null || true; }
# ancien_relais_actif : vrai si la crontab contient une ligne active de l'ancien relais.
ancien_relais_actif() { crontab_courante | grep -E -q "$MOTIF_ANCIEN_RELAIS"; }
# ancien_relais_marque : vrai si la crontab contient une ligne mise en commentaire par ce superviseur.
ancien_relais_marque() { crontab_courante | grep -F -q "$MARQUE_CRON"; }

# sauvegarder_crontab : copie la crontab dans <sauvegardes>/crontab-AAAAMMJJ-HHMM (600) et écrit le chemin sur la sortie standard.
sauvegarder_crontab() {
  local dossier f; dossier="$(dossier_sauvegardes)"
  f="$dossier/crontab-$(date +%Y%m%d-%H%M)"
  [ ! -e "$f" ] || f="$f-$(date +%S)"
  creer_dossier_prive "$dossier"
  ( umask 077; crontab_courante > "$f" )
  chmod 600 "$f"
  printf '%s' "$f"
}

# desactiver_ancien_relais : met en commentaire (marque) les lignes actives de l'ancien relais, rien d'autre.
desactiver_ancien_relais() {
  local nouvelle
  # Lue d'abord en entier, puis réinstallée : jamais de lecture et d'écriture simultanées de la crontab.
  nouvelle="$(crontab_courante | sed -E "s|^([[:space:]]*[^#[:space:]].*run-job\.sh[[:space:]]+claude([[:space:]].*)?)\$|${MARQUE_CRON}\1|")"
  printf '%s\n' "$nouvelle" | crontab -
}

# attendre_fin_ancien_relais : attend (SUP_ATTENTE_ANCIEN_RELAIS secondes, défaut 300) que le verrou de l'ancien relais soit libre.
# Retour 0 = aucun run en cours ; 1 = délai dépassé.
attendre_fin_ancien_relais() {
  local max="${SUP_ATTENTE_ANCIEN_RELAIS:-300}" debut=$SECONDS
  case "$max" in ''|*[!0-9]*) max=300 ;; esac
  if [ ! -e "$VERROU_ANCIEN_RELAIS" ]; then return 0; fi
  if ! command -v flock >/dev/null 2>&1; then
    avert "flock introuvable : impossible de savoir si un run de l'ancien relais est en cours"
    return 0
  fi
  while ! flock -n "$VERROU_ANCIEN_RELAIS" true 2>/dev/null; do
    [ $((SECONDS - debut)) -lt "$max" ] || return 1
    sleep 5
  done
  return 0
}

# restaurer_ancien_relais : remet la ligne d'origine. 1) retire la marque ; 2) sinon relit la dernière sauvegarde crontab-*.
# Écrit sur la sortie standard ce qui a été fait. Retour 1 si rien à restaurer.
restaurer_ancien_relais() {
  if ancien_relais_marque; then
    local nouvelle
    nouvelle="$(crontab_courante | sed "s|^${MARQUE_CRON}||")"
    printf '%s\n' "$nouvelle" | crontab -
    info "Ligne de l'ancien relais réactivée (marque « ${MARQUE_CRON% } » retirée)."
    return 0
  fi
  if ancien_relais_actif; then info "L'ancien relais est déjà actif dans la crontab : rien à restaurer."; return 0; fi
  local derniere ligne
  derniere="$(ls -1 "$(dossier_sauvegardes)"/crontab-* 2>/dev/null | sort | tail -n 1 || true)"
  if [ -z "$derniere" ]; then return 1; fi
  ligne="$(grep -E "$MOTIF_ANCIEN_RELAIS" "$derniere" | head -n 1 || true)"
  if [ -z "$ligne" ]; then return 1; fi
  local courante
  courante="$(crontab_courante)"
  { [ -z "$courante" ] || printf '%s\n' "$courante"; printf '%s\n' "$ligne"; } | crontab -
  info "Ligne de l'ancien relais remise depuis la sauvegarde $derniere."
}
