#!/usr/bin/env bash
# Installe le relais « Claude sur les dépôts » dans le conteneur OpenClaw :
#   scripts/relay-claude.mjs      → /home/node/mc-claude/relay-claude.mjs
#   scripts/relay/*.mjs           → /home/node/mc-claude/relay/         (sauf les *.test.mjs)
#   scripts/integration/*.mjs     → /home/node/mc-claude/integration/   (sauf les *.test.mjs ; copiés AVANT le point d'entrée)
# Exécuté sur le VPS par deploy.sh. Les dossiers de travail (/home/node/mc-claude/work : caches git et worktrees) et d'état
# (/home/node/mc-claude/state : verrous, PR suivies, demandes de correction) sont volontairement HORS de /home/node/.openclaw,
# que Claude n'a pas le droit de lire (jetons WhatsApp, identifiants GitHub et Claude).
# Ne touche à rien d'autre dans le conteneur. N'installe QUE des fichiers : rien ne tourne tant que le cron `claude` ne lance pas le relais.
# Crons optionnels de l'HÔTE (blocs délimités, remplacés à chaque installation ; celui de deploy.sh n'est pas touché) :
#   - suivi des PR : MC_PR_FOLLOW_CRON=1 (environnement, à défaut ligne du .env) → */5, bloc « mission-control pr-follow » ;
#   - intégration  : MC_INTEGRATE_CRON=1 (idem) → */10, bloc « mission-control integrate ».
# Superviseur SEO actif (deploy/superviseur-actif.sh) : le conteneur a ses propres suivis, donc ces deux blocs ne sont PAS posés (jamais
# deux suivis qui déposent des demandes de correction) et ceux qui existent sont mis en commentaire avec la marque d'install.sh
# (« desinstaller.sh --retour-ancien-relais » les réactive).
# Si « crontab -l » échoue pour une autre raison que « no crontab for … », la crontab n'est PAS réécrite (avertissement, code 0).
set -euo pipefail
cd "$(dirname "$0")/.."
C="${OPENCLAW_CONTAINER:-openclaw-openclaw-gateway-1}"
SRC="scripts/relay-claude.mjs"
SRC_DIR="scripts/relay"
INT_DIR="scripts/integration"
DST_DIR="/home/node/mc-claude"

if ! docker inspect "$C" >/dev/null 2>&1; then
  echo "   conteneur $C absent, étape ignorée"
  exit 0
fi

[ -f "$SRC" ] || { echo "   relais absent du dépôt ($SRC), étape ignorée"; exit 0; }

# Outils communs (superviseur_actif, MARQUE_CRON, crontab_lire_sure), dans la même archive que ce script.
CRON_OUTILS=1
if [ -r deploy/superviseur-actif.sh ]; then
  # shellcheck disable=SC1091
  . deploy/superviseur-actif.sh
else
  CRON_OUTILS=0
  echo "   ⚠ deploy/superviseur-actif.sh absent : crons de l'hôte non modifiés"
fi

# Copie atomique d'un fichier local dans le conteneur : écriture dans un .tmp puis renommage.
install_file() { # $1 = source locale, $2 = destination dans le conteneur
  docker exec -i -u node "$C" sh -c "cat > '$2.tmp' && mv '$2.tmp' '$2'" < "$1"
}

# copier_modules SOURCE DEST : copie les *.mjs (hors tests) ; MODULES_GARDES = liste des noms copiés, MODULES_NB = leur nombre.
MODULES_GARDES=" "
MODULES_NB=0
copier_modules() {
  local f name
  MODULES_GARDES=" "
  MODULES_NB=0
  [ -d "$1" ] || return 0
  for f in "$1"/*.mjs; do
    [ -f "$f" ] || continue
    name="$(basename "$f")"
    case "$name" in *.test.mjs) continue ;; esac
    install_file "$f" "$2/$name"
    MODULES_GARDES="$MODULES_GARDES$name "
    MODULES_NB=$((MODULES_NB + 1))
  done
}

# nettoyer_modules DEST GARDES : retire du conteneur les modules qui n'existent plus dans les sources.
nettoyer_modules() {
  docker exec -u node "$C" sh -c '
    cd "$1" || exit 0
    keep="$2"
    for f in *.mjs; do
      [ -e "$f" ] || continue
      case "$keep" in *" $f "*) ;; *) rm -f -- "$f" ;; esac
    done' sh "$1" "$2"
}

docker exec -u node "$C" mkdir -p "$DST_DIR/work" "$DST_DIR/state" "$DST_DIR/relay" "$DST_DIR/integration"
# Outil d'intégration d'abord, puis modules du relais (hors tests), puis le point d'entrée : un relais lancé pendant l'installation ne
# trouve jamais un relay-claude.mjs ou un integration-follow.mjs qui importe des modules absents ou anciens.
copier_modules "$INT_DIR" "$DST_DIR/integration"
GARDES_INT="$MODULES_GARDES"; NB_INT="$MODULES_NB"
copier_modules "$SRC_DIR" "$DST_DIR/relay"
GARDES_RELAY="$MODULES_GARDES"; NB_RELAY="$MODULES_NB"
install_file "$SRC" "$DST_DIR/relay-claude.mjs"
nettoyer_modules "$DST_DIR/relay" "$GARDES_RELAY"
nettoyer_modules "$DST_DIR/integration" "$GARDES_INT"
echo "   relais installé dans $DST_DIR ($NB_RELAY module(s) dans relay/, $NB_INT dans integration/)"

# drapeau NOM : vrai si la variable NOM vaut 1 (environnement, à défaut ligne du .env ; aucune autre ligne du .env n'est lue).
drapeau() {
  local v="${!1:-}"
  if [ -z "$v" ] && [ -f .env ]; then
    v="$(grep -m1 "^$1=" .env | cut -d= -f2- || true)"
  fi
  v="$(printf '%s' "$v" | tr -d '[:space:]"' | tr -d "'")"
  [ "$v" = 1 ]
}

# poser_bloc NOM PLANIFICATION TACHE : (re)pose le bloc délimité « mission-control NOM » dans la crontab de l'hôte.
poser_bloc() {
  local nom="$1" plan="$2" tache="$3" start end hors
  start="# >>> mission-control $nom"; end="# <<< mission-control $nom"
  crontab_lire_sure || return 0
  hors="$(printf '%s\n' "$CRON_COURANTE" | sed "/^$start\$/,/^$end\$/d")"
  if {
    [ -z "$hors" ] || printf '%s\n' "$hors"
    printf '%s\n%s cd %s && ./deploy/run-job.sh %s >> logs/%s.log 2>&1\n%s\n' "$start" "$plan" "$(pwd)" "$tache" "$tache" "$end"
  } | crontab -; then
    echo "   $nom : cron « $plan » activé (bloc « mission-control $nom »)"
  else
    echo "   ⚠ $nom : écriture de la crontab refusée, crontab inchangée"
  fi
}

# commenter_blocs : met en commentaire (avec la marque d'install.sh) les lignes actives des blocs pr-follow / integrate de l'hôte.
# Retour 1 si rien n'a changé.
commenter_blocs() {
  local nouvelle
  crontab_lire_sure || return 0
  nouvelle="$(printf '%s\n' "$CRON_COURANTE" | sed -E '/^# >>> mission-control (pr-follow|integrate)$/,/^# <<< mission-control (pr-follow|integrate)$/ s~^([^#].*run-job\.sh.*)$~'"$MARQUE_CRON"'\1~')"
  if [ "$nouvelle" = "$CRON_COURANTE" ]; then return 1; fi
  if printf '%s\n' "$nouvelle" | crontab -; then
    echo "   superviseur SEO actif : cron(s) pr-follow / integrate de l'hôte mis en commentaire (le conteneur a ses propres suivis)"
  else
    echo "   ⚠ écriture de la crontab refusée, crontab inchangée"
  fi
}

if [ "$CRON_OUTILS" = 1 ] && superviseur_actif; then
  if ! commenter_blocs; then
    echo "   superviseur SEO actif : aucun cron pr-follow / integrate à poser (le conteneur a ses propres suivis)"
  fi
elif [ "$CRON_OUTILS" = 1 ]; then
  if drapeau MC_PR_FOLLOW_CRON; then
    poser_bloc pr-follow '*/5 * * * *' pr-follow
  else
    echo "   suivi des PR : cron non modifié (pour l'activer : MC_PR_FOLLOW_CRON=1 dans .env, puis relancer ce script)"
  fi
  if drapeau MC_INTEGRATE_CRON; then
    poser_bloc integrate '*/10 * * * *' integrate
  else
    echo "   intégration : cron non modifié (pour l'activer : MC_INTEGRATE_CRON=1 dans .env, puis relancer ce script)"
  fi
fi

echo "   contrôle →"
./deploy/run-job.sh claude-check 2>&1 | sed 's/^/     /' || true
