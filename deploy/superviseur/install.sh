#!/usr/bin/env bash
# Installe (ou met à jour) le conteneur cloisonné « superviseur-seo » sur l'HÔTE VPS.
#   ./install.sh [--dry-run] [--reconstruire] [--garder-ancien-relais] [--aide]
# Idempotent : on peut le relancer à volonté (mise à jour, changement du fichier de secrets…).
# Ne touche à aucune ressource Docker hors préfixe « superviseur-seo » ; ne lit ni n'affiche aucun secret.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=lib.sh
. ./lib.sh

RECONSTRUIRE=0
GARDER_ANCIEN=0

aide() {
  cat <<'AIDE'
Usage : ./install.sh [--dry-run] [--reconstruire] [--garder-ancien-relais] [--aide]

Installe ou met à jour le superviseur SEO (conteneur « superviseur-seo », réseau « superviseur-seo-net »).

Étapes : prérequis Docker -> fichier de secrets (.env.superviseur, créé depuis l'exemple s'il manque) -> contrôle des réglages et des
secrets -> contrôle du sous-réseau -> contexte de construction propre -> construction -> ancien relais OpenClaw ->
démarrage -> attente de l'état « healthy ».

Le superviseur est ACTIF dès l'installation (MC_SEO_SUPERVISOR_ENABLED=1 par défaut) et il ne doit jamais y avoir deux
relais actifs. Si la crontab de l'utilisateur contient encore l'ancien relais OpenClaw (ligne « run-job.sh claude », et les lignes de l'hôte « run-job.sh pr-follow » / « run-job.sh integrate » si elles
existent : le conteneur a ses propres suivis), le script : sauvegarde la crontab (<sauvegardes>/crontab-AAAAMMJJ-HHMM), met ces lignes
en commentaire (« #superviseur-seo# »), attend la fin d'un éventuel run de l'ancien relais (tous les emplacements
/tmp/mission-control-claude-slot-1..8.lock, l'ancien verrou unique et le suivi des PR de l'hôte ; au plus
SUP_ATTENTE_ANCIEN_RELAIS secondes, défaut 300), PUIS démarre le conteneur.
Ordre de déploiement : déployer d'abord la production avec la nouvelle version de deploy.sh, ENSUITE seulement lancer ce script
(voir l'en-tête de deploy/deploy.sh). Délai dépassé : crontab remise telle quelle, conteneur non démarré, arrêt propre.
Retour arrière : ./desinstaller.sh --retour-ancien-relais

Options :
  --dry-run        affiche chaque action « [dry-run] ... » sans rien modifier
  --reconstruire   reconstruit l'image sans cache et retire la base en cache (--pull --no-cache)
  --garder-ancien-relais
                   n'y touche pas : installe avec MC_SEO_SUPERVISOR_ENABLED=0 (écrit dans le fichier de secrets) ;
                   le conteneur reste inactif tant que tu ne repasses pas la valeur à 1 et ne relances pas ./install.sh
  --aide           affiche ce message

Si MC_SEO_SUPERVISOR_ENABLED=0 dans le fichier de secrets, le conteneur ne lance aucune tâche et l'ancien relais n'est pas touché.

Authentification de Claude : au moins un des deux secrets est exigé (ANTHROPIC_API_KEY pour le mode API, jusqu'au 16/11/2026 ;
CLAUDE_CODE_OAUTH_TOKEN pour l'abonnement, à préparer avec « claude setup-token »). Il est conseillé de renseigner les deux : le
dashboard choisit le mode de chaque run, et Claude n'en reçoit qu'un à la fois. Saisie masquée : ./saisir-secret.sh NOM.
GITHUB_MERGE_TOKEN (fusion automatique) appartient au dashboard : il est refusé dans ce fichier.
AIDE
}

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --reconstruire) RECONSTRUIRE=1 ;;
    --garder-ancien-relais) GARDER_ANCIEN=1 ;;
    --aide|-h|--help) aide; exit 0 ;;
    *) echo "Option inconnue : $arg (voir --aide)" >&2; exit 2 ;;
  esac
done

if [ "$DRY_RUN" = "1" ]; then info "Mode dry-run : aucune modification ne sera faite."; fi

# ── (a) Prérequis ──────────────────────────────────────────────────────────────────────────────────
info "[1/9] Prérequis Docker"
exiger_docker
ok "contrôle des prérequis terminé"

# ── (b) Fichier de réglages ───────────────────────────────────────────────────────────────────────────
info "[2/9] Fichier de secrets : $FICHIER_ENV"
if [ ! -f "$FICHIER_ENV" ]; then
  [ -f "$FICHIER_ENV_EXEMPLE" ] || abandon "modèle introuvable : $FICHIER_ENV_EXEMPLE"
  if [ "$DRY_RUN" = "1" ]; then
    info "[dry-run] mkdir -p $(dirname "$FICHIER_ENV") (700) ; cp .env.superviseur.example $FICHIER_ENV ; chmod 600 $FICHIER_ENV"
    info "Le fichier $FICHIER_ENV n'existe pas encore : une vraie installation le créerait depuis l'exemple (droits 600),"
    info "puis s'arrêterait pour que tu le remplisses (DASHBOARD_URL, AGENT_TOKEN, GH_TOKEN, clé API et jeton d'abonnement Claude)."
    info "Relance ensuite ./install.sh --dry-run pour voir la suite. Rien n'a été modifié."
    exit 0
  fi
  preparer_dossier_env
  ( umask 077; cp "$FICHIER_ENV_EXEMPLE" "$FICHIER_ENV" )
  chmod 600 "$FICHIER_ENV"
  info "Fichier créé : $FICHIER_ENV (droits 600)."
  info "Remplis-le (DASHBOARD_URL, AGENT_TOKEN, GH_TOKEN, et ANTHROPIC_API_KEY ET CLAUDE_CODE_OAUTH_TOKEN : au moins un des deux, les deux conseillés),"
  info "de préférence avec ./saisir-secret.sh NOM (saisie masquée), puis relance ./install.sh. Ne colle jamais son contenu dans un chat."
  exit 1
fi
ok "fichier de secrets présent ($FICHIER_ENV)"

# ── (c) Contrôle des réglages ─────────────────────────────────────────────────────────────────────────
info "[3/9] Contrôle des réglages et des secrets"
droits="$(stat -c '%a' "$FICHIER_ENV" 2>/dev/null || echo inconnu)"
case "$droits" in
  600|400) ok "droits du fichier : $droits" ;;
  inconnu) avert "droits de $FICHIER_ENV illisibles : vérifie à la main (chmod 600)" ;;
  *)
    avert "droits trop ouverts ($droits) sur $FICHIER_ENV : passage en 600"
    executer chmod 600 "$FICHIER_ENV"
    ;;
esac

manquantes=""
for nom in DASHBOARD_URL AGENT_TOKEN GH_TOKEN; do
  variable_remplie "$nom" || manquantes="$manquantes $nom"
done
if [ -n "$manquantes" ]; then
  echec "variables obligatoires vides dans $FICHIER_ENV :$manquantes"
  echo "Remplis-les puis relance ./install.sh." >&2
  if [ "$DRY_RUN" != "1" ]; then exit 1; fi
fi

# Variables de la production : jamais ici (on n'affiche que les NOMS, jamais les valeurs).
interdites="$(grep -E '^(ENCRYPTION_KEY|DASHBOARD_PASSWORD|DATABASE_URL|UMAMI_[A-Za-z0-9_]*|GSC_CREDENTIALS|DATAFORSEO_[A-Za-z0-9_]*|APP_SECRET|POSTGRES_PASSWORD|GITHUB_MERGE_TOKEN|MC_SEO_AUTONOMY_ENABLED|MC_SEO_AUTONOMY_MERGE_ENABLED|MC_CLAUDE_SUBSCRIPTION_READY|MC_SERVE_PR_REVIEW)=.' "$FICHIER_ENV" 2>/dev/null | cut -d= -f1 | tr '\n' ' ' || true)"
if [ -n "$interdites" ]; then
  echec "variables de la PRODUCTION présentes dans $FICHIER_ENV : $interdites"
  echo "Retire-les : le superviseur ne doit jamais les recevoir." >&2
  case " $interdites " in *" GITHUB_MERGE_TOKEN "*) echo "GITHUB_MERGE_TOKEN est le jeton de FUSION automatique : il appartient au dashboard (son propre .env), jamais au conteneur, qui ne doit pas pouvoir fusionner." >&2 ;; esac
  if [ "$DRY_RUN" != "1" ]; then exit 1; fi
fi

# Superviseur appelé à devenir actif (donc ancien relais à couper) : sans jeton d'ingestion ou sans authentification Claude,
# plus aucun relais ne fonctionnerait. Échec bloquant AVANT toute coupure de l'ancien relais.
if [ "$GARDER_ANCIEN" != "1" ] && superviseur_actif; then
  if ! variable_remplie INGEST_TOKEN; then
    echec "INGEST_TOKEN vide dans $FICHIER_ENV : le relais l'exige pour prendre les demandes. L'ancien relais n'est PAS coupé. Remplis-le, ou relance avec --garder-ancien-relais."
    if [ "$DRY_RUN" != "1" ]; then exit 1; fi
  fi
  if ! variable_remplie CLAUDE_CODE_OAUTH_TOKEN && ! variable_remplie ANTHROPIC_API_KEY; then
    echec "aucune authentification Claude dans $FICHIER_ENV (ni CLAUDE_CODE_OAUTH_TOKEN ni ANTHROPIC_API_KEY). L'ancien relais n'est PAS coupé. Renseigne au moins l'une des deux (idéalement les deux), ou relance avec --garder-ancien-relais."
    if [ "$DRY_RUN" != "1" ]; then exit 1; fi
  fi
  # Ordre de déploiement : la version de deploy.sh présente sur le VPS doit connaître le superviseur (fichier superviseur-actif.sh),
  # sinon le prochain déploiement de la production remettrait la ligne de l'ancien relais dans la crontab (deux relais actifs).
  if [ -f "$DIR_SUP/../deploy.sh" ] && ! grep -q 'superviseur-actif\.sh' "$DIR_SUP/../deploy.sh"; then
    echec "deploy/deploy.sh du VPS est une ANCIENNE version (sans superviseur-actif.sh) : elle remettrait la ligne de l'ancien relais. L'ancien relais n'est PAS coupé. Déploie d'abord la production avec la nouvelle version de deploy.sh (bash deploy/deploy.sh depuis ton PC), puis relance ./install.sh."
    if [ "$DRY_RUN" != "1" ]; then exit 1; fi
  fi
else
  if ! variable_remplie CLAUDE_CODE_OAUTH_TOKEN && ! variable_remplie ANTHROPIC_API_KEY; then
    avert "ni CLAUDE_CODE_OAUTH_TOKEN ni ANTHROPIC_API_KEY : connexion interactive à prévoir (docker exec -it superviseur-seo claude, puis /login)"
  fi
  if ! variable_remplie INGEST_TOKEN; then
    avert "INGEST_TOKEN vide : le relais l'exigerait pour prendre les demandes"
  fi
fi
# Un seul des deux secrets Claude : accepté, mais à signaler (le dashboard choisit le mode de chaque run).
if variable_remplie CLAUDE_CODE_OAUTH_TOKEN || variable_remplie ANTHROPIC_API_KEY; then
  variable_remplie ANTHROPIC_API_KEY || avert "ANTHROPIC_API_KEY vide : sans clé API, le mode API du dashboard ne fonctionnera pas (./saisir-secret.sh ANTHROPIC_API_KEY)"
  variable_remplie CLAUDE_CODE_OAUTH_TOKEN || avert "CLAUDE_CODE_OAUTH_TOKEN vide : sans jeton d'abonnement, la bascule du 16/11/2026 n'aura pas de repli (claude setup-token sur votre PC, puis ./saisir-secret.sh CLAUDE_CODE_OAUTH_TOKEN)"
fi
if [ -z "$manquantes$interdites" ]; then ok "réglages obligatoires présents, aucune variable de production"; fi

if [ "$GARDER_ANCIEN" = "1" ]; then
  info "--garder-ancien-relais : MC_SEO_SUPERVISOR_ENABLED=0 sera écrit dans $FICHIER_ENV (conteneur inactif, ancien relais intact)."
  if [ "$DRY_RUN" = "1" ]; then info "[dry-run] ecrire MC_SEO_SUPERVISOR_ENABLED=0 dans $FICHIER_ENV"; else ecrire_variable MC_SEO_SUPERVISOR_ENABLED 0; fi
fi

# ── (d) Sous-réseau ───────────────────────────────────────────────────────────────────────────────────
info "[4/9] Sous-réseau du réseau dédié"
SUBNET="$(lire_variable SUP_SUBNET)"; SUBNET="${SUBNET:-172.29.77.0/24}"

ip_vers_entier() { local IFS=.; set -- $1; echo $(( ($1 << 24) + ($2 << 16) + ($3 << 8) + $4 )); }
# chevauche A B : vrai si les deux blocs CIDR IPv4 se recouvrent.
chevauche() {
  local a="$1" b="$2" la lb m ba bb
  [[ "$a" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ && "$b" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]] || return 1
  la="${a#*/}"; lb="${b#*/}"
  if [ "$lb" -lt "$la" ]; then la="$lb"; fi
  m=$(( la == 0 ? 0 : (0xFFFFFFFF << (32 - la)) & 0xFFFFFFFF ))
  ba="$(ip_vers_entier "${a%/*}")"; bb="$(ip_vers_entier "${b%/*}")"
  [ $(( ba & m )) -eq $(( bb & m )) ]
}

if [[ ! "$SUBNET" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]]; then
  echec "SUP_SUBNET invalide : « $SUBNET » (attendu : a.b.c.d/n)"
  if [ "$DRY_RUN" != "1" ]; then exit 1; fi
elif docker_disponible; then
  conflit=0
  while IFS= read -r reseau; do
    if [ -z "$reseau" ] || [ "$reseau" = "$RESEAU" ]; then continue; fi
    sous_reseaux="$(docker network inspect --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}' "$reseau" 2>/dev/null || true)"
    for s in $sous_reseaux; do
      case "$s" in *:*) continue ;; esac
      if chevauche "$SUBNET" "$s"; then
        echec "le sous-réseau $SUBNET chevauche $s, déjà utilisé par le réseau Docker « $reseau » : change SUP_SUBNET dans $FICHIER_ENV"
        conflit=1
      fi
    done
  done < <(docker network ls --format '{{.Name}}' 2>/dev/null || true)
  if [ "$conflit" = "1" ]; then
    if [ "$DRY_RUN" != "1" ]; then exit 1; fi
  else
    ok "sous-réseau $SUBNET libre"
  fi
else
  avert "Docker indisponible : sous-réseau $SUBNET non vérifié"
fi

# ── (e) Contexte de construction propre ─────────────────────────────────────────────────────────────────
info "[5/9] Contexte de construction propre (sans aucun secret)"
RACINE="$(cd "$DIR_SUP/../.." && pwd)"
sources=()   # paires « chemin source|chemin relatif dans relais/ »
nb_integration=0
shopt -s nullglob
if [ -f "$RACINE/scripts/relay-claude.mjs" ]; then
  sources+=("$RACINE/scripts/relay-claude.mjs|relay-claude.mjs")
  for f in "$RACINE"/scripts/relay/*.mjs; do
    base="$(basename "$f")"
    case "$base" in *.test.mjs|.env*) continue ;; esac
    sources+=("$f|relay/$base")
  done
  # Outil d'intégration (scripts/integration/*.mjs, hors tests) : l'image le place dans /opt/superviseur/scripts/integration/.
  for f in "$RACINE"/scripts/integration/*.mjs; do
    base="$(basename "$f")"
    case "$base" in *.test.mjs|.env*) continue ;; esac
    sources+=("$f|integration/$base")
    nb_integration=$((nb_integration + 1))
  done
  if [ "$nb_integration" -eq 0 ]; then avert "scripts/integration/*.mjs introuvable : la tâche « integrate » sera inopérante dans l'image"; fi
else
  # Repli : un dossier relais/ déjà rempli à la main.
  for f in "$DIR_SUP"/relais/*; do
    base="$(basename "$f")"
    case "$base" in .gitkeep|.env*|*.test.mjs) continue ;; esac
    sources+=("$f|$base")
  done
  if [ "${#sources[@]}" -eq 0 ]; then
    abandon "scripts/relay-claude.mjs introuvable à la racine du dépôt ($RACINE) et deploy/superviseur/relais/ est vide : rien à embarquer."
  fi
  avert "scripts/relay-claude.mjs introuvable : utilisation du contenu de deploy/superviseur/relais/"
fi
shopt -u nullglob
ok "${#sources[@]} fichier(s) du relais à embarquer (dont $nb_integration de l'outil d'intégration)"

CONTEXTE=""
if [ "$DRY_RUN" = "1" ]; then
  info "[dry-run] mktemp -d (contexte de construction, supprimé à la fin)"
  info "[dry-run] copie de Dockerfile, bin/ et relais/ (${#sources[@]} fichier(s)) dans le contexte"
  CONTEXTE="<dossier-temporaire>"
else
  CONTEXTE="$(mktemp -d)"
  trap 'rm -rf "$CONTEXTE"' EXIT
  chmod 700 "$CONTEXTE"
  cp "$DIR_SUP/Dockerfile" "$CONTEXTE/Dockerfile"
  mkdir -p "$CONTEXTE/bin" "$CONTEXTE/relais"
  cp -R "$DIR_SUP/bin/." "$CONTEXTE/bin/"
  for paire in "${sources[@]}"; do
    src="${paire%%|*}"; rel="${paire#*|}"
    mkdir -p "$CONTEXTE/relais/$(dirname "$rel")"
    cp "$src" "$CONTEXTE/relais/$rel"
  done
  # Contrôle final : aucun fichier de secrets dans le contexte.
  if [ -n "$(find "$CONTEXTE" -name '.env*' -print -quit)" ]; then
    abandon "un fichier .env* s'est glissé dans le contexte de construction : arrêt."
  fi
  ok "contexte prêt"
fi
export SUP_BUILD_CONTEXT="$CONTEXTE"

# ── (f) Construction ────────────────────────────────────────────────────────────────────────────────────
info "[6/9] Construction de l'image"
if [ "$RECONSTRUIRE" = "1" ]; then
  executer compose build --pull --no-cache
else
  executer compose build
fi

# retour_arriere_relais : si l'ancien relais a été coupé puis que le démarrage échoue, on le remet (jamais « plus aucun relais »).
ANCIEN_COUPE=0
retour_arriere_relais() {
  if [ "$ANCIEN_COUPE" != "1" ]; then return 0; fi
  echo "Démarrage échoué : remise en service de l'ancien relais OpenClaw…" >&2
  if restaurer_ancien_relais; then
    ANCIEN_COUPE=0
    echo "Ancien relais remis dans la crontab. Corrige la cause puis relance ./install.sh." >&2
  else
    echo "Restauration automatique impossible (crontab illisible ou rien à restaurer ; elle n'a pas été modifiée) : lance à la main ./desinstaller.sh --retour-ancien-relais" >&2
  fi
}

# ── (g0) Ancien relais OpenClaw : jamais deux relais actifs ───────────────────────────────────────────────────────
info "[7/9] Ancien relais OpenClaw (jamais deux relais actifs)"
if [ "$GARDER_ANCIEN" = "1" ] && [ "$DRY_RUN" = "1" ]; then
  info "[dry-run] --garder-ancien-relais : la crontab ne serait pas touchée, le conteneur démarrerait inactif."
elif ! superviseur_actif; then
  info "MC_SEO_SUPERVISOR_ENABLED=0 : le conteneur démarrera inactif, la crontab n'est pas touchée (l'ancien relais, s'il est actif, continue)."
elif ! crontab_disponible; then
  avert "commande crontab introuvable : impossible de vérifier l'ancien relais. Contrôle à la main : crontab -l | grep run-job.sh"
elif ! ancien_relais_actif; then
  ok "aucune ligne active « run-job.sh claude|pr-follow|integrate » dans la crontab : pas d'ancien relais à couper"
else
  info "Ancien relais OpenClaw ACTIF dans la crontab (ligne « run-job.sh claude », ou suivi des PR / intégration de l'hôte)."
  if [ "$DRY_RUN" = "1" ]; then
    info "[dry-run] crontab -l > $(dossier_sauvegardes)/crontab-AAAAMMJJ-HHMM (600)"
    info "[dry-run] mise en commentaire des lignes « run-job.sh claude|pr-follow|integrate » (préfixe « ${MARQUE_CRON% } »), autres lignes intactes"
    info "[dry-run] attente de la fin d'un éventuel run de l'ancien relais (verrous /tmp/mission-control-claude-slot-1..8.lock, $VERROU_ANCIEN_RELAIS, /tmp/mission-control-pr-follow.lock ; ${SUP_ATTENTE_ANCIEN_RELAIS:-300} s au plus)"
    info "[dry-run] puis démarrage du conteneur actif ; délai dépassé = crontab remise telle quelle et arrêt"
  else
    # Lecture sûre de la crontab : si elle échoue, on s'arrête ICI, avant de couper l'ancien relais (rien n'est écrit).
    sauvegarde_cron="$(sauvegarder_crontab)" || abandon "crontab illisible (voir l'avertissement ci-dessus) : ancien relais NON coupé, crontab NON modifiée, rien n'a été démarré. Contrôle : crontab -l"
    ok "crontab sauvegardée : $sauvegarde_cron"
    if ! desactiver_ancien_relais; then
      abandon "crontab illisible au moment de couper l'ancien relais : crontab NON modifiée, rien n'a été démarré. Contrôle : crontab -l"
    fi
    if ancien_relais_actif; then
      crontab "$sauvegarde_cron" || true
      abandon "la ligne de l'ancien relais est restée active après la mise en commentaire : crontab remise telle quelle, rien n'a été démarré. Édite-la à la main : EDITOR=nano crontab -e"
    fi
    ANCIEN_COUPE=1
    ok "ancien relais mis en commentaire dans la crontab (le retour arrière : ./desinstaller.sh --retour-ancien-relais)"
    info "Attente de la fin d'un éventuel run de l'ancien relais (${SUP_ATTENTE_ANCIEN_RELAIS:-300} s au plus)…"
    if attendre_fin_ancien_relais; then
      ok "aucun run de l'ancien relais en cours"
    else
      crontab "$sauvegarde_cron" || true
      ANCIEN_COUPE=0
      abandon "un run de l'ancien relais tourne encore après ${SUP_ATTENTE_ANCIEN_RELAIS:-300} s : crontab remise telle quelle, le superviseur n'est PAS démarré. Relance ./install.sh quand il sera terminé."
    fi
  fi
fi

# ── (g) Démarrage ───────────────────────────────────────────────────────────────────────────────────────
info "[8/9] Démarrage du conteneur"
# --no-build : l'image vient d'être construite avec le bon contexte ; compose ne recrée que ce qui a changé.
if ! executer compose up -d --no-build; then
  echec "compose up a échoué."
  retour_arriere_relais
  exit 1
fi

# ── (h) Attente de l'état « healthy » ───────────────────────────────────────────────────────────────────────
info "[9/9] Attente de l'état « healthy » (120 s au plus)"
if [ "$DRY_RUN" = "1" ]; then
  info "[dry-run] attente de docker inspect --format '{{.State.Health.Status}}' $CONTENEUR = healthy"
else
  debut=$SECONDS
  etat="inconnu"
  while [ $((SECONDS - debut)) -lt 120 ]; do
    etat="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}aucun{{end}}' "$CONTENEUR" 2>/dev/null || echo absent)"
    if [ "$etat" = "healthy" ]; then break; fi
    if [ "$(docker inspect --format '{{.State.Running}}' "$CONTENEUR" 2>/dev/null || echo false)" != "true" ]; then
      echec "le conteneur ne tourne pas. Journaux : docker logs --tail 50 $CONTENEUR"
      retour_arriere_relais
      exit 1
    fi
    sleep 3
  done
  if [ "$etat" = "healthy" ]; then
    ok "conteneur $CONTENEUR en bonne santé"
  else
    echec "pas « healthy » après 120 s (état : $etat). Journaux : docker logs --tail 50 $CONTENEUR"
    retour_arriere_relais
    exit 1
  fi
fi

# ── (i) Suite ───────────────────────────────────────────────────────────────────────────────────────────────
if superviseur_actif; then
  etat_final="ACTIF : il prend les demandes du dashboard (relais chaque minute, jusqu'à MC_CLAUDE_MAX_PARALLEL en parallèle ; suivi des PR et intégration toutes les 10 min)"
else
  etat_final="INACTIF (MC_SEO_SUPERVISOR_ENABLED=0) : il ne lance aucune tâche"
fi
cat <<SUITE

Installation terminée. Le superviseur est $etat_final.
Prochaines étapes :
  1. Lance ./verifier.sh (cloisonnement, contrôles internes, un seul relais actif).
  2. Fais un run de test sur un dépôt de TEST (issue confiée à Claude depuis le dashboard).
  3. Retour arrière si besoin : ./desinstaller.sh --retour-ancien-relais

Autopilote : la mise en service se fait côté DASHBOARD, EN DERNIER, une fois ce superviseur vérifié
(./verifier.sh sans échec, protections de branche posées sur chaque dépôt, GITHUB_MERGE_TOKEN posé dans le .env du dashboard),
en y posant MC_SEO_AUTONOMY_ENABLED=1. Ne mettez aucune de ces variables dans le fichier de ce conteneur.
Procédure complète : docs/superviseur/installation.md
SUITE
