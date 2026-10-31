#!/usr/bin/env bash
# Vérifie, DEPUIS L'HÔTE, le cloisonnement du conteneur « superviseur-seo », puis relaie ses contrôles internes.
#   ./verifier.sh [--dry-run] [--aide]
# Lectures seules (docker inspect, docker exec du contrôle interne). Code de sortie : non nul s'il y a au moins un ECHEC.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=lib.sh
. ./lib.sh

aide() {
  cat <<'AIDE'
Usage : ./verifier.sh [--dry-run] [--aide]

Contrôles depuis l'hôte (docker inspect) : conteneur en cours d'exécution et « healthy », utilisateur 1000:1000,
système de fichiers racine en lecture seule, capacités retirées, no-new-privileges, pas de mode privilégié,
aucun montage bind ni docker.sock, aucun volume de la production, réseau dédié seul, ports publiés sur 127.0.0.1
uniquement, limites mémoire/CPU/pids, image sans secret. Puis relais des contrôles internes
(docker exec superviseur-seo /opt/superviseur/bin/controle-interne.sh).

Les contrôles internes comprennent : variables de production absentes (dont GITHUB_MERGE_TOKEN, qui appartient au dashboard),
authentification de Claude (clé API et jeton d'abonnement, chacun signalé s'il manque) et, pour chaque dépôt vu par GH_TOKEN,
la protection de la branche par défaut : protégée, contrôles requis, pull request obligatoire, administrateurs inclus, aucun
contournement, poussées forcées interdites (détail illisible avec ce jeton = un avertissement : à contrôler à la main sur GitHub).

Options :
  --dry-run   affiche le plan des contrôles sans rien lancer
  --aide      affiche ce message

Sortie : « N échec(s), M avertissement(s) » ; code non nul s'il y a au moins un ECHEC.
AIDE
}

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --aide|-h|--help) aide; exit 0 ;;
    *) echo "Option inconnue : $arg (voir --aide)" >&2; exit 2 ;;
  esac
done

# Les lignes du contrôle interne et de l'hôte sont comptées au même endroit.
ok_h()    { printf 'OK     %s\n' "$*"; }
avert_h() { printf 'AVERT  %s\n' "$*"; NB_AVERT=$((NB_AVERT + 1)); }
echec_h() { printf 'ECHEC  %s\n' "$*"; NB_ECHEC=$((NB_ECHEC + 1)); }

# inspecter MODELE : valeur du modèle Go pour le conteneur (vide si l'inspection échoue).
inspecter() { docker inspect --type container --format "$1" "$CONTENEUR" 2>/dev/null || true; }

reglages() {
  local etat
  if superviseur_actif; then etat="activé (MC_SEO_SUPERVISOR_ENABLED différent de 0)"; else etat="désactivé (le conteneur ne lance aucune tâche)"; fi
  if [ -f "$FICHIER_ENV" ]; then info "Superviseur : $etat"; else info "Superviseur : inconnu (fichier de secrets absent : $FICHIER_ENV)"; fi
  local racine=""
  if docker_disponible; then racine="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"; fi
  if [ -n "$racine" ] && [ -r "$racine" ]; then
    info "Espace disque de l'hôte ($racine) :"
    df -h "$racine" 2>/dev/null | sed 's/^/  /' || true
  else
    info "Espace disque de l'hôte : sauté (dossier Docker illisible ou Docker indisponible)"
  fi
}

# ── Dry-run : plan seulement ─────────────────────────────────────────────────────────────────────────
if [ "$DRY_RUN" = "1" ]; then
  info "Mode dry-run : aucun contrôle n'est lancé."
  for c in "existence et exécution" "santé (healthy)" "utilisateur 1000:1000" "ReadonlyRootfs" "CapDrop=ALL, CapAdd vide" \
           "no-new-privileges" "Privileged faux" "aucun montage bind, aucun docker.sock" "volume d'état superviseur-seo-etat sur /work/state" "aucun volume mission-control-data / umami-db-data" \
           "réseau unique superviseur-seo-net" "ports publiés sur 127.0.0.1 uniquement" "limites mémoire / CPU / pids" "image sans variable secrète"; do
    info "[dry-run] docker inspect $CONTENEUR : $c"
  done
  info "[dry-run] docker exec $CONTENEUR $CONTROLE_INTERNE"
  info "[dry-run]   dont : authentification de Claude (clé API, jeton d'abonnement) et protection de la branche par défaut de chaque dépôt (protégée, contrôles requis, administrateurs inclus, aucun contournement, poussées forcées interdites)"
  info "[dry-run] crontab -l : un seul relais actif (pas de ligne « run-job.sh claude » active si le superviseur est actif)"
  reglages
  exit 0
fi

exiger_docker
info "Vérification du conteneur $CONTENEUR (cloisonnement, vu de l'hôte)"

# ── Existence et exécution ────────────────────────────────────────────────────────────────────────────
if ! conteneur_existe; then
  echec_h "conteneur $CONTENEUR introuvable : lance ./install.sh"
  reglages
  echo
  echo "$NB_ECHEC échec(s), $NB_AVERT avertissement(s)"
  exit 1
fi
ok_h "conteneur $CONTENEUR existe"

if [ "$(inspecter '{{.State.Running}}')" = "true" ]; then ok_h "conteneur en cours d'exécution"; else echec_h "conteneur arrêté (état : $(inspecter '{{.State.Status}}'))"; fi

sante="$(inspecter '{{if .State.Health}}{{.State.Health.Status}}{{else}}aucun{{end}}')"
if [ "$sante" = "healthy" ]; then ok_h "santé : healthy"; else echec_h "santé : ${sante:-inconnue} (attendu : healthy)"; fi

# ── Processus ──────────────────────────────────────────────────────────────────────────────────────────
utilisateur="$(inspecter '{{.Config.User}}')"
if [ "$utilisateur" = "1000:1000" ]; then ok_h "utilisateur non root (1000:1000)"; else echec_h "utilisateur « ${utilisateur:-vide} » (attendu : 1000:1000)"; fi

if [ "$(inspecter '{{.HostConfig.ReadonlyRootfs}}')" = "true" ]; then ok_h "système de fichiers racine en lecture seule"; else echec_h "système de fichiers racine inscriptible"; fi

cap_drop="$(inspecter '{{range .HostConfig.CapDrop}}{{.}} {{end}}')"
case " $cap_drop " in *" ALL "*|*" all "*) ok_h "CapDrop contient ALL" ;; *) echec_h "CapDrop ne contient pas ALL (valeur : ${cap_drop:-vide})" ;; esac
cap_add="$(inspecter '{{range .HostConfig.CapAdd}}{{.}} {{end}}')"
if [ -z "${cap_add// /}" ]; then ok_h "CapAdd vide"; else echec_h "capacités ajoutées : $cap_add"; fi

secopt="$(inspecter '{{range .HostConfig.SecurityOpt}}{{.}} {{end}}')"
case "$secopt" in *no-new-privileges*) ok_h "no-new-privileges actif" ;; *) echec_h "no-new-privileges absent de SecurityOpt" ;; esac

if [ "$(inspecter '{{.HostConfig.Privileged}}')" = "false" ]; then ok_h "mode privilégié désactivé"; else echec_h "conteneur privilégié"; fi

# ── Montages ───────────────────────────────────────────────────────────────────────────────────────────
montages="$(inspecter '{{range .Mounts}}{{.Type}}|{{.Name}}|{{.Source}}|{{.Destination}}{{"\n"}}{{end}}')"
binds="$(inspecter '{{range .HostConfig.Binds}}{{.}}{{"\n"}}{{end}}')"
nb_bind=0; nb_volume=0; mauvais_nom=""
while IFS='|' read -r type nom source dest; do
  [ -n "$type" ] || continue
  case "$type" in
    bind) nb_bind=$((nb_bind + 1)) ;;
    volume)
      nb_volume=$((nb_volume + 1))
      case "$nom" in superviseur-seo-*) ;; *) mauvais_nom="$mauvais_nom ${nom:-anonyme}" ;; esac ;;
    tmpfs) ;;
    *) mauvais_nom="$mauvais_nom (type:$type)" ;;
  esac
done <<< "$montages"
# HostConfig.Binds liste aussi les volumes nommés : seuls les chemins de l'hôte (/..., ./..., ~, C:\) comptent comme bind.
binds_hote="$(printf '%s\n' "$binds" | grep -E '^([/.~]|[A-Za-z]:[\\/])' || true)"
if [ "$nb_bind" -eq 0 ] && [ -z "$binds_hote" ]; then ok_h "aucun montage de type bind"; else echec_h "montage(s) bind présent(s) (dossier de l'hôte exposé)"; fi
if [ -z "$mauvais_nom" ]; then ok_h "$nb_volume volume(s), tous nommés superviseur-seo-*"; else echec_h "volume(s) hors préfixe superviseur-seo- :$mauvais_nom"; fi
# Le relais écrit son état (verrous, fiches de PR) dans MC_STATE_DIR=/work/state : sans ce volume, la racine en lecture seule l'en empêche.
if printf '%s\n' "$montages" | grep -q '^volume|superviseur-seo-etat|.*|/work/state$'; then ok_h "volume d'état superviseur-seo-etat monté sur /work/state"; else echec_h "volume superviseur-seo-etat absent de /work/state : le relais ne pourrait ni poser de verrous ni suivre les PR (relance ./install.sh)"; fi
if printf '%s\n%s\n' "$montages" "$binds" | grep -q 'docker\.sock'; then echec_h "docker.sock est monté"; else ok_h "aucun docker.sock"; fi
if printf '%s\n' "$montages" | grep -E -q 'mission-control-data|umami-db-data'; then echec_h "un volume de la production est monté (mission-control-data / umami-db-data)"; else ok_h "aucun volume de la production"; fi

# ── Réseau ─────────────────────────────────────────────────────────────────────────────────────────────
reseaux="$(inspecter '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{"\n"}}{{end}}' | sed '/^$/d')"
if [ "$reseaux" = "$RESEAU" ]; then ok_h "réseau unique : $RESEAU"; else echec_h "réseaux : $(printf '%s' "$reseaux" | tr '\n' ' ')(attendu : $RESEAU seul)"; fi

ports="$(inspecter '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{.HostIp}}|{{.HostPort}}{{"\n"}}{{end}}{{end}}' | sed '/^$/d')"
if [ -z "$ports" ]; then
  avert_h "aucun port publié (la prévisualisation des sites ne sera pas joignable)"
else
  nb_ports="$(printf '%s\n' "$ports" | wc -l | tr -d ' ')"
  hors="$(printf '%s\n' "$ports" | grep -v '^127\.0\.0\.1|' | head -n 3 | tr '\n' ' ' || true)"
  if [ -z "$hors" ]; then ok_h "$nb_ports port(s) publié(s), tous sur 127.0.0.1"; else echec_h "port(s) publié(s) hors 127.0.0.1 (ex. : $hors)"; fi
fi

# ── Ressources ─────────────────────────────────────────────────────────────────────────────────────────
for couple in "Memory:mémoire" "NanoCpus:CPU" "PidsLimit:pids"; do
  champ="${couple%%:*}"; libelle="${couple#*:}"
  val="$(inspecter "{{.HostConfig.$champ}}")"
  if [[ "$val" =~ ^[1-9][0-9]*$ ]]; then ok_h "limite $libelle définie ($val)"; else echec_h "limite $libelle absente ou nulle (valeur : ${val:-vide})"; fi
done

# ── Image : aucun secret ───────────────────────────────────────────────────────────────────────────────
image_id="$(inspecter '{{.Image}}')"
if [ -z "$image_id" ]; then
  avert_h "image introuvable : contrôle des secrets sauté"
else
  secrets="$(docker image inspect --format '{{range .Config.Env}}{{.}}{{"\n"}}{{end}}' "$image_id" 2>/dev/null \
    | grep -i -E '^[A-Za-z0-9_]*(TOKEN|KEY|PASSWORD)[A-Za-z0-9_]*=.' | cut -d= -f1 | tr '\n' ' ' || true)"
  if [ -z "$secrets" ]; then ok_h "image sans variable secrète"; else echec_h "l'image contient des variables secrètes : $secrets"; fi
fi

# ── Contrôles internes ──────────────────────────────────────────────────────────────────────────────────
echo
info "Contrôles internes ($CONTROLE_INTERNE) :"
sortie_interne="$(docker exec "$CONTENEUR" "$CONTROLE_INTERNE" 2>&1 || true)"
if printf '%s\n' "$sortie_interne" | grep -E -q '^(OK|AVERT|ECHEC) '; then
  printf '%s\n' "$sortie_interne"
  n_e="$(printf '%s\n' "$sortie_interne" | grep -c '^ECHEC ' || true)"
  n_a="$(printf '%s\n' "$sortie_interne" | grep -c '^AVERT ' || true)"
  NB_ECHEC=$((NB_ECHEC + n_e)); NB_AVERT=$((NB_AVERT + n_a))
else
  printf '%s\n' "$sortie_interne"
  echec_h "le contrôle interne n'a pas pu s'exécuter (conteneur arrêté ?)"
fi

# ── Un seul relais actif ────────────────────────────────────────────────────────────────────────────────────
echo
info "Relais actifs (jamais deux) :"
if ! crontab_disponible; then
  avert_h "commande crontab introuvable : impossible de vérifier l'ancien relais (crontab -l | grep run-job.sh)"
elif superviseur_actif && [ "$(inspecter '{{.State.Running}}')" = "true" ] && ancien_relais_actif; then
  echec_h "DEUX RELAIS ACTIFS : le superviseur est actif ET la crontab contient encore une ligne « run-job.sh claude », « pr-follow » ou « integrate » active. Mets-la en commentaire (EDITOR=nano crontab -e) ou relance ./install.sh"
elif superviseur_actif; then
  ok_h "un seul relais actif : le superviseur (aucune ligne « run-job.sh claude|pr-follow|integrate » active dans la crontab)"
elif ancien_relais_actif; then
  ok_h "un seul relais actif : l'ancien relais OpenClaw (le superviseur est désactivé)"
else
  avert_h "aucun relais actif : ni le superviseur (désactivé) ni l'ancien relais (ligne absente ou commentée de la crontab)"
fi

echo
reglages
echo
echo "$NB_ECHEC échec(s), $NB_AVERT avertissement(s)"
if [ "$NB_ECHEC" -gt 0 ]; then exit 1; fi
exit 0
