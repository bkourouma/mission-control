# Architecture

## Vue d'ensemble

```mermaid
flowchart LR
  subgraph Sources
    G[Gmail API<br/>OAuth2]
    I[Boîtes IMAP<br/>+ IDLE]
    O[OpenClaw / VPS]
    W[Passerelle WhatsApp]
  end

  subgraph Worker["Worker (npm run worker)"]
    S[Sondage 60 s<br/>listDueAccounts]
    L[IMAP IDLE<br/>1 connexion / compte]
    SY[syncAccount<br/>verrou · analyse · écriture]
  end

  subgraph Web["Site Next.js"]
    API[Route Handlers<br/>/api/*]
    UI[Pages React<br/>Accueil · Boîte globale · Comptes]
    PX[proxy.ts<br/>mot de passe + CSRF]
  end

  DB[(SQLite · WAL<br/>data/mission-control.db)]

  G --> SY
  I --> SY
  L -- événement --> SY
  S --> SY
  SY --> DB
  O -- "POST /api/ingest/openclaw" --> API
  W -- "POST /api/ingest/whatsapp" --> API
  API <--> DB
  UI -- "fetch + polling 15-20 s" --> API
  PX -.protège.-> API
  PX -.protège.-> UI
```

**Principe directeur : le site lit, le worker écrit.** Le worker est un processus séparé qui garde les connexions longues (IDLE) et synchronise ; le site ne fait que lire la base et exécuter les actions de l'utilisateur. Ils ne se parlent qu'à travers la base SQLite (mode WAL : lecteurs et écrivain ne se bloquent pas). Avantages : le site peut redémarrer/recompiler sans couper l'écoute IMAP, et le worker peut tomber sans casser l'interface.

## Découpage des dossiers

```
prisma/
  schema.prisma            Modèles (voir plus bas)     · migrations/  historique SQL
prisma.config.ts           URL de la base pour la CLI Prisma 7
scripts/seed-demo.ts       Données de démonstration (db:seed / db:unseed)
docs/                      Ce dossier
src/
  proxy.ts                 Garde d'entrée : session signée (mot de passe + TOTP, voir lib/session.ts) + refus des écritures cross-site
  worker/index.ts          Processus de synchro : sondage + IDLE + purge
  app/
    page.tsx               Accueil (4 blocs, rendu serveur)
    inbox/  accounts/      Pages client
    api/
      accounts/…           CRUD comptes, test de connexion, « synchroniser maintenant »
      emails/…             Liste filtrée (pagination par curseur), détail, PATCH (lu · archive · workflow)
      stats/               Compteurs (non-lus par compte, urgents, à traiter)
      oauth/google/…       start + callback (flux OAuth2, cookie anti-forgery)
      agent/…                    API de l'agent OpenClaw (jeton AGENT_TOKEN, sans suppression) : projets, cartes, résumé
      ingest/openclaw|whatsapp|repos|outbox   Webhooks entrants (jeton Bearer) ; `repos` : GET = dépôts à relever, POST = état relevé
  lib/
    db.ts  env.ts  crypto.ts  auth.ts  http.ts  schemas.ts  types.ts
    email/
      types.ts             Contrat MailProvider + message normalisé (HTML nettoyé, pièces jointes)
      html.ts              Nettoyage du HTML des emails avant stockage
      compose.ts           Réponse : sujet, citation, MIME (pur, testé)  ·  reply-text.ts : partie utilisable côté navigateur
      ../alerts/           Alertes WhatsApp : whatsapp.ts (3 passerelles), rules.ts (heures calmes, messages), engine.ts (repérage, dédoublonnage, envoi), settings.ts
      send.ts              Envoi d'une réponse (API Gmail ou SMTP + copie dans « Envoyés »)
      gmail.ts             Connecteur Gmail (synchro incrémentale par historyId)
      imap.ts              Connecteur IMAP (UID/UIDVALIDITY, flags, IDLE)
      smtp.ts              Vérification SMTP (nodemailer)
      analyze.ts           Score d'urgence + résumé une ligne (pur, testé)
      sync.ts              SEUL endroit qui écrit les emails (verrou, upserts, erreurs, backoff)
      accounts.ts          Création de comptes, fabrique de connecteurs, DTO
      actions.ts           Actions utilisateur (distant d'abord, puis base)
      queries.ts           Lecture : filtres, pagination, stats
    hooks.ts               React Query : stats, mises à jour optimistes, synchro
    dashboard.ts           Données de l'accueil (santé VPS, tâches, WhatsApp, projets)
  components/
    email/  accounts/  dashboard/  ui/ (shadcn · Base UI)
```

## Modèle de données

| Modèle | Rôle | Points clés |
|---|---|---|
| `Account` | Un compte email connecté | `provider` GMAIL/IMAP · `settings` (hôtes, **non secret**) · `credentialsEnc` (**AES-256-GCM**) · `syncCursor` (historyId Gmail, ou `{uidValidity,lastUid}` IMAP) · `unreadCount` (valeur du serveur) · `syncLeaseUntil` (verrou) · `failCount` (backoff) |
| `Email` | Un message de la boîte de réception | Unique `[accountId, folder, remoteId]` · `summary`, `priority`, `urgencyScore`, `urgencyReasons` (analyse) · `isRead`/`isStarred`/`isArchived` (miroir du serveur) · **`workflow`** (NONE / NEEDS_ACTION / WAITING) = choix utilisateur, **jamais écrasé** par la synchro |
| `Milestone` (= carte Kanban) | Tâche d'un projet | `status` (colonne), `position` (rang dans la colonne), `priority`, `dueDate`, `blocker`, `emailId` (email d'origine, `SetNull` à la suppression) |
| `AlertSettings` · `AlertLog` | Alertes WhatsApp | Réglages uniques (règles, destinataire, heures calmes, `enabledSince`) ; journal avec `dedupKey` unique → jamais deux fois la même alerte, réessais (`attempts`) |
| `OpenClawTask` | Tâche/cron/script du VPS | `externalId` unique → upsert QUEUED → RUNNING → SUCCESS/ERROR |
| `SystemHeartbeat` | Santé du VPS | Dernier battement > 5 min ⇒ « Hors ligne » (7 jours conservés) |
| `WhatsAppMessage` | Alertes et échanges | `isAlert`, `direction`, `externalId` unique (anti-doublon) |
| `Project` · `Milestone` | Suivi de projets | Progression, jalons (TODO/DOING/BLOCKED/DONE) + bloqueur |
| `ProjectRepo` | Dépôt GitHub d'un projet | `fullName` unique (un dépôt = un seul projet, comparé sans tenir compte de la casse) · liste gérée dans l'interface · état (`lastCommit*`, `commits7d`, `openPrs`, `ciStatus`, `syncedAt`) **poussé par OpenClaw** via `POST /api/ingest/repos` — NULL = jamais reçu. Modifier la liste d'un projet conserve l'état des dépôts gardés |

## Flux de synchronisation

1. **Déclencheurs** : sondage du worker (toutes les 10 s il regarde quels comptes sont « dus » selon `SYNC_INTERVAL_SECONDS`), événement IMAP IDLE (regroupé sur 2 s), bouton *Synchroniser*, ajout d'un compte.
2. `syncAccount(id)` prend un **verrou en base** (5 min) : jamais deux synchros du même compte en parallèle, même entre le site et le worker.
3. Le connecteur reçoit `{ cursor, known }` (curseur + 300 derniers messages connus) et renvoie un `SyncOutcome` **normalisé** : `upserts`, `flagUpdates`, `removedRemoteIds`, nouveau `cursor`, `unreadCount`.
4. `sync.ts` analyse chaque nouveau message (`analyzeEmail`), écrit **tout en une transaction**, met à jour le compte (curseur, compteur, `status=ACTIVE`).
5. En cas d'erreur : `describeMailError` (message en français), `failCount++`. Attente doublée à chaque échec (plafond ×30). Un refus d'authentification définitif passe le compte en **`NEEDS_REAUTH`** : le worker cesse d'insister jusqu'à ce que tu reconnectes.

| | Gmail | IMAP |
|---|---|---|
| Incrémental | `history.list` depuis `historyId` ; nouveaux messages en `full`, statuts en `minimal` | UID > `lastUid` ; statuts par `FETCH flags` sur la fenêtre connue |
| Reset | 404 (historique périmé ~1 semaine) ⇒ resynchro complète + vérification des messages connus | `UIDVALIDITY` changé ⇒ resynchro complète |
| Temps réel | Sondage 60 s (Pub/Sub prévu, voir feuille de route) | IDLE : ~2 s |
| Compteur non-lus | `labels.get(INBOX).messagesUnread` | `STATUS UNSEEN` |
| Contenu | `format=full` (texte, pièces jointes non téléchargées) | Un lot pour les messages normaux ; troncature à 150 Ko pour les gros |

## Alertes sortantes

**Mode `openclaw`** : le dashboard ne parle pas à WhatsApp. `sendWhatsApp` met le message en file (`WhatsAppMessage` OUTBOUND, `handled=false`) ; `scripts/relay-outbox.mjs` (cron hôte, chaque minute) lit `GET /api/ingest/outbox`, envoie via `openclaw message send`, puis acquitte (`POST` : `ok:true` → traité ; `ok:false` → nouvelle tentative, abandon à la 5ᵉ). Règles supplémentaires : CI en échec, projet inactif (> 7 j), veille d'échéance, résumé du matin (`src/lib/digest.ts`).

Le worker appelle `runAlerts()` toutes les 30 s : il collecte les situations vraies (`collectAlerts`), retire celles déjà journalisées, puis envoie **un message** (`composeDigest`) via la passerelle choisie dans `.env`. Garde-fous : désactivé par défaut, fenêtre « depuis l'activation » et 12 h maximum, heures calmes (les alertes attendent), 6 messages/heure, 3 tentatives espacées de 5 min. Les envois réussis sont aussi enregistrés comme messages WhatsApp sortants (visibles à l'accueil). Les secrets de la passerelle ne sont que dans `.env` ; seul le numéro destinataire est réglable dans l'interface.

## Statistiques de visites

La page **Sites** n'a **aucune table** dans SQLite : Umami (conteneur à côté du dashboard, base PostgreSQL à part) est la source de vérité, et le dashboard ne fait que lire.

`src/lib/umami.ts` (serveur) se connecte avec un compte (`UMAMI_URL/USERNAME/PASSWORD` : Umami auto-hébergé n'a pas de clé d'API), garde le jeton en mémoire et se reconnecte une fois sur 401. `src/lib/analytics.ts` (pur, partagé avec le navigateur) porte les types et les calculs : périodes alignées sur des jours entiers dans le fuseau du serveur, période précédente de **même durée** pour l'évolution, comblement des jours sans visite (Umami ne renvoie que les créneaux non vides), part « Direct ». Les routes `GET /api/analytics` (tous les sites) et `GET /api/analytics/[id]` (détail) mettent le résultat en cache 60 s ; l'identifiant d'un site n'est jamais recopié dans une URL Umami sans avoir été reconnu dans la liste des sites d'Umami. Umami injoignable ou refusé → message clair (502), jamais d'écran cassé ; le reste du dashboard ne dépend pas d'Umami (`app` ne l'attend pas au démarrage).

**Mots-clés (Search Console).** `src/lib/gsc.ts` lit l'API `searchAnalytics.query` avec un **compte de service** (`GSC_CREDENTIALS`, JSON ou base64 ; bibliothèque `google-auth-library`, portée `webmasters.readonly`) : pas de fenêtre de connexion, pas de jeton à renouveler. La propriété (`sc-domain:…` ou préfixe d'URL) est retrouvée d'après le **domaine du site dans Umami** (`matchProperty`, `src/lib/search.ts`). Les routes `GET /api/analytics/[id]/search` (totaux, mots-clés, pages, chacun avec la période précédente) et `…/search/keyword?q=` (position jour par jour) sont séparées de celles du trafic : un refus de Google n'affecte donc pas les chiffres d'Umami. Les dates sont celles du fuseau du Pacifique (comme Google) et la période finit avant-hier (délai de Google). Les erreurs de Google sont traduites en consignes (`explainGoogleError`) sans jamais exposer la clé ni la réponse brute ; cache de 15 min (`ttl-cache.ts`, partagé avec Umami).

Exposition : Umami n'écoute que sur `127.0.0.1:3300`. Pour les visites, nginx ne publie que `/script.js` et `/api/send` (voir [ANALYTICS.md](ANALYTICS.md)) ; l'interface et l'API de lecture d'Umami restent privées. Les secrets d'Umami (`.env.umami`) sont séparés de ceux du dashboard.

## Analyse d'urgence

`analyzeEmail` (pur, sans réseau) combine : mots-clés FR/EN dans l'**objet** (fort) ou le **corps** (faible) — urgence, échéance, sécurité, paiement, incident, demande de réponse —, contexte (expéditeur VIP via `VIP_SENDERS`, label Gmail *Important*, favori, message direct, réponse `Re:`), et détection d'**envois automatiques** (`List-Unsubscribe`, `noreply@`, catégories Gmail Promotions/Social) qui plafonne le score. Score 0-100 → `LOW < 15 ≤ NORMAL < 45 ≤ HIGH < 70 ≤ URGENT`. Les **raisons** sont stockées et affichées dans le volet de lecture (transparence).

Le type `EmailAnalyzer` est l'unique point d'extension : un analyseur LLM (Claude) pourrait le remplacer sans toucher à la synchro ni à l'interface (voir feuille de route).

## Sécurité

| Sujet | Mesure |
|---|---|
| Secrets au repos | AES-256-GCM, IV aléatoire, préfixe de version `v1.` (rotation de clé possible plus tard) |
| Accès au dashboard | Connexion : mot de passe `DASHBOARD_PASSWORD` (temps constant) + code TOTP à 6 chiffres (secret chiffré en base, codes de secours hachés), cookie de session signé `HttpOnly` / `Secure` / `SameSite=Lax`, verrouillage après échecs ; fermé par défaut en production — voir [ACCES_MOBILE.md](ACCES_MOBILE.md) |
| CSRF | Refus des requêtes modifiantes dont `Origin` ≠ `Host` |
| Webhooks | `Authorization: Bearer INGEST_TOKEN`, comparaison en temps constant |
| Search Console | Clé de compte de service dans `.env` uniquement, accès **Restreint** (lecture seule) par propriété, jamais renvoyée au navigateur ni journalisée ; seul le détail technique d'une erreur Google va dans les logs serveur |
| Umami | Mot de passe par défaut (`admin`/`umami`) remplacé au déploiement par `deploy/umami-bootstrap.sh` ; seuls `/script.js` et `/api/send` sont publics ; le mot de passe de lecture reste côté serveur ; image épinglée (`3.4.0`) |
| OAuth | `state` aléatoire dans un cookie httpOnly/SameSite=Lax de 10 min ; `access_type=offline` + `prompt=consent` |
| Contenu des mails | HTML nettoyé (`sanitize-html`, liste blanche de balises et de propriétés CSS) puis `<iframe sandbox>` sans scripts + CSP `default-src 'none'` ; images distantes bloquées jusqu'à autorisation ; liens `noopener noreferrer nofollow` |
| Pièces jointes | Téléchargées à la demande, plafonnées à 25 Mo, servies en `attachment` + `nosniff` + CSP `sandbox` |
| Envoi | Destinataires validés (zod), MIME construit côté serveur, `In-Reply-To` pour le fil ; identifiants SMTP chiffrés comme les autres secrets |
| Droits Gmail | `gmail.modify` (lecture/statuts/archive) + `gmail.send` (réponses) |

## Choix techniques (et écarts avec le cahier des charges)

- **`imapflow` à la place de `imap-simple` / `node-imap`** : ces deux dernières ne sont plus maintenues ; `imapflow` (même auteur que nodemailer) est promise-based, gère IDLE, STARTTLS et les erreurs proprement.
- **`@googleapis/gmail` + `google-auth-library`** au lieu du paquet `googleapis` complet (plusieurs centaines de Mo pour une seule API).
- **Prisma 7.10 figé** : le CLI « latest » est une version 8 en pré-version ; le client stable est en 7.10 (driver adapter `better-sqlite3`, client généré dans `src/generated/`).
- **SQLite** : suffisant pour un usage personnel/petite équipe, zéro administration. Le schéma est compatible PostgreSQL (changer le `provider` et l'adaptateur) si le volume grandit.
- **Worker séparé plutôt que tâches dans Next.js** : les connexions IDLE de longue durée n'ont pas leur place dans un serveur web qui recompile/redémarre.
- **Mots de passe d'application acceptés** : pratique pour démarrer ; OAuth reste recommandé pour Gmail, et sera nécessaire pour Microsoft 365 (voir feuille de route).

## Limites connues (Phase 1)

- Seule la boîte de réception (`INBOX`) est synchronisée ; pas de dossiers personnalisés.
- Les emails synchronisés **avant** la mise à jour HTML/pièces jointes s'affichent en texte brut (leur version HTML n'a pas été conservée) ; les nouveaux messages sont complets.
- Les images intégrées au message (`cid:`) ne s'affichent pas ; les images distantes nécessitent ton accord.
- « Répondre à tous » reprend les destinataires du champ « À » ; les copies (Cc) du message d'origine ne sont pas conservées.
- Le brouillon d'une réponse n'est pas sauvegardé si tu fermes le volet.
- Le Kanban est mono-utilisateur : pas d'assignation, pas de sous-tâches ni de commentaires.
- L'archivage IMAP déplace vers le dossier `\Archive` (ou `\All`) **s'il existe** ; sinon le message n'est masqué que dans Mission Control.
- Gmail : environ 1 min de latence (sondage), pas encore de push.
- Fenêtre initiale : `INITIAL_SYNC_DAYS` jours et `INITIAL_SYNC_MAX_MESSAGES` messages par compte ; le compteur de non-lus, lui, reflète toute la boîte.
