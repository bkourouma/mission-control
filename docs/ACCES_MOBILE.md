# Accéder au dashboard depuis ton téléphone

Le dashboard est en ligne sur **https://dashboard.allianceconsultants.net**, protégé par un mot de passe **et** un code à 6 chiffres. Plus de tunnel SSH, plus de script : ça marche depuis n'importe quel téléphone ou ordinateur.

```
 téléphone ──HTTPS──▶ nginx (VPS) ──▶ Mission Control (127.0.0.1:3200) ──▶ base SQLite
                       limite de débit        connexion + code à 6 chiffres        (volume Docker)
```

## Première connexion

1. Ouvre https://dashboard.allianceconsultants.net.
2. Saisis le mot de passe du dashboard. Pour le lire (la valeur seule, sans `DASHBOARD_PASSWORD=`) :
   ```bash
   ssh CGCI "grep DASHBOARD_PASSWORD ~/mission-control/.env | cut -d= -f2"
   ```
3. Le dashboard te propose d'**activer la double authentification** : installe une application d'authentification (Google Authenticator, Microsoft Authenticator, Authy, 1Password…), scanne le QR code (ou saisis la clé à la main), puis tape le code à 6 chiffres affiché.
4. **Range les 8 codes de secours** dans ton gestionnaire de mots de passe : ils ne sont affichés qu'une seule fois. Chacun sert une seule fois si tu perds ton téléphone.

Ensuite, à chaque connexion : mot de passe, puis code. La session dure **30 jours** sur un appareil : tu n'as pas à retaper le code tous les jours.

> Ne fais l'enrôlement que sur un appareil à toi, et tout de suite après la première connexion : tant que le code n'est pas activé, quiconque connaît le mot de passe pourrait l'activer à ta place.

## Installer comme une appli

- **iPhone (Safari)** : Partager → *Sur l'écran d'accueil*.
- **Android (Chrome)** : menu ⋮ → *Installer l'application* (ou *Ajouter à l'écran d'accueil*).

Elle s'ouvre alors en plein écran, avec son icône. Les liens des alertes WhatsApp pointent vers cette adresse.

## Ce qui te protège

| Mesure | Détail |
|---|---|
| HTTPS | Certificat Let's Encrypt renouvelé automatiquement, redirection `http` → `https`, HSTS |
| Mot de passe + code | Mot de passe puis code à 6 chiffres (TOTP) ; un code ne sert qu'une fois (anti-rejeu) |
| Message d'erreur unique | « Identifiants invalides » quelle que soit la cause : aucun indice pour un attaquant |
| Verrouillage | 5 échecs → l'adresse est bloquée 15 min ; 30 échecs répartis → connexions suspendues 5 min |
| Limite de débit | nginx : 10 requêtes/min sur la connexion, 30 requêtes/s sur le reste |
| Session | Cookie signé, `HttpOnly`, `Secure`, `SameSite=Lax` ; changer le mot de passe déconnecte tous les appareils |
| Fermé par défaut | En production, sans `DASHBOARD_PASSWORD`, **tout** est refusé (503) |
| En-têtes | `X-Frame-Options: DENY`, `nosniff`, pas d'indexation par les moteurs de recherche |

Les webhooks `/api/ingest/*` et l'API de l'agent `/api/agent/*` (OpenClaw) gardent leurs jetons Bearer et ne passent pas par la connexion.

## Se déconnecter

- **Ordinateur** : bouton *Se déconnecter* en bas de la barre latérale.
- **Téléphone** : page **Comptes** → *Se déconnecter* (en bas).

## Téléphone perdu

1. **Tu as tes codes de secours** : à la place du code à 6 chiffres, tape un code de secours (`xxxxx-xxxxx`). Il est consommé.
2. **Tu n'as plus rien** : réinitialise la double authentification depuis le VPS, puis reconnecte-toi (le dashboard te proposera d'en enrôler une nouvelle) :
   ```bash
   ssh CGCI "docker exec mission-control npm run auth:reset-2fa"
   ```
3. Pour **déconnecter tous les appareils** (téléphone volé) : change `DASHBOARD_PASSWORD` dans `~/mission-control/.env` sur le VPS, puis `docker compose up -d app` dans ce dossier.

## Mise en place (une seule fois)

Prérequis : l'enregistrement DNS `A` **`dashboard.allianceconsultants.net` → `82.29.174.93`** (chez Hostinger) et un déploiement déjà fait (`git push`).

```bash
ssh CGCI "cd ~/mission-control && bash deploy/setup-dashboard-domain.sh"
```

Le script vérifie le DNS, installe la configuration nginx ([`deploy/nginx-dashboard.conf`](../deploy/nginx-dashboard.conf)), la teste (`nginx -t`) **avant** de recharger, obtient le certificat avec certbot, puis vérifie que `/login` répond 200, `/api/stats` 401 et `http` redirige en 301. Il ne touche à aucun autre site.

## Comptes Gmail en production

Les comptes Gmail se reconnectent avec le client OAuth Google. Trois choses à avoir :

1. `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET` dans le `.env` du VPS : le déploiement les copie depuis les secrets GitHub du même nom (`gh secret set GOOGLE_CLIENT_ID`, `gh secret set GOOGLE_CLIENT_SECRET`).
2. `APP_URL=https://dashboard.allianceconsultants.net` (posé par le déploiement).
3. Dans Google Cloud (*APIs et services → Identifiants → ton client OAuth*) : ajouter l'URI de redirection autorisée `https://dashboard.allianceconsultants.net/api/oauth/google/callback`.

Puis, dans le dashboard, page **Comptes** → *Reconnecter avec Google* sur chaque compte Gmail. Si l'application Google est en mode « Test », les comptes se déconnectent tous les 7 jours : passe-la en production (voir [GMAIL_SETUP.md](GMAIL_SETUP.md)).

## En local (développement)

Sans `DASHBOARD_PASSWORD`, aucune connexion n'est demandée. Avec un mot de passe dans `.env`, la page de connexion s'applique aussi en local ; `AUTH_2FA=off` (développement seulement, ignoré en production) évite d'enrôler le code.
