#!/usr/bin/env bash
# Contrôle STATIQUE du cloisonnement : lit seulement les fichiers (aucun Docker, aucune écriture) et échoue si le
# fichier Compose ou le Dockerfile contient une ouverture vers la production ou un secret.
# Utile avant de fusionner une modification de ce dossier :  bash deploy/superviseur/controle-statique.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

[ "${1:-}" != "--aide" ] || { echo "Usage : controle-statique.sh   (aucune option ; code de sortie = nombre d'échecs)"; exit 0; }

echecs=0
ok()    { printf 'OK     %s\n' "$*"; }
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

# Tous les volumes déclarés portent le préfixe superviseur-seo-.
if printf '%s\n' "$utile" | grep -E '^[[:space:]]+name:[[:space:]]+' | grep -v 'superviseur-seo' | grep -q .; then
  echec "un volume ou réseau n'a pas le préfixe superviseur-seo"
else ok "volumes et réseau préfixés superviseur-seo"; fi

# Aucun secret dans l'image ni dans le dépôt.
if grep -E -n '^(ARG|ENV)[[:space:]]+[A-Z_]*(TOKEN|SECRET|PASSWORD|API_KEY)[A-Z_]*=?[^[:space:]\\]+' Dockerfile; then
  echec "Dockerfile : une variable secrète a une valeur"; else ok "Dockerfile : aucune variable secrète"; fi
if grep -E -n '(github_pat_|ghp_|sk-ant-)[A-Za-z0-9_]{10,}' Dockerfile "$COMPOSE" .env.superviseur.example bin/*.sh 2>/dev/null; then
  echec "un jeton ressemble à un vrai secret"; else ok "aucun jeton en clair"; fi
if grep -E -n '^[A-Z_]*(TOKEN|KEY)=.+' .env.superviseur.example | grep -v -E '^[0-9]+:(MC_|SUP_)'; then
  echec ".env.superviseur.example : une valeur secrète est renseignée"; else ok ".env.superviseur.example : secrets vides"; fi
if [ -d ../../.git ] || git rev-parse --git-dir >/dev/null 2>&1; then
  if git ls-files --error-unmatch .env.superviseur >/dev/null 2>&1; then echec ".env.superviseur est suivi par git"; else ok ".env.superviseur non suivi par git"; fi
fi

echo
if [ "$echecs" = 0 ]; then echo "Contrôle statique : aucun échec."; else echo "Contrôle statique : $echecs échec(s)."; fi
exit "$echecs"
