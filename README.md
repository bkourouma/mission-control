# Mission Control

Tableau de bord centralisé pour piloter tes activités : **emails multi-comptes** (Gmail + IMAP), **actions OpenClaw / VPS**, **alertes WhatsApp** et **projets**.

| Phase | Contenu | État |
|---|---|---|
| **1 · Hub emails** | Multi-comptes, boîte globale, filtres, badge d'urgence, résumé 1 ligne, synchro en arrière-plan + temps réel IMAP | ✅ prêt à tester |
| **2 · Accueil** | Bandeau de statut, flux d'emails importants, journal OpenClaw, WhatsApp, projets + webhooks d'entrée | ✅ écran + webhooks (données à brancher) |
| **3 · Projets** | Kanban glisser-déposer, bloqueurs, échéances, tâches créées depuis un email, suivi des dépôts GitHub (commits, PR, CI) | ✅ (relevé automatique à brancher) |
| Module SEO | Projets (sites rangés en dossiers), Search Console et GA4 importés chaque jour en base, visites Umami, positions Google, agent SEO | ✅ (à brancher : [docs/ANALYTICS.md](docs/ANALYTICS.md)) |
| Alertes | Alertes WhatsApp (emails urgents, tâches bloquées / en retard, CI en échec, projets sans activité, veille d'échéance, échecs OpenClaw, VPS hors ligne) + résumé du matin | ✅ |
| **Pilotage par OpenClaw** | Relevé GitHub automatique, API Kanban pour l'agent (skill WhatsApp), envoi des alertes via OpenClaw, déploiement Docker sur le VPS | ✅ (voir « Déploiement sur le VPS ») |

En plus, dans le hub emails : **répondre avec signature** par compte, **affichage HTML sécurisé** et **pièces jointes** téléchargeables à la demande.

Stack : Next.js 16 (App Router) · Tailwind 4 · shadcn/ui · Prisma 7 + SQLite · imapflow · Gmail API.
Documentation : [Accès mobile](docs/ACCES_MOBILE.md) · [Architecture](docs/ARCHITECTURE.md) · [Discussion avec le superviseur SEO](docs/DISCUSSION_SUPERVISEUR.md) · [Feuille de route](docs/ROADMAP.md) · [Brancher Gmail](docs/GMAIL_SETUP.md).

---

## Démarrage rapide

```bash
npm install                 # installe + génère le client Prisma
cp .env.example .env        # puis remplis ENCRYPTION_KEY et INGEST_TOKEN (voir ci-dessous)
npm run db:migrate          # crée la base SQLite (data/mission-control.db)
npm run db:seed             # (optionnel) données de démonstration : 3 faux comptes, emails, tâches, projets
npm run dev:all             # site (http://localhost:3000) + worker de synchronisation
```

Génère les deux secrets du `.env` :

```bash
node -e "console.log('ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('base64'))"
node -e "console.log('INGEST_TOKEN=' + require('crypto').randomBytes(24).toString('hex'))"
```

> ⚠️ **Sauvegarde `ENCRYPTION_KEY`.** Elle chiffre les mots de passe et tokens stockés en base. Perdue, les comptes enregistrés sont illisibles (il faudra les rajouter).

Pour effacer la démo : `npm run db:unseed` (les vrais comptes ne sont pas touchés).

## Ajouter un compte email

Page **Comptes** → *Ajouter un compte*.

- **IMAP / SMTP** (le plus rapide pour tester) : choisis ton fournisseur, saisis l'adresse et le mot de passe, clique *Tester la connexion*, puis *Ajouter*. Pour **Gmail, Yahoo, iCloud** il faut un *mot de passe d'application* (validation en 2 étapes activée), pas ton mot de passe habituel.
- **Gmail (OAuth)** : plus propre (aucun mot de passe stocké, accès révocable) mais demande une configuration Google Cloud unique → [docs/GMAIL_SETUP.md](docs/GMAIL_SETUP.md).

La synchronisation continue est faite par le **worker** (`npm run dev:all`, ou `npm run worker` à côté du site) :
sondage toutes les `SYNC_INTERVAL_SECONDS` (60 s) + écoute temps réel **IMAP IDLE** (un nouveau mail apparaît en ~2 s).

### Répondre, avec une signature par compte
Ouvre un message → **Répondre** (ou **Répondre à tous**, raccourci `r`). La **signature du compte** est préremplie sous ton texte : tu peux la modifier ou la supprimer pour ce message seulement.

- **Régler la signature** : Comptes → icône ⚙ *Réglages* du compte → *Identité d'envoi* (nom affiché dans « De : » + signature multi-lignes, avec aperçu).
- **Comptes IMAP** : il faut un serveur d'envoi (SMTP). Ajoute-le à la création du compte ou dans *Réglages → Serveur d'envoi* (la connexion est testée avant enregistrement). Une copie est rangée dans « Envoyés » — décoche l'option chez Gmail/Outlook/Yahoo, qui le font déjà.
- **Comptes Gmail (OAuth)** : l'envoi passe par l'API Gmail et demande une autorisation supplémentaire. Si tu avais connecté le compte avant cette version, clique *Reconnecter avec Google*.
- Le message est envoyé dans le même fil de conversation (`In-Reply-To`), avec le message d'origine cité si tu le souhaites. Les comptes de démo *simulent* l'envoi.

### Lire les mails
- **Mise en forme d'origine** (tableaux, couleurs, boutons) ou **texte brut** au choix.
- Le HTML est **nettoyé** à la synchronisation puis affiché dans une **iframe isolée sans scripts**. Les **images distantes sont bloquées** par défaut (pixels espions) : bouton *Afficher les images*.
- Les **pièces jointes** sont listées (nom, taille) et téléchargées **au clic** depuis Gmail / le serveur IMAP ; rien n'est stocké ici. Limite : 25 Mo.

### Kanban (Projets)
Menu **Projets** : vue d'ensemble (avancement, retards, bloqueurs) puis un tableau par projet à 4 colonnes **À faire · En cours · Bloqué · Terminé**.
- **Glisser-déposer** par la poignée ⋮⋮ de chaque carte (souris, doigt, ou clavier : `Espace` pour saisir, flèches, `Espace` pour déposer). L'ordre est enregistré.
- **Ajout rapide** en bas de colonne (Entrée pour enchaîner), ou *Nouvelle tâche* pour tous les détails : description, priorité, échéance, **motif du blocage**.
- L'**avancement** du projet est calculé automatiquement (tâches terminées / total). Une échéance passée met la tâche « en retard ».
- **Depuis un email** : bouton *Créer une tâche* dans le volet de lecture → la tâche garde un lien vers le message (et peut marquer l'email « Nécessite action »).

### Suivre le code : dépôts GitHub reliés aux projets
Chaque projet peut suivre un ou plusieurs **dépôts GitHub** : *Modifier* le projet → champ **Dépôts GitHub** (un par ligne, `proprietaire/depot` ou l'adresse GitHub). Un dépôt n'appartient qu'à un seul projet ; pour regrouper deux dépôts, ajoute le second au projet voulu puis supprime l'autre projet.

- **Vue d'ensemble** : sur chaque carte, la CI (verte / en échec / en cours), l'âge du dernier commit et les PR ouvertes ; l'en-tête compte les projets « CI en échec » et « sans commit depuis 7 j ». Les projets en pause ne comptent pas.
- **Page du projet** : par dépôt, la branche, le dernier commit (message, auteur, date), les commits des 7 jours, les PR ouvertes, un lien vers GitHub et vers l'exécution de CI en échec.
- **Import des projets de dev** : `npm run db:seed-repos` crée un projet par dépôt de la liste `scripts/seed-github-projects.ts` (modifie-la à ta guise ; relançable sans doublon, utile sur le VPS dont la base est neuve).
- **L'état est rapporté par OpenClaw**, jamais lu directement par le dashboard (aucun jeton GitHub ici). Tant qu'aucun rapport n'est arrivé, la carte affiche « Pas encore relevé par OpenClaw ».

```bash
# Quels dépôts relever ? (projets non terminés) → {"repos":["bkourouma/immotopia", …]}
curl http://localhost:3000/api/ingest/repos -H "Authorization: Bearer $INGEST_TOKEN"

# Rapport d'état (un ou plusieurs dépôts, 100 max). Champ absent = inchangé ; null = inconnu.
curl -X POST http://localhost:3000/api/ingest/repos \
  -H "Authorization: Bearer $INGEST_TOKEN" -H "Content-Type: application/json" \
  -d '{"repos":[{"fullName":"bkourouma/immotopia","defaultBranch":"main",
        "lastCommit":{"sha":"a1b2c3d","message":"Corrige le login","author":"Baba","date":"2026-10-01T09:30:00Z"},
        "commits7d":12,"openPrs":2,"ci":{"status":"SUCCESS","url":"https://github.com/bkourouma/immotopia/actions/runs/1"}}]}'
# → {"ok":true,"updated":1,"unmatched":[]}   (« unmatched » : dépôts rapportés mais reliés à aucun projet, ignorés)
```
`ci.status` : `SUCCESS` · `FAILURE` · `PENDING` · `NONE` (pas de CI). Le message de commit est réduit à sa première ligne.

### Raccourcis dans la boîte globale
`j` / `k` message suivant / précédent · `r` répondre · `u` lu / non lu · `e` archiver · `Échap` fermer.
Ouvrir un message le marque comme lu (après ~1 s).

## Brancher OpenClaw et WhatsApp

Deux webhooks protégés par `Authorization: Bearer <INGEST_TOKEN>` :

```bash
# Battement de cœur du VPS (toutes les 1-2 min) — sans lui l'accueil affiche « Hors ligne » après 5 min
curl -X POST http://localhost:3000/api/ingest/openclaw \
  -H "Authorization: Bearer $INGEST_TOKEN" -H "Content-Type: application/json" \
  -d '{"type":"heartbeat","status":"ONLINE","cpuPercent":12,"memPercent":41,"diskPercent":63}'

# Tâche : renvoyer le même externalId fait évoluer la tâche (RUNNING → SUCCESS / ERROR)
curl -X POST http://localhost:3000/api/ingest/openclaw \
  -H "Authorization: Bearer $INGEST_TOKEN" -H "Content-Type: application/json" \
  -d '{"type":"task","externalId":"backup-42","name":"Sauvegarde base","kind":"cron","status":"SUCCESS","message":"212 Mo envoyés"}'

# Message / alerte WhatsApp
curl -X POST http://localhost:3000/api/ingest/whatsapp \
  -H "Authorization: Bearer $INGEST_TOKEN" -H "Content-Type: application/json" \
  -d '{"contact":"Assistant","body":"Sauvegarde terminée","isAlert":true}'
```

## Alertes WhatsApp

Le menu **Alertes** te prévient sur WhatsApp de ce qui ne peut pas attendre :

| Alerte | Déclencheur |
|---|---|
| 🔴 Email urgent (ou 🟠 important) | Un email non lu dépasse le seuil de priorité choisi |
| 🚧 Tâche bloquée | Une carte du Kanban passe en « Bloqué » (avec le motif) |
| ⏰ Tâche en retard | Le lendemain de l'échéance d'une tâche non terminée |
| 🔴 CI en échec | La CI d'un dépôt d'un projet actif passe au rouge (une alerte par échec, avec le lien) |
| 💤 Projet sans activité | Un projet actif n'a plus de commit depuis 7 jours (au plus une fois par semaine et par projet) |
| 📅 Veille d'échéance | Rappel la veille de l'échéance d'une tâche non terminée |
| ☀️ Résumé du matin | Chaque jour à l'heure choisie (08:00 par défaut) : projets actifs, bloqués, CI, retards, inactivité |
| ❌ Échec OpenClaw | OpenClaw signale une tâche en erreur |
| 📴 VPS hors ligne | Plus de battement de cœur depuis 5 minutes |

**Mise en place (une fois)**
1. Choisis ta passerelle dans `.env` (le détail de chaque variable est dans `.env.example`) :
   - `WHATSAPP_PROVIDER=evolution` + `WHATSAPP_URL`, `WHATSAPP_TOKEN` (clé API), `WHATSAPP_INSTANCE` ;
   - `WHATSAPP_PROVIDER=twilio` + `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` ;
   - `WHATSAPP_PROVIDER=openclaw` (rien d'autre) : **recommandé si OpenClaw est déjà relié à WhatsApp**. Le dashboard n'envoie pas lui-même : il met les messages en file d'attente (`GET/POST /api/ingest/outbox`) et le script `scripts/relay-outbox.mjs` (cron, chaque minute) les envoie via `openclaw message send --channel whatsapp`. Les messages apparaissent à l'accueil dès qu'ils sont mis en file ;
   - `WHATSAPP_PROVIDER=webhook` + `WHATSAPP_URL` (ton endpoint Baileys ou script, il reçoit `{ "to": "+224…", "message": "…", "source": "mission-control" }`), `WHATSAPP_TOKEN` facultatif (envoyé en `Bearer`).
2. Redémarre le site et le worker.
3. Page **Alertes** : saisis ton numéro (format international, ex. `+224620000000`), clique *Envoyer un test*, puis active les alertes et choisis les règles.

**Comportement pensé pour ne pas te harceler**
- À l'activation, **rien n'est renvoyé sur l'existant** : seules les situations apparues ensuite comptent (et de moins de 12 h).
- **Un seul message par passage** (toutes les 30 s) : plusieurs alertes sont regroupées, avec un lien vers l'appli.
- **Jamais deux fois** la même alerte ; si l'envoi échoue, il est retenté 3 fois (5 min d'écart), et l'échec est visible dans l'historique.
- **Heures calmes** (22:00 → 07:00 par défaut, heure du serveur) : ce qui arrive la nuit t'est envoyé, regroupé, au réveil.
- **6 messages par heure maximum.** Les comptes et projets de démonstration n'alertent jamais.
- Le worker doit tourner (`npm run worker`) : c'est lui qui repère les situations et met les messages en file (mode `openclaw`) ou les envoie (autres modes).
- **Heures calmes** : le résumé du matin réglé dans la plage calme part à 07:00 s'il est encore dans sa fenêtre de 12 h ; un résumé manqué n'est jamais rattrapé le lendemain.
- Clés de dédoublonnage : `repo-ci:<dépôt>:<exécution CI>`, `project-stale:<projet>:<semaine ISO>`, `card-due-soon:<carte>:<jour>`, `digest:<jour>`.

## Statistiques de visites des sites marketing

Module **SEO** (`/seo`, qui a remplacé l'ancienne page « Sites ») : une page **Projets** (les sites, rangés en dossiers) et, pour chaque site, les onglets **Vue d'ensemble**, **Search Console**, **Trafic organique**, **Positions**, **Agent SEO** et **Paramètres**. Search Console (clics, affichages, mots-clés, positions) et GA4 (trafic organique) sont **importés chaque jour en base par le worker** ; les visites viennent d'**Umami**, auto-hébergé sur le VPS (sans cookie, ni bandeau de consentement). Architecture : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (section « Module SEO »).

- Le dashboard le lit avec 3 variables du `.env` : `UMAMI_URL`, `UMAMI_USERNAME`, `UMAMI_PASSWORD`. Le script `deploy/deploy.sh` démarre Umami, remplace son mot de passe par défaut et les renseigne tout seul.
- Chaque site marketing (Next.js) y envoie ses visites avec un `<Script>` à une ligne ; Umami a besoin pour cela d'une **adresse publique en HTTPS**.
- Search Console et GA4 demandent une clé de compte de service Google dans `GSC_CREDENTIALS` (`.env`), ajoutée comme utilisateur de chaque propriété Search Console et comme « Lecteur » de chaque propriété GA4 ; la propriété de chaque site se choisit dans ses Paramètres.
- Les **positions Google** (relevé hebdomadaire, top 100, ordinateur et mobile) viennent de **DataForSEO**. Renseigne `DATAFORSEO_LOGIN` et `DATAFORSEO_PASSWORD` (identifiants API de https://app.dataforseo.com/api-access, distincts de ceux du compte) dans le `.env` du poste et dans celui du VPS, puis redémarre l'app et le worker. Ce sont des secrets : ne les commite jamais. Sans eux, les écrans fonctionnent et expliquent quoi faire, mais aucun relevé n'a lieu. Le dashboard plafonne la dépense à **50 $ par mois**, tous sites confondus (compteur dans Paramètres du site › Relevés de positions, résumé sur la page Projets).
- L'**assistant de rédaction** et les actions IA passent par **OpenRouter** avec un modèle DeepSeek (par défaut `deepseek/deepseek-v4.1-flash-1017`, réglable par `SEO_AI_MODEL`). Renseigne `OPENROUTER_API_KEY` (clé de https://openrouter.ai/keys) dans le `.env` du poste et dans celui du VPS, puis redémarre l'app. C'est un secret : ne le commite jamais. Sans clé, les écrans s'affichent et les actions IA sont désactivées avec un message. Le dashboard plafonne la dépense IA à **30 $ par mois** par défaut, tous sites confondus (réglable dans Paramètres du site › IA).
- Pas à pas (VPS, nginx, brancher un site, Search Console, essai en local, dépannage, sauvegarde) : **[docs/ANALYTICS.md](docs/ANALYTICS.md)**.

## Commandes

| Commande | Rôle |
|---|---|
| `npm run dev` / `npm run dev:all` | Site seul / site + worker (rechargement à chaud) |
| `npm run worker` | Worker seul (synchronisation + IMAP IDLE) |
| `npm run build` · `npm start` · `npm run start:all` | Production (site seul / site + worker) |
| `npm run db:migrate` · `db:deploy` | Migrations (dev / production) |
| `npm run db:seed` · `db:unseed` | Données de démonstration |
| `npm run db:seed-repos` | Crée un projet par dépôt GitHub à suivre (liste dans `scripts/seed-github-projects.ts`) |
| `npm run db:studio` | Explorer la base dans le navigateur |
| `npm test` | 100+ tests (chiffrement, analyse, HTML, Kanban, Gmail simulé, **IMAP et SMTP réels contre des serveurs locaux**) |
| `npm run typecheck` · `npm run lint` | Contrôles de qualité |

## Sécurité

- **Secrets chiffrés au repos** : mots de passe IMAP et refresh tokens Gmail en AES-256-GCM (`src/lib/crypto.ts`). Ils ne sont jamais renvoyés par l'API ni affichés.
- **Connexion + double authentification** : page de connexion (mot de passe `DASHBOARD_PASSWORD` du `.env`) puis code à 6 chiffres (appli d'authentification), session par cookie signé de 30 jours, verrouillage après 5 échecs, codes de secours. En production, sans mot de passe, tout est refusé. Accès depuis le téléphone : **[docs/ACCES_MOBILE.md](docs/ACCES_MOBILE.md)**.
- **Protection CSRF** : toute écriture venue d'un autre site est refusée (`src/proxy.ts`).
- Les webhooks `/api/ingest/*` exigent le jeton Bearer (comparaison en temps constant).
- **HTML des emails** : nettoyé (scripts, formulaires, `<style>`, CSS chargeant des ressources, protocoles `javascript:` retirés), puis affiché dans une `<iframe sandbox>` **sans scripts**, avec une politique CSP qui bloque toute requête (images distantes comprises) tant que tu ne l'autorises pas.
- **Pièces jointes** : servies en téléchargement forcé (`attachment`, `nosniff`, CSP `sandbox`), jamais affichées ni exécutées dans le navigateur.
- Permissions Gmail demandées : `gmail.modify` (lire, marquer lu, archiver) et `gmail.send` (répondre). Aucune suppression définitive.

## Déploiement sur un VPS

```bash
npm ci && npm run db:deploy && npm run build
pm2 start ecosystem.config.cjs        # 2 processus : site + worker
pm2 save
```

Place un reverse proxy HTTPS devant (Caddy ou nginx), mets `APP_URL=https://ton-domaine` dans `.env`, et ajoute `https://ton-domaine/api/oauth/google/callback` comme URI de redirection dans Google Cloud si tu utilises Gmail OAuth.
Sauvegarde régulièrement `data/mission-control.db` **et** ta `ENCRYPTION_KEY` (séparément).

## Accès depuis le téléphone

Le dashboard est en ligne sur **https://dashboard.allianceconsultants.net** (nginx + HTTPS, mot de passe + code à 6 chiffres) et s'installe comme une appli sur l'écran d'accueil. Mise en place, double authentification, téléphone perdu : [docs/ACCES_MOBILE.md](docs/ACCES_MOBILE.md).

## Déploiement automatique (CI/CD)

Chaque `git push` sur `master` lance `.github/workflows/deploy.yml` : lint, types et tests, puis — seulement s'ils passent — `deploy/deploy.sh` vers le VPS, et vérification que le conteneur est sain. Les pull requests ne passent que les contrôles. Onglet **Actions** de GitHub pour suivre ; *Run workflow* pour redéployer sans commit.

Secrets du dépôt (déjà créés) : `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (comptes Gmail, copiés dans le `.env` du VPS), `VPS_SSH_KEY` (clé dédiée `mission_control_ci`, révocable en retirant sa ligne de `~/.ssh/authorized_keys` sur le VPS), `VPS_KNOWN_HOSTS`, `VPS_HOST`, `VPS_USER`. Le `.env` et les données restent sur le VPS : le CI n'y touche pas.

## Déploiement automatique (CI/CD)

Chaque `git push` sur `master` lance `.github/workflows/deploy.yml` : lint, types et tests, puis — seulement s'ils passent — `deploy/deploy.sh` vers le VPS, et vérification que le conteneur est sain. Les pull requests ne passent que les contrôles. Onglet **Actions** de GitHub pour suivre ; *Run workflow* pour redéployer sans commit.

Secrets du dépôt (déjà créés) : `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (comptes Gmail, copiés dans le `.env` du VPS), `VPS_SSH_KEY` (clé dédiée `mission_control_ci`, révocable en retirant sa ligne de `~/.ssh/authorized_keys` sur le VPS), `VPS_KNOWN_HOSTS`, `VPS_HOST`, `VPS_USER`. Le `.env` et les données restent sur le VPS : le CI n'y touche pas.

## Dépannage

| Symptôme | Cause / solution |
|---|---|
| Bandeau orange « Synchronisation à l'arrêt » | Le worker ne tourne pas : `npm run dev:all` ou `npm run worker`. |
| « Identifiants refusés » (Gmail/Yahoo/iCloud) | Utilise un **mot de passe d'application**, pas le mot de passe du compte. |
| Outlook / Microsoft 365 refuse la connexion | Microsoft désactive l'accès par mot de passe sur beaucoup de comptes (OAuth requis) : voir la feuille de route. |
| Module SEO, onglet « Trafic organique » : « Umami n'est pas encore relié » ou « injoignable » | Voir le tableau de dépannage de [docs/ANALYTICS.md](docs/ANALYTICS.md). |
| Compte « Reconnexion requise » | Mot de passe changé ou accès Google révoqué : bouton *Reconnecter* sur la carte du compte. |
| Gmail : le compte se déconnecte après 7 jours | Application Google en mode *Test* : voir [docs/GMAIL_SETUP.md](docs/GMAIL_SETUP.md). |
| `Déchiffrement impossible` | `ENCRYPTION_KEY` différente de celle utilisée lors de l'ajout du compte. |
