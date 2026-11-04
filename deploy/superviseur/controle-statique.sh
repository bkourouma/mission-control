#!/usr/bin/env bash
# Contrôle STATIQUE du cloisonnement : lit seulement les fichiers (aucun Docker, aucune écriture) et échoue si le
# fichier Compose ou le Dockerfile contient une ouverture vers la production ou un secret.
# Utile avant de fusionner une modification de ce dossier :  bash deploy/superviseur/controle-statique.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

[ "${1:-}" != "--aide" ] || { echo "Usage : controle-statique.sh   (aucune option ; code de sortie = nombre d'échecs)"; exit 0; }

echecs=0
nb_ok=0
ok()    { printf 'OK     %s\n' "$*"; nb_ok=$((nb_ok + 1)); }
echec() { printf 'ECHEC  %s\n' "$*"; echecs=$((echecs + 1)); }

COMPOSE=docker-compose.superviseur.yml
# Lignes utiles du compose : sans commentaires ni lignes vides.
utile="$(sed -e 's/[[:space:]]#.*$//' -e '/^[[:space:]]*#/d' -e '/^[[:space:]]*$/d' "$COMPOSE")"

interdit() { # interdit <motif regex> <message>
  if printf '%s\n' "$utile" | grep -E -q -- "$1"; then echec "$2"; else ok "absent : $2"; fi
}
exige() { # exige <motif regex> <message>
  if printf '%s\n' "$utile" | grep -E -q -- "$1"; then ok "présent : $2"; else echec "manquant : $2"; fi
}

interdit 'docker\.sock'                         "socket Docker"
interdit '^[[:space:]]*privileged:[[:space:]]*true' "mode privilégié"
interdit '^[[:space:]]*network_mode:'           "network_mode (réseau de l'hôte ou d'un autre conteneur)"
interdit '^[[:space:]]*(pid|ipc|userns_mode):[[:space:]]*"?host' "espace de noms de l'hôte"
interdit '^[[:space:]]*(cap_add|devices|extra_hosts):' "capacités, périphériques ou extra_hosts ajoutés"
interdit 'mission-control|umami|openclaw'       "référence à un volume ou conteneur de production"
interdit 'external:[[:space:]]*true'            "réseau ou volume externe (partagé avec la production)"
interdit '"?0\.0\.0\.0:'                        "port publié sur 0.0.0.0"
interdit '^[[:space:]]*-[[:space:]]*"?[0-9]+(-[0-9]+)?:[0-9]+' "port publié sans adresse 127.0.0.1"
interdit '^[[:space:]]*-[[:space:]]*"?(/|\.|~)[^:]*:/' "montage d'un dossier de l'hôte (bind mount)"
interdit '^[[:space:]]*user:[[:space:]]*"?(0|root)\b' "utilisateur root"

exige 'read_only:[[:space:]]*true'              "système de fichiers racine en lecture seule"
exige 'cap_drop:[[:space:]]*\[ALL\]'            "cap_drop ALL"
exige 'no-new-privileges:true'                  "no-new-privileges"
exige '127\.0\.0\.1:4100-4199:4100-4199'       "plage de prévisualisation sur 127.0.0.1"
exige 'pids_limit:'                             "limite de processus"
exige 'mem_limit:'                              "limite de mémoire"
exige 'cpus:'                                   "limite de CPU"
exige 'restart:[[:space:]]*unless-stopped'      "redémarrage automatique"

# Volume d'état du relais (MC_STATE_DIR) : la racine est en lecture seule, /work/state doit être un volume nommé dédié.
exige '^[[:space:]]*-[[:space:]]*etat:/work/state'      "volume d'état monté sur /work/state"
exige 'MC_STATE_DIR:[[:space:]]*/work/state'    "MC_STATE_DIR=/work/state dans l'environnement"
exige '^[[:space:]]+name:[[:space:]]+superviseur-seo-etat' "volume nommé superviseur-seo-etat"
if grep -q 'work/state' Dockerfile && grep -q 'MC_STATE_DIR=/work/state' Dockerfile; then ok "Dockerfile : /work/state créé, MC_STATE_DIR défini"; else echec "Dockerfile : /work/state ou MC_STATE_DIR manquant"; fi
if grep -q '^ARG PNPM_VERSION=' Dockerfile && grep -q 'pnpm@${PNPM_VERSION}' Dockerfile && grep -Fq '$(pnpm --version)' Dockerfile; then ok "Dockerfile : pnpm epingle, installe et verifie"; else echec "Dockerfile : installation pnpm manquante"; fi
if grep -q -F 'locks' bin/entrypoint.sh && grep -q -F -e '-delete' bin/entrypoint.sh; then ok "entrypoint : verrous périmés vidés au démarrage"; else echec "entrypoint : purge de \$MC_STATE_DIR/locks absente"; fi

# Les volumes du compose sont exactement ceux de VOLUMES (lib.sh) : rien à sauvegarder ou purger en oubli.
vol_compose="$(printf '%s\n' "$utile" | sed -n 's/^[[:space:]]*name:[[:space:]]*\(superviseur-seo-[a-z-]*\)[[:space:]]*$/\1/p' | grep -v -x 'superviseur-seo-net' | sort | tr '\n' ' ')"
vol_lib="$(sed -n '/^VOLUMES=(/,/^)/p' lib.sh | grep -o 'superviseur-seo-[a-z-]*' | sort | tr '\n' ' ')"
if [ -n "$vol_compose" ] && [ "$vol_compose" = "$vol_lib" ]; then ok "volumes du compose = VOLUMES de lib.sh"; else echec "volumes du compose ($vol_compose) différents de VOLUMES de lib.sh ($vol_lib)"; fi

# Moindre privilège des jetons : lancer-tache.sh retire AGENT_TOKEN de claude/integrate et les jetons Claude de pr-follow/integrate.
if grep -E '^[[:space:]]*claude\)' bin/lancer-tache.sh | grep -q -- '-u AGENT_TOKEN'; then ok "lancer-tache : claude sans AGENT_TOKEN"; else echec "lancer-tache : claude garde AGENT_TOKEN"; fi
if grep -E '^[[:space:]]*integrate\)' bin/lancer-tache.sh | grep -q -- '-u AGENT_TOKEN'; then ok "lancer-tache : integrate sans AGENT_TOKEN"; else echec "lancer-tache : integrate garde AGENT_TOKEN"; fi
for t in pr-follow integrate; do
  if grep -E "^[[:space:]]*$t\)" bin/lancer-tache.sh | grep -q -- '-u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_API_KEY'; then ok "lancer-tache : $t sans jeton Claude"; else echec "lancer-tache : $t garde un jeton Claude"; fi
done

# ── Authentification de Claude : jamais les deux secrets à la fois (essais avec un FAUX claude, de FAUX secrets) ──────────
# Tout se passe dans un dossier temporaire, supprimé à la fin ; rien de réel n'est appelé. Les « secrets » sont des mots inoffensifs.
TMP_ESSAI="$(mktemp -d)"
trap 'rm -rf "$TMP_ESSAI"' EXIT
mkdir -p "$TMP_ESSAI/bin"
cat > "$TMP_ESSAI/bin/claude" <<'FAUX'
#!/usr/bin/env bash
# Faux claude : écrit ce qu'il a reçu dans l'environnement (valeur ou « - » si absente) dans $FAUX_SORTIE.
v() { if [ -n "${!1+x}" ]; then printf '%s' "${!1}"; else printf '%s' '-'; fi; }
{ printf 'API=%s\n' "$(v ANTHROPIC_API_KEY)"; printf 'ABO=%s\n' "$(v CLAUDE_CODE_OAUTH_TOKEN)"
  printf 'AUTH=%s\n' "$(v ANTHROPIC_AUTH_TOKEN)"; printf 'BASE=%s\n' "$(v ANTHROPIC_BASE_URL)"; printf 'ARGS=%s\n' "$*"; } > "$FAUX_SORTIE"
FAUX
chmod +x "$TMP_ESSAI/bin/claude"

N_ESSAI=0
# essai_wrapper MODE API ABO : MODE = valeur de MC_CLAUDE_AUTH (« - » = absente) ; API / ABO = 1 si le fichier de session contient un secret.
# Résultat : code de sortie dans RC_ESSAI, sorties du wrapper dans SORTIE_WRAPPER, ce qu'a reçu claude dans $TMP_ESSAI/sortie.
# L'environnement hérité contient volontairement des « secrets » : le wrapper doit les ignorer.
essai_wrapper() {
  N_ESSAI=$((N_ESSAI + 1))
  local h="$TMP_ESSAI/home$N_ESSAI" mode="$1"
  mkdir -p "$h"
  if [ "$2" = 1 ]; then printf 'export ANTHROPIC_API_KEY=faux-api\nexport ANTHROPIC_BASE_URL=https://faux-base.invalid\n' > "$h/.claude-env-api"; else : > "$h/.claude-env-api"; fi
  if [ "$3" = 1 ]; then printf 'export CLAUDE_CODE_OAUTH_TOKEN=faux-abo\n' > "$h/.claude-env-abonnement"; else : > "$h/.claude-env-abonnement"; fi
  rm -f "$TMP_ESSAI/sortie"
  local extra=(); [ "$mode" = "-" ] || extra=("MC_CLAUDE_AUTH=$mode")
  RC_ESSAI=0
  SORTIE_WRAPPER="$(env -u MC_CLAUDE_AUTH HOME="$h" PATH="$TMP_ESSAI/bin:$PATH" FAUX_SORTIE="$TMP_ESSAI/sortie" \
    ANTHROPIC_API_KEY=herite-api CLAUDE_CODE_OAUTH_TOKEN=herite-abo ANTHROPIC_AUTH_TOKEN=herite-auth ANTHROPIC_BASE_URL=herite-base \
    "${extra[@]}" bash bin/claude-wrapper.sh -p essai 2>&1)" || RC_ESSAI=$?
}
verifie() { # verifie <message> <commande...> : ok si la commande réussit
  local m="$1"; shift
  if "$@"; then ok "$m"; else echec "$m"; fi
}
sortie_ok() { [ "$RC_ESSAI" -eq 0 ]; }
rien_lance() { [ "$RC_ESSAI" -ne 0 ] && [ ! -e "$TMP_ESSAI/sortie" ]; }
sans_secret_affiche() { ! printf '%s' "$SORTIE_WRAPPER" | grep -q -E 'faux-api|faux-abo|herite-'; }
dit() { printf '%s' "$SORTIE_WRAPPER" | grep -q -- "$1"; }          # la sortie du wrapper contient ce texte

essai_wrapper API 1 1
verifie "wrapper MC_CLAUDE_AUTH=API : lancé avec succès" sortie_ok
verifie "wrapper API : ANTHROPIC_API_KEY présente, CLAUDE_CODE_OAUTH_TOKEN et ANTHROPIC_AUTH_TOKEN absentes" bash -c 'grep -qx "API=faux-api" "$1" && grep -qx "ABO=-" "$1" && grep -qx "AUTH=-" "$1"' _ "$TMP_ESSAI/sortie"
verifie "wrapper API : ANTHROPIC_BASE_URL du fichier API transmise, arguments conservés" bash -c 'grep -qx "BASE=https://faux-base.invalid" "$1" && grep -qx "ARGS=-p essai" "$1"' _ "$TMP_ESSAI/sortie"
essai_wrapper SUBSCRIPTION 1 1
verifie "wrapper SUBSCRIPTION : jeton d'abonnement présent, ANTHROPIC_API_KEY et BASE_URL absents" bash -c 'grep -qx "ABO=faux-abo" "$1" && grep -qx "API=-" "$1" && grep -qx "AUTH=-" "$1" && grep -qx "BASE=-" "$1"' _ "$TMP_ESSAI/sortie"
essai_wrapper - 1 1
verifie "wrapper sans MC_CLAUDE_AUTH et deux secrets : refus, claude non lancé" rien_lance
verifie "wrapper ambigu : message d'erreur explicite" dit "MC_CLAUDE_AUTH absent ou invalide"
verifie "wrapper ambigu : aucune valeur de secret affichée" sans_secret_affiche
essai_wrapper - 1 0
verifie "wrapper sans MC_CLAUDE_AUTH, seule la clé API : elle seule est utilisée" bash -c 'grep -qx "API=faux-api" "$1" && grep -qx "ABO=-" "$1"' _ "$TMP_ESSAI/sortie"
essai_wrapper - 0 1
verifie "wrapper sans MC_CLAUDE_AUTH, seul le jeton d'abonnement : il est seul utilisé" bash -c 'grep -qx "ABO=faux-abo" "$1" && grep -qx "API=-" "$1"' _ "$TMP_ESSAI/sortie"
essai_wrapper - 0 0
verifie "wrapper sans MC_CLAUDE_AUTH et sans secret : refus, claude non lancé" rien_lance
essai_wrapper API 0 1
verifie "wrapper API sans clé API : refus (jamais de repli sur l'abonnement), claude non lancé" rien_lance
verifie "wrapper API sans clé : message clair" dit "ANTHROPIC_API_KEY est vide"
verifie "wrapper API sans clé : aucune valeur de secret affichée" sans_secret_affiche
essai_wrapper SUBSCRIPTION 1 0
verifie "wrapper SUBSCRIPTION sans jeton : claude lancé SANS clé API (connexion enregistrée)" bash -c 'grep -qx "API=-" "$1" && grep -qx "ABO=-" "$1"' _ "$TMP_ESSAI/sortie"
verifie "wrapper SUBSCRIPTION sans jeton : avertissement affiché" dit "AVERTISSEMENT"
essai_wrapper api 1 1
verifie "wrapper MC_CLAUDE_AUTH invalide (minuscules) : refus, claude non lancé" rien_lance
essai_wrapper SUBSCRIPTION 0 0
verifie "wrapper : rien ne fuit de l'environnement hérité" bash -c '! grep -q herite- "$1"' _ "$TMP_ESSAI/sortie"

# entrypoint.sh : deux fichiers de session, jamais un fichier mixte. Le bloc d'écriture est extrait et exécuté tel quel (HOME temporaire).
if grep -E '^[^#]*>' bin/entrypoint.sh | grep -q -E 'ANTHROPIC_API_KEY.*CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN.*ANTHROPIC_API_KEY'; then
  echec "entrypoint : une ligne écrit les deux secrets Claude dans le même fichier"; else ok "entrypoint : aucune ligne n'écrit les deux secrets ensemble"; fi
sed -n '/^env_api=/,/^if \[ -n "\${CLAUDE_CODE_OAUTH_TOKEN/p' bin/entrypoint.sh > "$TMP_ESSAI/bloc-session.sh"
if [ -s "$TMP_ESSAI/bloc-session.sh" ]; then
  h="$TMP_ESSAI/home-ep"; mkdir -p "$h"
  printf 'export ANTHROPIC_API_KEY=ancien\nexport CLAUDE_CODE_OAUTH_TOKEN=ancien\n' > "$h/.claude-env"
  ( HOME="$h" ANTHROPIC_API_KEY=faux-api CLAUDE_CODE_OAUTH_TOKEN=faux-abo ANTHROPIC_BASE_URL=https://faux-base.invalid \
    bash -c 'umask 077; . "$1"' _ "$TMP_ESSAI/bloc-session.sh" ) || true
  if [ ! -e "$h/.claude-env" ]; then ok "entrypoint : l'ancien fichier mixte ~/.claude-env est supprimé"; else echec "entrypoint : ~/.claude-env subsiste"; fi
  if grep -q faux-api "$h/.claude-env-api" && grep -q faux-base "$h/.claude-env-api" && ! grep -q faux-abo "$h/.claude-env-api"; then ok "entrypoint : ~/.claude-env-api contient la clé API (et BASE_URL), pas le jeton d'abonnement"; else echec "entrypoint : contenu de ~/.claude-env-api incorrect"; fi
  if grep -q faux-abo "$h/.claude-env-abonnement" && ! grep -q faux-api "$h/.claude-env-abonnement" && ! grep -q faux-base "$h/.claude-env-abonnement"; then ok "entrypoint : ~/.claude-env-abonnement contient le jeton d'abonnement seul"; else echec "entrypoint : contenu de ~/.claude-env-abonnement incorrect"; fi
  # Variable absente : fichier de session vide.
  rm -f "$h/.claude-env-api" "$h/.claude-env-abonnement"
  ( HOME="$h" bash -c 'unset ANTHROPIC_API_KEY ANTHROPIC_BASE_URL CLAUDE_CODE_OAUTH_TOKEN; umask 077; . "$1"' _ "$TMP_ESSAI/bloc-session.sh" ) || true
  if [ -e "$h/.claude-env-api" ] && [ ! -s "$h/.claude-env-api" ] && [ -e "$h/.claude-env-abonnement" ] && [ ! -s "$h/.claude-env-abonnement" ]; then ok "entrypoint : variable absente = fichier de session vide"; else echec "entrypoint : fichier de session non vide sans secret"; fi
else echec "entrypoint : bloc d'écriture des fichiers de session introuvable"; fi

# GITHUB_MERGE_TOKEN appartient au dashboard : absent (hors commentaires) du compose, du Dockerfile et du modèle de secrets.
for f in "$COMPOSE" Dockerfile .env.superviseur.example; do
  if sed -e 's/[[:space:]]#.*$//' -e '/^[[:space:]]*#/d' "$f" | grep -q 'GITHUB_MERGE_TOKEN'; then echec "$f : GITHUB_MERGE_TOKEN présent (il n'a pas sa place dans le conteneur)"; else ok "$f : pas de GITHUB_MERGE_TOKEN"; fi
done

# Variables du DASHBOARD refusées dans le fichier de secrets du conteneur (install.sh, au démarrage) et par le contrôle interne :
# la liste est lue dans les scripts eux-mêmes, puis appliquée à une ligne de faux fichier de secrets.
vars_dashboard="GITHUB_MERGE_TOKEN MC_SEO_AUTONOMY_ENABLED MC_SEO_AUTONOMY_MERGE_ENABLED MC_CLAUDE_SUBSCRIPTION_READY MC_SERVE_PR_REVIEW"
regex_install="$(grep -m1 '^interdites=' install.sh | sed "s/^[^']*'\(.*\)=\.'.*/\1/")"
for v in $vars_dashboard; do
  if grep -E '^for v in ' bin/controle-interne.sh | grep -q -w "$v"; then ok "controle-interne : $v refusée dans le conteneur"; else echec "controle-interne : $v n'est pas refusée dans le conteneur"; fi
  if [ -n "$regex_install" ] && printf '%s=1\n' "$v" | grep -E -q "${regex_install}=."; then ok "install.sh : $v refusée dans .env.superviseur"; else echec "install.sh : $v n'est pas refusée dans .env.superviseur"; fi
done
# Les variables du dashboard n'ont aucune valeur (hors commentaires) dans le modèle de secrets du conteneur.
if sed -e 's/[[:space:]]#.*$//' -e '/^[[:space:]]*#/d' .env.superviseur.example | grep -q 'MC_SERVE_PR_REVIEW'; then echec ".env.superviseur.example : MC_SERVE_PR_REVIEW présente (variable du dashboard)"; else ok ".env.superviseur.example : pas de MC_SERVE_PR_REVIEW"; fi

# ── Protection de branche : essais avec un FAUX gh (aucun appel réel à GitHub) ───────────────────────────────────────
# Le faux gh répond avec les fichiers JSON du scénario ($FAUX_GH_DIR) : branche.json pour « repos/X/branches/B »,
# protection.json pour « .../protection » (absent = refus, comme avec un jeton sans droit Administration).
cat > "$TMP_ESSAI/bin/gh" <<'FAUX'
#!/usr/bin/env bash
[ "${1:-}" = "api" ] || exit 2
case "${2:-}" in
  */protection) [ -f "$FAUX_GH_DIR/protection.json" ] || { echo '{"message":"Forbidden"}' >&2; exit 1; }; cat "$FAUX_GH_DIR/protection.json" ;;
  *) cat "$FAUX_GH_DIR/branche.json" ;;
esac
FAUX
chmod +x "$TMP_ESSAI/bin/gh"
CTRL='{"contexts":["ci"],"checks":[{"context":"ci","app_id":null}]}'
VIDE='{"contexts":[],"checks":[]}'
# scenario NOM BRANCHE.json [PROTECTION.json] : prépare le dossier du scénario ; essai_protection l'exécute (lignes dans sortie-protection).
scenario() {
  local d="$TMP_ESSAI/gh-$1"; mkdir -p "$d"; printf '%s' "$2" > "$d/branche.json"
  if [ -n "${3:-}" ]; then printf '%s' "$3" > "$d/protection.json"; fi
}
essai_protection() {
  FAUX_GH_DIR="$TMP_ESSAI/gh-$1" PATH="$TMP_ESSAI/bin:$PATH" bash -c '
    ok() { printf "OK %s\n" "$*"; }; avert() { printf "AVERT %s\n" "$*"; }; echec() { printf "ECHEC %s\n" "$*"; }
    . bin/protection-branche.sh; controler_protection site/depot main' > "$TMP_ESSAI/sortie-protection" 2>&1 || true
}
a_ligne() { grep -q -E -- "$1" "$TMP_ESSAI/sortie-protection"; }
nb_lignes() { grep -c -E -- "^$1 " "$TMP_ESSAI/sortie-protection" || true; }

if command -v node >/dev/null 2>&1; then
  COMPLET='{"required_pull_request_reviews":{"required_approving_review_count":0},"enforce_admins":{"enabled":true},"allow_force_pushes":{"enabled":false},"required_status_checks":'"$CTRL"'}'
  scenario complet '{"protected":true,"protection":{"enabled":true,"required_status_checks":'"$CTRL"'}}' "$COMPLET"
  essai_protection complet
  if [ "$(nb_lignes ECHEC)" = 0 ] && [ "$(nb_lignes AVERT)" = 0 ] && [ "$(nb_lignes OK)" -ge 6 ]; then ok "faux gh : protection complète = aucun échec ni avertissement"; else echec "faux gh : protection complète mal jugée"; cat "$TMP_ESSAI/sortie-protection"; fi
  scenario nonprot '{"protected":false}'
  essai_protection nonprot
  if a_ligne '^ECHEC .*non protégée'; then ok "faux gh : branche non protégée = échec"; else echec "faux gh : branche non protégée non détectée"; fi
  scenario sanscontroles '{"protected":true,"protection":{"enabled":true,"required_status_checks":'"$VIDE"'}}'
  essai_protection sanscontroles
  if a_ligne '^ECHEC .*aucun contrôle requis' && [ "$(nb_lignes AVERT)" = 1 ]; then ok "faux gh : aucun contrôle requis = échec"; else echec "faux gh : absence de contrôles requis mal jugée"; fi
  scenario sansprotection '{"protected":true}'
  essai_protection sansprotection
  if a_ligne '^ECHEC .*aucun contrôle requis'; then ok "faux gh : champ de contrôles requis absent = échec"; else echec "faux gh : champ de contrôles absent non détecté"; fi
  scenario sansadmins '{"protected":true,"protection":{"required_status_checks":'"$CTRL"'}}' '{"required_pull_request_reviews":{},"enforce_admins":{"enabled":false},"allow_force_pushes":{"enabled":false}}'
  essai_protection sansadmins
  if a_ligne '^ECHEC .*administrateurs non inclus' && [ "$(nb_lignes ECHEC)" = 1 ]; then ok "faux gh : administrateurs non inclus = échec (seul)"; else echec "faux gh : administrateurs non inclus mal jugés"; fi
  scenario contournement '{"protected":true,"protection":{"required_status_checks":'"$CTRL"'}}' '{"required_pull_request_reviews":{"bypass_pull_request_allowances":{"users":[{"login":"quelquun"}],"teams":[],"apps":[]}},"enforce_admins":{"enabled":true},"allow_force_pushes":{"enabled":false}}'
  essai_protection contournement
  if a_ligne '^ECHEC .*contournement' && [ "$(nb_lignes ECHEC)" = 1 ]; then ok "faux gh : contournement de la PR = échec (seul)"; else echec "faux gh : contournement mal jugé"; fi
  scenario forcees '{"protected":true,"protection":{"required_status_checks":'"$CTRL"'}}' '{"required_pull_request_reviews":{},"enforce_admins":{"enabled":true},"allow_force_pushes":{"enabled":true}}'
  essai_protection forcees
  if a_ligne '^ECHEC .*poussées forcées' && [ "$(nb_lignes ECHEC)" = 1 ]; then ok "faux gh : poussées forcées autorisées = échec (seul)"; else echec "faux gh : poussées forcées mal jugées"; fi
  scenario sanspr '{"protected":true,"protection":{"required_status_checks":'"$CTRL"'}}' '{"enforce_admins":{"enabled":true},"allow_force_pushes":{"enabled":false}}'
  essai_protection sanspr
  if a_ligne '^ECHEC .*pull request non obligatoire'; then ok "faux gh : pull request non obligatoire = échec"; else echec "faux gh : PR non obligatoire non détectée"; fi
  scenario droit403 '{"protected":true,"protection":{"required_status_checks":'"$CTRL"'}}'
  essai_protection droit403
  if [ "$(nb_lignes ECHEC)" = 0 ] && [ "$(nb_lignes AVERT)" = 1 ] && a_ligne '^AVERT .*détail de la protection illisible avec ce jeton'; then ok "faux gh : détail refusé (403) = un seul avertissement, aucun échec"; else echec "faux gh : détail 403 mal jugé"; cat "$TMP_ESSAI/sortie-protection"; fi
else
  ok "node absent : essais du faux gh sautés (ils tournent là où node est installé, comme dans le conteneur)"
fi
verifie "controle-interne.sh appelle controler_protection" grep -q 'controler_protection "\$nom" "\$branche"' bin/controle-interne.sh
if grep -R -q 'Require a pull request before merging' bin verifier.sh install.sh 2>/dev/null; then echec "ancien message « Require a pull request before merging » encore présent"; else ok "ancien message de protection remplacé"; fi

# saisir-secret.sh : essais sur un fichier temporaire (entrée standard simulée, SAISIR_SECRET_TEST=1).
printf 'A=1\nGH_TOKEN=\nZ=2\n' > "$TMP_ESSAI/secrets.env"; chmod 600 "$TMP_ESSAI/secrets.env"
if printf 'faux-gh\nfaux-gh\n' | SAISIR_SECRET_TEST=1 bash saisir-secret.sh --fichier "$TMP_ESSAI/secrets.env" GH_TOKEN > "$TMP_ESSAI/ss.out" 2>&1 \
   && grep -qx 'GH_TOKEN=faux-gh' "$TMP_ESSAI/secrets.env" && grep -qx 'A=1' "$TMP_ESSAI/secrets.env" && grep -qx 'Z=2' "$TMP_ESSAI/secrets.env" \
   && [ "$(grep -c '^GH_TOKEN=' "$TMP_ESSAI/secrets.env")" = 1 ] && ! grep -q faux-gh "$TMP_ESSAI/ss.out"; then
  ok "saisir-secret : remplace la ligne, garde le reste, n'affiche pas la valeur"; else echec "saisir-secret : remplacement incorrect"; fi
refus() { # refus <entrée> <nom> : doit échouer sans toucher au fichier
  local avant; avant="$(cat "$TMP_ESSAI/secrets.env")"
  if printf "$1" | SAISIR_SECRET_TEST=1 bash saisir-secret.sh --fichier "$TMP_ESSAI/secrets.env" "$2" >/dev/null 2>&1; then return 1; fi
  [ "$(cat "$TMP_ESSAI/secrets.env")" = "$avant" ]
}
verifie "saisir-secret : deux saisies différentes refusées" refus 'aaa\nbbb\n' GH_TOKEN
verifie "saisir-secret : valeur vide refusée" refus '\n\n' GH_TOKEN
verifie "saisir-secret : valeur avec espace refusée" refus 'a b\na b\n' GH_TOKEN
verifie "saisir-secret : nom hors liste blanche refusé" refus 'aaa\naaa\n' DATABASE_URL
verifie "saisir-secret : fichier inexistant refusé" bash -c '! printf "aaa\naaa\n" | SAISIR_SECRET_TEST=1 bash saisir-secret.sh --fichier "$1/absent" GH_TOKEN >/dev/null 2>&1' _ "$TMP_ESSAI"

# Syntaxe de tous les scripts du dossier.
for f in *.sh bin/*.sh ../superviseur-actif.sh; do
  if bash -n "$f" 2>/dev/null; then ok "syntaxe bash : $f"; else echec "erreur de syntaxe bash : $f"; fi
done

# Tous les volumes déclarés portent le préfixe superviseur-seo-.
if printf '%s\n' "$utile" | grep -E '^[[:space:]]+name:[[:space:]]+' | grep -v 'superviseur-seo' | grep -q .; then
  echec "un volume ou réseau n'a pas le préfixe superviseur-seo"
else ok "volumes et réseau préfixés superviseur-seo"; fi

# Aucun secret dans l'image ni dans le dépôt.
if grep -E -n '^(ARG|ENV)[[:space:]]+[A-Z_]*(TOKEN|SECRET|PASSWORD|API_KEY)[A-Z_]*=?[^[:space:]\\]+' Dockerfile; then
  echec "Dockerfile : une variable secrète a une valeur"; else ok "Dockerfile : aucune variable secrète"; fi
if grep -E -n '(github_pat_|ghp_|sk-ant-)[A-Za-z0-9_]{10,}' Dockerfile "$COMPOSE" .env.superviseur.example bin/*.sh saisir-secret.sh controle-statique.sh 2>/dev/null; then
  echec "un jeton ressemble à un vrai secret"; else ok "aucun jeton en clair"; fi
if grep -E -n '^[A-Z_]*(TOKEN|KEY)=.+' .env.superviseur.example | grep -v -E '^[0-9]+:(MC_|SUP_)'; then
  echec ".env.superviseur.example : une valeur secrète est renseignée"; else ok ".env.superviseur.example : secrets vides"; fi
if [ -d ../../.git ] || git rev-parse --git-dir >/dev/null 2>&1; then
  if git ls-files --error-unmatch .env.superviseur >/dev/null 2>&1; then echec ".env.superviseur est suivi par git"; else ok ".env.superviseur non suivi par git"; fi
fi

echo
if [ "$echecs" = 0 ]; then echo "Contrôle statique : aucun échec ($nb_ok contrôles OK)."; else echo "Contrôle statique : $echecs échec(s)."; fi
exit "$echecs"
