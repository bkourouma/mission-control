#!/usr/bin/env bash
# Contrôles faits DEPUIS L'INTÉRIEUR du conteneur (appelé par verifier.sh via « docker exec », ou : entrypoint.sh controle).
# Affiche une ligne par contrôle : « OK », « AVERT » (à lire, non bloquant) ou « ECHEC » (bloquant). Code de sortie = nombre d'ECHEC.
# Ne lance rien d'autre que des lectures : aucune écriture hors /tmp, aucun secret affiché.
set -uo pipefail

echecs=0
ok()     { printf 'OK     %s\n' "$*"; }
avert()  { printf 'AVERT  %s\n' "$*"; }
echec()  { printf 'ECHEC  %s\n' "$*"; echecs=$((echecs + 1)); }
# controler_protection <dépôt> <branche> : protection de la branche par défaut (testée par controle-statique.sh avec un faux gh).
# shellcheck source=protection-branche.sh
. "$(dirname "${BASH_SOURCE[0]}")/protection-branche.sh"

# ── 1. Cloisonnement du processus ──────────────────────────────────────────────────────────────────
if [ "$(id -u)" != 0 ]; then ok "utilisateur non root (uid $(id -u))"; else echec "le conteneur tourne en root"; fi

if [ -e /var/run/docker.sock ] || [ -e /run/docker.sock ]; then echec "un socket Docker est présent dans le conteneur"; else ok "aucun socket Docker"; fi

if ( : > /opt/superviseur/.essai ) 2>/dev/null; then rm -f /opt/superviseur/.essai; echec "le système de fichiers racine est inscriptible"; else ok "système de fichiers racine en lecture seule"; fi

cap_eff="$(awk '/^CapEff:/ {print $2}' /proc/self/status 2>/dev/null || echo inconnu)"
if [ "$cap_eff" = "0000000000000000" ]; then ok "aucune capacité Linux (CapEff nul)"; else echec "capacités Linux actives (CapEff=$cap_eff)"; fi

nnp="$(awk '/^NoNewPrivs:/ {print $2}' /proc/self/status 2>/dev/null || echo inconnu)"
if [ "$nnp" = "1" ]; then ok "no-new-privileges actif"; else echec "no-new-privileges inactif (NoNewPrivs=$nnp)"; fi

# Aucun montage de volume de production ni de dossier de l'hôte sensible.
if grep -E -q 'mission-control|umami|openclaw|/var/lib/docker/volumes/(mission|umami)' /proc/self/mountinfo 2>/dev/null; then
  echec "un montage évoque la production (mission-control, umami, openclaw)"
else ok "aucun montage lié à la production"; fi
[ ! -e /app/data ] && ok "pas de /app/data (base du dashboard)" || echec "/app/data existe : la base du dashboard est-elle montée ?"

# Aucune variable de la production n'a le droit d'être ici.
interdites=""
for v in ENCRYPTION_KEY DASHBOARD_PASSWORD DATABASE_URL UMAMI_URL UMAMI_USERNAME UMAMI_PASSWORD GSC_CREDENTIALS DATAFORSEO_PASSWORD APP_SECRET POSTGRES_PASSWORD GITHUB_MERGE_TOKEN MC_SEO_AUTONOMY_ENABLED MC_SEO_AUTONOMY_MERGE_ENABLED MC_CLAUDE_SUBSCRIPTION_READY MC_SERVE_PR_REVIEW; do
  [ -z "${!v:-}" ] || interdites="$interdites $v"
done
if [ -n "$interdites" ]; then echec "variables de production présentes :$interdites (à retirer de .env.superviseur ; GITHUB_MERGE_TOKEN appartient au dashboard, jamais au conteneur)"; else ok "aucune variable de production"; fi

# ── 2. Outils ───────────────────────────────────────────────────────────────────────────────────────
node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$node_major" = 24 ]; then ok "Node $(node -v)"; else avert "Node $(node -v 2>/dev/null || echo absent) (attendu : 24)"; fi
for c in git gh flock claude pnpm; do
  command -v "$c" >/dev/null 2>&1 && ok "$c disponible" || echec "$c introuvable"
done
if command -v pnpm >/dev/null 2>&1; then
  pnpm_version="$(pnpm --version 2>/dev/null)" && ok "pnpm $pnpm_version" || echec "pnpm present mais inutilisable"
fi
if command -v claude >/dev/null 2>&1; then ok "Claude Code $(claude --version 2>/dev/null | head -n 1)"; fi
if [ -x "${CHROMIUM_PATH:-/usr/bin/chromium}" ]; then ok "Chromium présent (tests de fumée)"; else ok "Chromium absent (option INSTALL_CHROMIUM=0)"; fi

# ── 3. Authentification de Claude (sans appel payant) ────────────────────────────────────────────────
# Deux fichiers de session distincts (entrypoint.sh), lus chacun dans un sous-shell qui ne dit que « présent / absent » :
# les deux secrets ne sont jamais chargés dans le même shell, et aucune valeur n'est affichée.
secret_present() { # secret_present FICHIER VARIABLE
  ( [ -r "$1" ] || exit 1
    # shellcheck disable=SC1090
    . "$1" >/dev/null 2>&1 || exit 1
    [ -n "${!2:-}" ] ) 2>/dev/null
}
cle_api=0; jeton_abo=0
secret_present "$HOME/.claude-env-api" ANTHROPIC_API_KEY && cle_api=1
secret_present "$HOME/.claude-env-abonnement" CLAUDE_CODE_OAUTH_TOKEN && jeton_abo=1
[ ! -e "$HOME/.claude-env" ] || echec "ancien fichier de session mixte ~/.claude-env présent (recréer le conteneur : ./install.sh)"
[ "$cle_api" = 0 ] || ok "Claude : clé API fournie"
[ "$jeton_abo" = 0 ] || ok "Claude : jeton d'abonnement fourni"
if [ "$cle_api" = 1 ] || [ "$jeton_abo" = 1 ]; then
  [ "$jeton_abo" = 1 ] || avert "authentification d'abonnement manquante : la bascule du 16/11/2026 n'aura pas de repli (claude setup-token)"
  [ "$cle_api" = 1 ] || avert "clé API manquante : le mode API du dashboard ne fonctionnera pas (ANTHROPIC_API_KEY)"
elif [ -s "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.credentials.json" ]; then ok "Claude : connexion enregistrée dans le volume d'état"
else echec "Claude n'est pas authentifié (ni clé API, ni jeton d'abonnement, ni connexion enregistrée)"; fi

# ── 4. GitHub : jeton à droits minimaux ───────────────────────────────────────────────────────────────
if [ -z "${GH_TOKEN:-}" ]; then
  echec "GH_TOKEN absent : gh n'est pas authentifié"
else
  case "$GH_TOKEN" in
    github_pat_*) ok "GH_TOKEN : jeton à granularité fine" ;;
    ghp_*)        avert "GH_TOKEN : jeton CLASSIQUE (droits larges par dépôt). Préférer un jeton à granularité fine limité aux dépôts des sites" ;;
    *)            avert "GH_TOKEN : type de jeton non reconnu" ;;
  esac
  if login="$(gh api user --jq .login 2>/dev/null)" && [ -n "$login" ]; then
    ok "gh authentifié (compte : $login)"
    # Un jeton à granularité fine voit aussi tous les dépôts PUBLICS du compte (lecture seule), et l'API renvoie les droits
    # du COMPTE (admin, push), pas ceux du jeton : seuls les dépôts privés listés sont forcément ceux cochés dans le jeton.
    depots="$(gh api --paginate 'user/repos?per_page=100' --jq '.[] | [.full_name, (.permissions.admin // false), (.permissions.push // false), .default_branch, .private] | @tsv' 2>/dev/null || true)"
    fin=false; case "$GH_TOKEN" in github_pat_*) fin=true ;; esac
    if [ -z "$depots" ]; then
      avert "le jeton ne voit aucun dépôt (droits ou sélection de dépôts à revoir)"
    else
      nb="$(printf '%s\n' "$depots" | wc -l | tr -d ' ')"
      ok "le jeton voit $nb dépôt(s) (dépôts publics du compte compris)"
      if [ -n "${SUP_DEPOTS_SITES:-}" ]; then
        # Contrôle limité aux dépôts des sites : chacun doit être visible ; un dépôt PRIVÉ visible hors de la liste est en trop.
        filtre=""
        for d in $SUP_DEPOTS_SITES; do
          ligne="$(printf '%s\n' "$depots" | awk -F'\t' -v d="$d" 'tolower($1) == tolower(d)')"
          if [ -n "$ligne" ]; then filtre="${filtre}${ligne}"$'\n'; else echec "$d : dépôt de site introuvable avec ce jeton (le cocher dans « Only select repositories »)"; fi
        done
        liste=" $(printf '%s' "$SUP_DEPOTS_SITES" | tr 'A-Z' 'a-z') "
        while IFS=$'\t' read -r nom _ _ _ prive; do
          [ -n "$nom" ] && [ "$prive" = "true" ] || continue
          case "$liste" in
            *" $(printf '%s' "$nom" | tr 'A-Z' 'a-z') "*) ;;
            *) avert "$nom : dépôt privé accessible au jeton mais absent de SUP_DEPOTS_SITES (le décocher du jeton s'il n'est pas un site)" ;;
          esac
        done <<< "$depots"
        depots="$filtre"
        ok "contrôle limité aux dépôts des sites (SUP_DEPOTS_SITES) : $(printf '%s' "$depots" | grep -c .) dépôt(s)"
      else
        [ "$nb" -le 20 ] || avert "$nb dépôts visibles : renseigner SUP_DEPOTS_SITES (dépôts des sites, séparés par des espaces) pour ne contrôler qu'eux"
      fi
      [ "$fin" = false ] || ok "jeton à granularité fine : ses droits (Contents, Issues et Pull requests seulement) se contrôlent sur GitHub, l'API montre ceux du compte"
      while IFS=$'\t' read -r nom admin push branche _; do
        [ -n "$nom" ] || continue
        [ "$fin" = true ] || [ "$admin" != "true" ] || avert "$nom : le jeton a le droit ADMIN (retirer « Administration »)"
        [ "$push" = "true" ] || avert "$nom : le jeton ne peut pas pousser (Contents : Read and write manquant ?)"
        controler_protection "$nom" "$branche"
      done <<< "$depots"
    fi
  else
    echec "gh n'arrive pas à s'authentifier (jeton refusé, expiré ou GitHub injoignable)"
  fi
fi

# ── 5. Dashboard par son adresse publique ─────────────────────────────────────────────────────────────
if [ -z "${DASHBOARD_URL:-}" ]; then
  echec "DASHBOARD_URL absent"
else
  case "$DASHBOARD_URL" in
    https://*) ok "DASHBOARD_URL en HTTPS" ;;
    *)         avert "DASHBOARD_URL n'est pas en HTTPS" ;;
  esac
  if [ -z "${AGENT_TOKEN:-}" ]; then
    echec "AGENT_TOKEN absent"
  else
    # Le jeton passe par l'entrée standard de curl : il n'apparaît jamais dans la liste des processus.
    code="$(printf 'header = "Authorization: Bearer %s"\n' "$AGENT_TOKEN" | curl -sS -K - -o /dev/null -w '%{http_code}' --max-time 15 "${DASHBOARD_URL%/}/api/agent/summary" 2>/dev/null || true)"
    code="${code: -3}"; [ -n "$code" ] || code=000
    case "$code" in
      200)     ok "dashboard joignable, AGENT_TOKEN accepté (HTTP 200)" ;;
      401|403) echec "dashboard joignable mais AGENT_TOKEN refusé (HTTP $code)" ;;
      000)     echec "dashboard injoignable depuis le conteneur ($DASHBOARD_URL)" ;;
      *)       avert "dashboard : réponse HTTP $code inattendue sur /api/agent/summary" ;;
    esac
  fi
  # Le relais vérifie lui-même gh, git, claude et le jeton de relève (INGEST_TOKEN) sans rien prendre.
  if sortie="$(/opt/superviseur/bin/lancer-tache.sh claude-check 2>&1)"; then
    ok "relais : contrôle --check réussi"
  else
    echec "relais : contrôle --check en échec"; printf '%s\n' "$sortie" | sed 's/^/         /' | head -n 12
  fi
fi

# ── 6. Isolement du réseau par rapport à la production ─────────────────────────────────────────────────
for nom in mission-control umami umami-db openclaw-openclaw-gateway-1; do
  if getent hosts "$nom" >/dev/null 2>&1; then echec "le nom « $nom » (production) est résolu depuis le conteneur : réseau partagé ?"; else ok "« $nom » introuvable (réseau de production non partagé)"; fi
done
passerelle=""
while read -r iface dest gw _; do
  if [ "$dest" = "00000000" ]; then
    passerelle="$(printf '%d.%d.%d.%d' "0x${gw:6:2}" "0x${gw:4:2}" "0x${gw:2:2}" "0x${gw:0:2}")"; break
  fi
done < <(tail -n +2 /proc/net/route 2>/dev/null)
if [ -n "$passerelle" ]; then
  for port in 3200 3300; do
    if timeout 3 bash -c "exec 3<>/dev/tcp/$passerelle/$port" 2>/dev/null; then echec "l'hôte répond sur $passerelle:$port (dashboard ou Umami de production atteignable)"; else ok "hôte $passerelle:$port inaccessible (dashboard, Umami)"; fi
  done
  if timeout 3 bash -c "exec 3<>/dev/tcp/$passerelle/5432" 2>/dev/null; then
    avert "un PostgreSQL de l'hôte répond depuis le conteneur ($passerelle:5432) : règle de pare-feu facultative conseillée (docs/superviseur/installation.md, « Durcissement facultatif »)"
  else ok "hôte $passerelle:5432 inaccessible (PostgreSQL)"; fi
  if timeout 3 bash -c "exec 3<>/dev/tcp/$passerelle/22" 2>/dev/null; then
    avert "le SSH de l'hôte répond depuis le conteneur ($passerelle:22) : règle de pare-feu facultative conseillée (docs/superviseur/installation.md, « Durcissement facultatif »)"
  else ok "SSH de l'hôte inaccessible"; fi
else
  avert "passerelle réseau introuvable : contrôles d'accès à l'hôte sautés"
fi
if curl -sS -o /dev/null --max-time 10 https://github.com 2>/dev/null; then ok "sortie Internet (github.com joignable)"; else echec "pas de sortie Internet (github.com injoignable)"; fi

# ── 7. Espace disque ───────────────────────────────────────────────────────────────────────────────────
for d in /work/worktrees /work/cache /work/logs "${MC_STATE_DIR:-/work/state}"; do
  [ -d "$d" ] || { echec "$d absent (volume non monté)"; continue; }
  libre_ko="$(df -Pk "$d" | awk 'NR==2 {print $4}')"
  utilise="$(df -Pk "$d" | awk 'NR==2 {gsub("%","",$5); print $5}')"
  libre_go=$((libre_ko / 1024 / 1024))
  if [ "$libre_ko" -lt 1048576 ]; then echec "$d : moins de 1 Go libre"
  elif [ "$libre_ko" -lt 5242880 ] || [ "$utilise" -ge 90 ]; then avert "$d : ${libre_go} Go libres (${utilise} % utilisés)"
  else ok "$d : ${libre_go} Go libres (${utilise} % utilisés)"; fi
done

echo
if [ "$echecs" = 0 ]; then echo "Contrôles internes : aucun échec."; else echo "Contrôles internes : $echecs échec(s)."; fi
exit "$echecs"
