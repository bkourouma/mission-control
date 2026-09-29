# Mission Control

Tableau de bord centralisé pour piloter tes activités : **emails multi-comptes** (Gmail + IMAP), **actions OpenClaw / VPS**, **alertes WhatsApp** et **projets**.

| Phase | Contenu | État |
|---|---|---|
| **1 · Hub emails** | Multi-comptes, boîte globale, filtres, badge d'urgence, résumé 1 ligne, synchro en arrière-plan + temps réel IMAP | ✅ prêt à tester |
| **2 · Accueil** | Bandeau de statut, flux d'emails importants, journal OpenClaw, WhatsApp, projets + webhooks d'entrée | ✅ écran + webhooks (données à brancher) |
| **3 · Projets** | Kanban glisser-déposer, bloqueurs, échéances, tâches créées depuis un email | ✅ |
| Alertes | Alertes WhatsApp (emails urgents, tâches bloquées / en retard, échecs OpenClaw, VPS hors ligne) | ✅ |

En plus, dans le hub emails : **répondre avec signature** par compte, **affichage HTML sécurisé** et **pièces jointes** téléchargeables à la demande.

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
| ❌ Échec OpenClaw | OpenClaw signale une tâche en erreur |
| 📴 VPS hors ligne | Plus de battement de cœur depuis 5 minutes |

**Mise en place (une fois)**
1. Choisis ta passerelle dans `.env` (le détail de chaque variable est dans `.env.example`) :
   - `WHATSAPP_PROVIDER=evolution` + `WHATSAPP_URL`, `WHATSAPP_TOKEN` (clé API), `WHATSAPP_INSTANCE` ;
   - `WHATSAPP_PROVIDER=twilio` + `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` ;
   - `WHATSAPP_PROVIDER=webhook` + `WHATSAPP_URL` (ton endpoint Baileys ou script, il reçoit `{ "to": "+224…", "message": "…", "source": "mission-control" }`), `WHATSAPP_TOKEN` facultatif (envoyé en `Bearer`).
2. Redémarre le site et le worker.
3. Page **Alertes** : saisis ton numéro (format international, ex. `+224620000000`), clique *Envoyer un test*, puis active les alertes et choisis les règles.

**Comportement pensé pour ne pas te harceler**
- À l'activation, **rien n'est renvoyé sur l'existant** : seules les situations apparues ensuite comptent (et de moins de 12 h).
- **Un seul message par passage** (toutes les 30 s) : plusieurs alertes sont regroupées, avec un lien vers l'appli.
- **Jamais deux fois** la même alerte ; si l'envoi échoue, il est retenté 3 fois (5 min d'écart), et l'échec est visible dans l'historique.
- **Heures calmes** (22:00 → 07:00 par défaut, heure du serveur) : ce qui arrive la nuit t'est envoyé, regroupé, au réveil.
- **6 messages par heure maximum.** Les comptes et projets de démonstration n'alertent jamais.
- Le worker doit tourner (`npm run worker`) : c'est lui qui envoie.

## Commandes

| Commande | Rôle |
|---|---|
| `npm run dev` / `npm run dev:all` | Site seul / site + worker (rechargement à chaud) |
| `npm run worker` | Worker seul (synchronisation + IMAP IDLE) |
| `npm run build` · `npm start` · `npm run start:all` | Production (site seul / site + worker) |
| `npm run db:migrate` · `db:deploy` | Migrations (dev / production) |
| `npm run db:seed` · `db:unseed` | Données de démonstration |
| `npm run db:studio` | Explorer la base dans le navigateur |
| `npm test` | 100+ tests (chiffrement, analyse, HTML, Kanban, Gmail simulé, **IMAP et SMTP réels contre des serveurs locaux**) |
| `npm run typecheck` · `npm run lint` | Contrôles de qualité |

## Sécurité

- **Secrets chiffrés au repos** : mots de passe IMAP et refresh tokens Gmail en AES-256-GCM (`src/lib/crypto.ts`). Ils ne sont jamais renvoyés par l'API ni affichés.
- **Mot de passe du dashboard** : définis `DASHBOARD_PASSWORD` dans `.env` (Basic Auth). **Obligatoire dès que l'app est accessible depuis Internet**, et toujours derrière **HTTPS** (sinon le mot de passe circule en clair).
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

## Dépannage

| Symptôme | Cause / solution |
|---|---|
| Bandeau orange « Synchronisation à l'arrêt » | Le worker ne tourne pas : `npm run dev:all` ou `npm run worker`. |
| « Identifiants refusés » (Gmail/Yahoo/iCloud) | Utilise un **mot de passe d'application**, pas le mot de passe du compte. |
| Outlook / Microsoft 365 refuse la connexion | Microsoft désactive l'accès par mot de passe sur beaucoup de comptes (OAuth requis) : voir la feuille de route. |
| Compte « Reconnexion requise » | Mot de passe changé ou accès Google révoqué : bouton *Reconnecter* sur la carte du compte. |
| Gmail : le compte se déconnecte après 7 jours | Application Google en mode *Test* : voir [docs/GMAIL_SETUP.md](docs/GMAIL_SETUP.md). |
| `Déchiffrement impossible` | `ENCRYPTION_KEY` différente de celle utilisée lors de l'ajout du compte. |
