# Mission Control

Tableau de bord centralisé pour piloter tes activités : **emails multi-comptes** (Gmail + IMAP), **actions OpenClaw / VPS**, **alertes WhatsApp** et **projets**.

| Phase | Contenu | État |
|---|---|---|
| **1 · Hub emails** | Multi-comptes, boîte globale, filtres, badge d'urgence, résumé 1 ligne, synchro en arrière-plan + temps réel IMAP | ✅ prêt à tester |
| **2 · Accueil** | Bandeau de statut, flux d'emails importants, journal OpenClaw, WhatsApp, projets + webhooks d'entrée | ✅ écran + webhooks (données à brancher) |
| 3 · Projets | Kanban, jalons, bloqueurs | ⬜ voir [docs/ROADMAP.md](docs/ROADMAP.md) |

Stack : Next.js 16 (App Router) · Tailwind 4 · shadcn/ui · Prisma 7 + SQLite · imapflow · Gmail API.
Documentation : [Architecture](docs/ARCHITECTURE.md) · [Feuille de route](docs/ROADMAP.md) · [Brancher Gmail](docs/GMAIL_SETUP.md).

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

### Raccourcis dans la boîte globale
`j` / `k` message suivant / précédent · `u` lu / non lu · `e` archiver · `Échap` fermer.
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

## Commandes

| Commande | Rôle |
|---|---|
| `npm run dev` / `npm run dev:all` | Site seul / site + worker (rechargement à chaud) |
| `npm run worker` | Worker seul (synchronisation + IMAP IDLE) |
| `npm run build` · `npm start` · `npm run start:all` | Production (site seul / site + worker) |
| `npm run db:migrate` · `db:deploy` | Migrations (dev / production) |
| `npm run db:seed` · `db:unseed` | Données de démonstration |
| `npm run db:studio` | Explorer la base dans le navigateur |
| `npm test` | 60 tests (chiffrement, analyse, Gmail simulé, **IMAP réel contre un serveur local**) |
| `npm run typecheck` · `npm run lint` | Contrôles de qualité |

## Sécurité

- **Secrets chiffrés au repos** : mots de passe IMAP et refresh tokens Gmail en AES-256-GCM (`src/lib/crypto.ts`). Ils ne sont jamais renvoyés par l'API ni affichés.
- **Mot de passe du dashboard** : définis `DASHBOARD_PASSWORD` dans `.env` (Basic Auth). **Obligatoire dès que l'app est accessible depuis Internet**, et toujours derrière **HTTPS** (sinon le mot de passe circule en clair).
- **Protection CSRF** : toute écriture venue d'un autre site est refusée (`src/proxy.ts`).
- Les webhooks `/api/ingest/*` exigent le jeton Bearer (comparaison en temps constant).
- Le texte des emails est affiché en **texte brut** (aucun HTML injecté) : pas de risque XSS via un mail piégé.
- Permission Gmail demandée : `gmail.modify` (lire, marquer lu, archiver). Aucun envoi, aucune suppression définitive.

## Déploiement sur un VPS

```bash
npm ci && npm run db:deploy && npm run build
pm2 start ecosystem.config.cjs        # 2 processus : site + worker
pm2 save
```

Place un reverse proxy HTTPS devant (Caddy ou nginx), mets `APP_URL=https://ton-domaine` dans `.env`, et ajoute `https://ton-domaine/api/oauth/google/callback` comme URI de redirection dans Google Cloud si tu utilises Gmail OAuth.
Sauvegarde régulièrement `data/mission-control.db` **et** ta `ENCRYPTION_KEY` (séparément).

## Dépannage

| Symptôme | Cause / solution |
|---|---|
| Bandeau orange « Synchronisation à l'arrêt » | Le worker ne tourne pas : `npm run dev:all` ou `npm run worker`. |
| « Identifiants refusés » (Gmail/Yahoo/iCloud) | Utilise un **mot de passe d'application**, pas le mot de passe du compte. |
| Outlook / Microsoft 365 refuse la connexion | Microsoft désactive l'accès par mot de passe sur beaucoup de comptes (OAuth requis) : voir la feuille de route. |
| Compte « Reconnexion requise » | Mot de passe changé ou accès Google révoqué : bouton *Reconnecter* sur la carte du compte. |
| Gmail : le compte se déconnecte après 7 jours | Application Google en mode *Test* : voir [docs/GMAIL_SETUP.md](docs/GMAIL_SETUP.md). |
| `Déchiffrement impossible` | `ENCRYPTION_KEY` différente de celle utilisée lors de l'ajout du compte. |
