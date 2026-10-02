#!/usr/bin/env bash
# Met le dashboard en ligne sur https://dashboard.allianceconsultants.net (nginx + certificat Let's Encrypt).
# À lancer UNE FOIS, sur le VPS, depuis le dossier du projet (le code y est envoyé par le déploiement) :
#   ssh CGCI "cd ~/mission-control && bash deploy/setup-dashboard-domain.sh"
# Prérequis : l'enregistrement DNS A  dashboard.allianceconsultants.net → 82.29.174.93  (chez Hostinger) et un déploiement déjà fait.
# Idempotent. Ne touche à aucun autre site : il ajoute un fichier nginx, vérifie la configuration (nginx -t) AVANT de recharger,
# et retire son propre fichier si la vérification échoue.
#   usage : setup-dashboard-domain.sh [domaine] [email pour Let's Encrypt (facultatif si certbot a déjà un compte)]
set -euo pipefail

DOMAIN="${1:-dashboard.allianceconsultants.net}"
EMAIL="${2:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SITE="/etc/nginx/sites-available/$DOMAIN"

echo "→ [1/4] Le DNS pointe-t-il bien ici ?"
HERE_IP="$(curl -fsS -m 10 https://api.ipify.org || true)"
DNS_IP="$(getent ahostsv4 "$DOMAIN" | awk '{print $1; exit}' || true)"
echo "   $DOMAIN → ${DNS_IP:-introuvable}   (ce serveur : ${HERE_IP:-inconnu})"
if [ -z "$DNS_IP" ] || { [ -n "$HERE_IP" ] && [ "$DNS_IP" != "$HERE_IP" ]; }; then
  echo "   ✗ L'enregistrement DNS n'est pas (encore) correct : certbot échouerait. Réessaie dans quelques minutes." >&2
  exit 1
fi

echo "→ [2/4] Configuration nginx"
sudo mkdir -p /etc/nginx/snippets
sudo install -m 644 "$HERE/nginx-mission-control-proxy.conf" /etc/nginx/snippets/mission-control-proxy.conf
sudo install -m 644 "$HERE/nginx-dashboard.conf" "$SITE"
sudo ln -sfn "$SITE" "/etc/nginx/sites-enabled/$DOMAIN"
if ! sudo nginx -t; then
  echo "   ✗ Configuration nginx invalide : j'annule (aucun rechargement)." >&2
  sudo rm -f "/etc/nginx/sites-enabled/$DOMAIN" "$SITE"
  exit 1
fi
sudo systemctl reload nginx

echo "→ [3/4] Certificat HTTPS (Let's Encrypt)"
if [ -n "$EMAIL" ]; then MAIL_ARGS=(-m "$EMAIL"); else MAIL_ARGS=(); fi
sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect "${MAIL_ARGS[@]}"
sudo nginx -t && sudo systemctl reload nginx

echo "→ [4/4] Vérification"
code() { curl -s -o /dev/null -m 15 -w '%{http_code}' "$@"; }
echo "   https://$DOMAIN/login          → $(code "https://$DOMAIN/login")   (attendu 200)"
echo "   https://$DOMAIN/api/stats      → $(code "https://$DOMAIN/api/stats")   (attendu 401 : connexion requise)"
echo "   http://$DOMAIN/login           → $(code "http://$DOMAIN/login")   (attendu 301 : redirigé vers HTTPS)"
echo
echo "✓ En ligne : https://$DOMAIN"
echo "  Première visite : mot de passe (ssh CGCI \"grep DASHBOARD_PASSWORD ~/mission-control/.env | cut -d= -f2\") puis activation du code à 6 chiffres."
