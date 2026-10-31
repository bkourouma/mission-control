#!/usr/bin/env bash
# Saisie MASQUÉE d'un secret, écrite dans un fichier de réglages sans jamais passer par un argument, l'historique ou l'écran.
#   ./saisir-secret.sh [--fichier CHEMIN] NOM      ·      ./saisir-secret.sh --aide
# Variable de test SAISIR_SECRET_TEST=1 : lit les deux saisies sur l'entrée standard (deux lignes) au lieu d'exiger un terminal.
# Réservée aux essais automatiques (controle-statique.sh) ; en usage normal, ne la définissez pas.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=lib.sh
. ./lib.sh

NOMS_AUTORISES="GH_TOKEN ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN AGENT_TOKEN INGEST_TOKEN GITHUB_MERGE_TOKEN"

aide() {
  cat <<AIDE
Usage : ./saisir-secret.sh [--fichier CHEMIN] NOM

Demande un secret par une saisie MASQUÉE (rien à l'écran, rien dans l'historique, jamais en argument), la fait confirmer
par une seconde saisie, puis écrit « NOM=valeur » dans le fichier visé (remplace la ligne existante, sinon l'ajoute).

NOM autorisé : $NOMS_AUTORISES

Options :
  --fichier CHEMIN   fichier à modifier (défaut : le fichier de secrets du conteneur, $FICHIER_ENV).
                     Pour GITHUB_MERGE_TOKEN, visez le .env du DASHBOARD : ce jeton ne va jamais dans le fichier du conteneur.
  --aide             affiche ce message

Le fichier doit déjà exister. Ses droits sont conservés (jamais élargis). La valeur doit être non vide, sans espace, guillemet,
« # », « \$ », barre oblique inverse ni retour à la ligne. Après un changement du fichier du conteneur, relancez ./install.sh.
AIDE
}

fichier="$FICHIER_ENV"
nom=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --aide|-h|--help) aide; exit 0 ;;
    --fichier) [ "$#" -ge 2 ] || { echo "--fichier attend un chemin (voir --aide)" >&2; exit 2; }; fichier="$2"; shift 2 ;;
    -*) echo "Option inconnue : $1 (voir --aide)" >&2; exit 2 ;;
    *) [ -z "$nom" ] || { echo "Un seul NOM à la fois (voir --aide)" >&2; exit 2; }; nom="$1"; shift ;;
  esac
done

[ -n "$nom" ] || { echo "NOM manquant (voir --aide)" >&2; exit 2; }
autorise=0
for n in $NOMS_AUTORISES; do [ "$n" != "$nom" ] || autorise=1; done
[ "$autorise" = 1 ] || { echo "Nom refusé : « $nom ». Autorisés : $NOMS_AUTORISES" >&2; exit 2; }
[ -f "$fichier" ] || { echo "Fichier introuvable : $fichier (il doit déjà exister ; pour le fichier du conteneur, lancez d'abord ./install.sh)" >&2; exit 1; }
[ -w "$fichier" ] || { echo "Fichier non modifiable : $fichier" >&2; exit 1; }

# saisir INVITE : lit une valeur masquée dans la variable globale SAISIE (jamais affichée).
saisir() {
  SAISIE=""
  if [ "${SAISIR_SECRET_TEST:-}" = "1" ]; then
    IFS= read -r SAISIE || true
  else
    [ -t 0 ] || { echo "Une saisie au clavier est nécessaire (terminal interactif requis)." >&2; exit 1; }
    printf '%s' "$1" >&2
    IFS= read -rs SAISIE || true
    printf '\n' >&2
  fi
  SAISIE="${SAISIE%$'\r'}"
}

saisir "Valeur de $nom (masquée) : "; premiere="$SAISIE"
saisir "Confirmez la valeur (masquée) : "; seconde="$SAISIE"
SAISIE=""
[ -n "$premiere" ] || { echo "Valeur vide : rien n'est écrit." >&2; exit 1; }
[ "$premiere" = "$seconde" ] || { echo "Les deux saisies diffèrent : rien n'est écrit." >&2; exit 1; }
case "$premiere" in
  *[[:space:]]*|*\"*|*\'*|*'#'*|*'$'*|*'`'*|*'\'*) echo "Valeur refusée : elle ne doit contenir ni espace, ni guillemet, ni « # », « \$ », « \` » ou « \ » (copiez le jeton seul, sans rien autour)." >&2; exit 1 ;;
esac

dossier="$(dirname "$fichier")"
# Droits d'origine conservés s'ils sont restrictifs (600 ou 400) ; sinon resserrés en 600. Jamais élargis.
mode="$(stat -c '%a' "$fichier" 2>/dev/null || echo 600)"
case "$mode" in 600|400) ;; *) mode=600 ;; esac
tmp="$( umask 077; mktemp "$dossier/.saisir-secret.XXXXXX" )"
trap 'rm -f "$tmp"' EXIT
# La valeur passe à awk par l'environnement (ni argument, ni sed) ; les lignes en double du même nom sont retirées.
SAISIR_NOM="$nom" SAISIR_VALEUR="$premiere" awk '
  BEGIN { n = ENVIRON["SAISIR_NOM"] "="; v = ENVIRON["SAISIR_VALEUR"]; fait = 0 }
  index($0, n) == 1 { if (!fait) { print n v; fait = 1 } ; next }
  { print }
  END { if (!fait) print n v }
' "$fichier" > "$tmp"
premiere=""; seconde=""
chmod "$mode" "$tmp"
mv -f "$tmp" "$fichier"
trap - EXIT
printf 'OK     %s enregistré dans %s (valeur non affichée, droits %s).\n' "$nom" "$fichier" "$mode"
case "$fichier" in
  "$FICHIER_ENV") echo "Relancez ./install.sh pour que le conteneur prenne en compte le nouveau secret." ;;
esac
