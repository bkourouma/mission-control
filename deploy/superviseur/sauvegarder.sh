#!/usr/bin/env bash
# Sauvegarde l'état utile du superviseur SEO (hôte VPS).
#   ./sauvegarder.sh [--dry-run] [--destination DOSSIER] [--garder N] [--avec-worktrees] [--aide]
# Produit un dossier horodaté superviseur-seo-AAAAMMJJ-HHMMSS/ contenant un .tar.gz par volume :
#   claude-state (connexion Claude : SENSIBLE), etat (fiches de PR suivies, compteurs de tentatives : petit) et journaux ; en option worktrees.
# Jamais sauvegardés : cache-git et npm-cache (reconstructibles) ; JAMAIS le fichier de secrets (.env.superviseur).
set -euo pipefail
APPEL="$PWD"   # pour résoudre les chemins relatifs donnés par l'appelant
cd "$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=lib.sh
. ./lib.sh

DESTINATION="${SUP_BACKUP_DIR:-}"
GARDER=7
AVEC_WORKTREES=0

aide() {
  cat <<'AIDE'
Usage : ./sauvegarder.sh [--dry-run] [--destination DOSSIER] [--garder N] [--avec-worktrees] [--aide]

Sauvegarde les volumes claude-state (connexion Claude), etat (fiches de PR, compteurs : petit) et journaux, chacun dans un .tar.gz, regroupés dans un
dossier horodaté superviseur-seo-AAAAMMJJ-HHMMSS/. Les volumes sont lus en lecture seule par un conteneur
éphémère sans réseau ; le superviseur peut continuer à tourner.

Options :
  --destination DOSSIER   dossier des sauvegardes (défaut : ~/superviseur-seo/sauvegardes, ou SUP_BACKUP_DIR)
  --garder N              nombre de sauvegardes conservées (défaut : 7) ; les plus anciennes sont supprimées
  --avec-worktrees        inclut aussi le volume worktrees (reconstructible, volumineux)
  --dry-run               affiche chaque action sans rien écrire
  --aide                  affiche ce message

ATTENTION : l'archive claude-state contient la connexion à Claude. Traite la sauvegarde comme un SECRET :
droits 600/700, jamais dans un dépôt, jamais envoyée par messagerie ou dans un chat.
AIDE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --avec-worktrees) AVEC_WORKTREES=1 ;;
    --destination)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then echo "--destination attend un dossier (voir --aide)" >&2; exit 2; fi
      DESTINATION="$2"; shift ;;
    --garder)
      if [ "$#" -lt 2 ] || [[ ! "$2" =~ ^[1-9][0-9]*$ ]]; then echo "--garder attend un entier supérieur ou égal à 1 (voir --aide)" >&2; exit 2; fi
      GARDER="$2"; shift ;;
    --aide|-h|--help) aide; exit 0 ;;
    *) echo "Option inconnue : $1 (voir --aide)" >&2; exit 2 ;;
  esac
  shift
done

if [ "$DRY_RUN" = "1" ]; then info "Mode dry-run : rien ne sera écrit."; fi

DEFAUT=0
if [ -z "$DESTINATION" ]; then DESTINATION="$HOME/superviseur-seo/sauvegardes"; DEFAUT=1; fi
case "$DESTINATION" in /*) ;; *) DESTINATION="$APPEL/$DESTINATION" ;; esac

IMAGE="$(image_superviseur)"
garde_nom "${VOLUMES[@]}"

# Volumes à sauvegarder (claude-state, etat, journaux, et en option worktrees). Jamais cache-git ni npm-cache.
A_SAUVER=(superviseur-seo-claude-state superviseur-seo-etat superviseur-seo-journaux)
if [ "$AVEC_WORKTREES" = "1" ]; then A_SAUVER+=(superviseur-seo-worktrees); fi

cat >&2 <<'ATTENTION'
ATTENTION : cette sauvegarde contient la connexion à Claude (volume claude-state).
Traite l'archive comme un secret : ne la copie pas dans un dépôt, ne l'envoie pas par messagerie.
ATTENTION

exiger_docker
DOCKER_OK=0
if docker_disponible; then DOCKER_OK=1; fi

if [ "$DOCKER_OK" = "1" ] && ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  if [ "$DRY_RUN" = "1" ]; then avert "image $IMAGE absente (lance ./install.sh avant une vraie sauvegarde)"
  else abandon "image $IMAGE absente : lance ./install.sh d'abord (elle fournit l'outil tar)."; fi
fi

HORODATAGE="$(date +%Y%m%d-%H%M%S)"
NOM_SAUVEGARDE="superviseur-seo-$HORODATAGE"
EN_COURS="$DESTINATION/.en-cours-$NOM_SAUVEGARDE"
FINAL="$DESTINATION/$NOM_SAUVEGARDE"

# ── Dossier de destination ───────────────────────────────────────────────────────────────────────────────
if [ "$DEFAUT" = "1" ]; then creer_dossier_prive "$(dirname "$DESTINATION")"; fi
if [ ! -d "$DESTINATION" ]; then
  creer_dossier_prive "$DESTINATION"
elif [ "$DEFAUT" = "1" ]; then
  executer chmod 700 "$DESTINATION"
fi
info "Destination : $DESTINATION (conservation : $GARDER sauvegarde(s))"
if [ "$DRY_RUN" != "1" ]; then
  # Nettoyage d'éventuels restes d'une sauvegarde interrompue.
  rm -rf "$DESTINATION"/.en-cours-superviseur-seo-* 2>/dev/null || true
  trap 'rm -rf "$EN_COURS"' EXIT
  ( umask 077; mkdir -p "$EN_COURS" )
fi

# ── Archivage : un .tar.gz par volume ────────────────────────────────────────────────────────────────────────
nb_ok=0
for volume in "${A_SAUVER[@]}"; do
  garde_nom "$volume"
  court="${volume#superviseur-seo-}"
  fichier="$EN_COURS/$court.tar.gz"
  if [ "$DOCKER_OK" = "1" ] && ! volume_existe "$volume"; then
    avert "volume $volume absent : ignoré"
    continue
  fi
  if [ "$DRY_RUN" = "1" ]; then
    info "[dry-run] docker run --rm --network none -u 1000:1000 -v $volume:/src:ro --entrypoint tar $IMAGE -C /src -czf - .  > $FINAL/$court.tar.gz"
    nb_ok=$((nb_ok + 1))
    continue
  fi
  info "Archivage de $volume..."
  if docker run --rm --network none -u 1000:1000 --read-only --cap-drop ALL --security-opt no-new-privileges:true \
       -v "$volume":/src:ro --entrypoint tar "$IMAGE" -C /src -czf - . > "$fichier"; then
    chmod 600 "$fichier"
    ok "$court.tar.gz ($(du -h "$fichier" | cut -f1))"
    nb_ok=$((nb_ok + 1))
  else
    rm -f "$fichier"
    echec "archivage de $volume impossible"
  fi
done

if [ "$DRY_RUN" = "1" ]; then
  info "[dry-run] mv $EN_COURS -> $FINAL ; rotation : conserver les $GARDER plus récentes"
  exit 0
fi

if [ "$NB_ECHEC" -gt 0 ]; then
  echo "Sauvegarde incomplète : rien n'est enregistré (l'ancienne rotation est conservée)." >&2
  exit 1
fi
if [ "$nb_ok" -eq 0 ]; then
  avert "aucun volume à sauvegarder (le superviseur n'a pas encore été installé ?)"
  exit 0
fi

chmod 700 "$EN_COURS"
mv "$EN_COURS" "$FINAL"
ok "sauvegarde enregistrée : $FINAL"

# ── Rotation : ne garder que les N plus récentes (noms horodatés stricts, dans la destination uniquement) ────────
mapfile -t anciennes < <(find "$DESTINATION" -mindepth 1 -maxdepth 1 -type d -name 'superviseur-seo-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]' | sort -r)
if [ "${#anciennes[@]}" -gt "$GARDER" ]; then
  for ancienne in "${anciennes[@]:$GARDER}"; do
    rm -rf -- "$ancienne"
    info "Ancienne sauvegarde supprimée : $(basename "$ancienne")"
  done
fi
exit 0
