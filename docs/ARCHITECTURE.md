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
| `ClaudeRun` · `ClaudeRunEvent` | Demande confiée à Claude et son journal | `status` QUEUED/RUNNING/SUCCESS/FAILED/STOPPED · `issueNumber`, `branch`, `prUrl`, `costUsd`, `turns` · `stopRequested` · événements numérotés (`seq`, unique par run) : voir [Claude sur les dépôts](#claude-sur-les-dépôts) |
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

Le worker appelle `runAlerts()` toutes les 30 s : il collecte les situations vraies (`collectAlerts`), retire celles déjà journalisées, puis envoie **un message** (`composeDigest`) via la passerelle choisie dans `.env`. Garde-fous : désactivé par défaut, fenêtre « depuis l'activation » et 12 h maximum, heures calmes (les alertes attendent), 6 messages/heure, 3 tentatives espacées de 5 min. Les envois réussis sont aussi enregistrés comme messages WhatsApp sortants (visibles à l'accueil). Les secrets de la passerelle ne sont que dans `.env` ; seul le numéro destinataire est réglable dans l'interface. Une source SEO (kind `seo`, interrupteur `AlertSettings.alertSeo`) s'ajoute aux autres : voir « Alertes, plan d'actions et rapports » dans « Module SEO ».

## Claude sur les dépôts

Un **run** (`ClaudeRun`) = une demande confiée à Claude sur un dépôt d'un projet : issue GitHub → branche `claude/issue-N` → pull request. Le dashboard ne lance jamais Claude lui-même (il tourne dans un conteneur sans `gh` ni accès aux dépôts) : il dépose la demande, le **relais du VPS** (OpenClaw, qui a `claude` et `gh`) la prend, exécute Claude Code et **renvoie chaque événement** ; le navigateur les lit au fil de l'eau.

```
Navigateur ── POST /api/projects/:id/runs ──► ClaudeRun (QUEUED)
Relais VPS ── POST /api/ingest/runs/claim ──► prend la plus ancienne demande (RUNNING), un seul run par dépôt
Relais VPS ── POST /api/ingest/runs/:id ────► événements bruts + statut + liens ; répond {stop}
Navigateur ── GET /api/runs/:id?after=N ────► événements suivants (toutes les 1,5 s tant que le run est actif)
Navigateur ── POST /api/runs/:id/stop ──────► arrêt (immédiat si en attente ; sinon {stop:true} au prochain envoi du relais)
```

**Contrat du relais** (Bearer `INGEST_TOKEN`, comme les autres webhooks) :
1. `POST /api/ingest/runs/claim` → `{"run":null}` ou `{"run":{id, repo, title, body, issueNumber|null, defaultBranch|null}}`. Si `issueNumber` est nul, le relais crée l'issue (`gh issue create`).
2. Travailler dans un dossier à part (jamais les dossiers de production), sur la branche `claude/issue-N`, **jamais sur `master`/`main`** (un merge sur `master` déclenche le déploiement en production : c'est l'utilisateur qui fusionne).
3. Lancer `claude -p … --output-format stream-json --verbose` et envoyer **chaque ligne JSON telle quelle** dans `events` (lots de 200 au plus, toutes les ~2 s) ; les étapes du relais lui-même (clone, issue créée, push, PR) s'envoient en `{"type":"log","message":"…","level":"error"?}`.
4. `POST /api/ingest/runs/:id` avec `{}` au moins toutes les **30 s** même sans événement (un build de 5 min est silencieux) : au-delà de 3 min de silence, le dashboard peut déclarer le run abandonné. Le relais livré envoie les événements par lots toutes les 2 s et un battement toutes les 5 s (délai maximal avant qu'il apprenne un arrêt).
5. Si la réponse contient `"stop":true` : tuer Claude, puis rapporter `status:"STOPPED"` (ou `FAILED`, converti en « arrêté »).
6. À la fin : `status:"SUCCESS"|"FAILED"` avec `prUrl`, `branch`, `issueNumber/issueUrl`, `error` éventuel. Le coût, le nombre de tours et le message final sont lus dans l'événement `result` du flux.

**Ce que le serveur fait des événements** (`src/lib/claude-run-events.ts`, pur et testé) : le format du flux n'étant pas figé, les types inconnus sont ignorés sans erreur ; `assistant` → messages et appels d'outils (titre lisible : `Edit src/app.ts`, `bash: npm test`), `user/tool_result` → sortie fusionnée avec son appel, `result` → fin + coût. **Les secrets courants sont masqués avant stockage** (jetons GitHub/Anthropic/Bearer, clés privées, `MOT_DE_PASSE=…`), titres bornés à 200 caractères, détails à 6 000, 5 000 événements par run. La numérotation (`seq`) est faite côté serveur, sans trou.

**Le relais livré** (`scripts/relay-claude.mjs`, Node sans dépendance, testé avec un vrai dépôt git : `relay-claude.test.mjs`) tourne **dans le conteneur OpenClaw**, où `claude`, `gh` et `git` sont déjà connectés. `deploy.sh` l'y installe (`deploy/install-claude-relay.sh`, dans `/home/node/mc-claude/`) et pose un cron chaque minute (`deploy/run-job.sh claude`, un seul run à la fois, verrou hôte). Déroulé d'un run : lecture (ou création avec `gh issue create`) de l'issue → clone dans `/home/node/mc-claude/work/` la 1ʳᵉ fois, `fetch`, remise à zéro, branche `claude/issue-N` depuis la branche par défaut (suffixe si elle existe déjà) → `claude -p --output-format stream-json`, la consigne passée sur l'entrée standard → événements renvoyés tels quels → commit de ce qui reste, push **de cette branche seulement** (`HEAD:refs/heads/claude/…`), `gh pr create` (« Résout #N », résumé de Claude, lien vers le run). Sans modification : pas de PR, la réponse de Claude est publiée en commentaire de l'issue. Contrôle sans rien prendre : `./deploy/run-job.sh claude-check`.

| Garde-fou | Mesure |
|---|---|
| Branche par défaut | Jamais poussée : refspec explicite `HEAD:refs/heads/claude/…`, branche refusée si elle ne commence pas par `claude/`. Un merge sur `master` déclenche un déploiement : c'est l'utilisateur qui fusionne |
| Texte de l'issue | Entrée non fiable : seules les issues de comptes approuvés sont traitées (par défaut le compte `gh`, ou `MC_TRUSTED_AUTHORS`), issue ouverte uniquement ; le texte est encadré et présenté à Claude comme donnée, la précision saisie dans le dashboard à part |
| Outils de Claude | Liste blanche : lecture/écriture de fichiers, `git status/diff/log/show/add/commit`, `npm/npx/node/pnpm/yarn`, `ls`, `mkdir`. Interdits : `WebFetch`, `WebSearch`, `git push`, `gh`, `curl`, `wget`, et **lecture/écriture de `/home/node/.openclaw`** (jetons WhatsApp, identifiants GitHub et Claude). Vérifié sur le vrai VPS le 2026-10-03 |
| Environnement de Claude | Liste blanche (`PATH`, `HOME`, `CLAUDE_CONFIG_DIR`…) : ni `INGEST_TOKEN`, ni jeton de la passerelle, ni cookies de session, ni `GH_CONFIG_DIR` |
| Secrets dans le code | Fichiers `.env*` (sauf `.env.example`), clés, `credentials.json`, `.npmrc`… écartés du commit ; si Claude en a commité lui-même : échec, rien n'est poussé |
| Fichiers de verrouillage | Réécrits par l'installation des dépendances sans changement de `package.json` : remis dans leur état de départ par un commit de plus avant l'envoi |
| Coût et durée | Modèle **Sonnet 5.5** (`claude-sonnet-5-5`) par défaut (`MC_CLAUDE_MODEL=opus` pour une issue difficile ; Opus coûte nettement plus), `--max-budget-usd` (5 $ par défaut) et 45 min maximum (`MC_CLAUDE_MAX_MINUTES`), puis arrêt de Claude et de tout son groupe de processus |
| Arrêt | Depuis le dashboard : le relais l'apprend au battement suivant (≤ 5 s), tue Claude, rapporte STOPPED, ne pousse rien |

**Limite connue** : Claude s'exécute dans le même conteneur qu'OpenClaw. Les interdictions ci-dessus s'appliquent à ses outils ; mais `npm`/`node` lancent du code du dépôt (nécessaire pour les tests), qui lui n'est pas confiné et pourrait lire `/home/node/.openclaw` ou accéder au réseau. La protection repose donc sur l'approbation des auteurs d'issues et sur la relecture de la PR. Un durcissement possible : un conteneur dédié, sans le volume d'OpenClaw.

**Relais multi-agents (superviseur SEO).** Le relais sait aussi travailler en parallèle (2 emplacements par défaut, `MC_CLAUDE_MAX_PARALLEL`), avec **un worktree git par run** (cache `--bare` par dépôt) et un **verrou par dépôt** : jamais deux runs actifs sur le même dépôt. `RunKind` compte désormais quatre valeurs : `ISSUE`, `SEO_AUDIT`, `SUPERVISEUR` (orchestrateur Claude avec sous-agents sur un dépôt : une branche `claude/superviseur-…` et une PR par run ; `claim` renvoie la même forme que `ISSUE` avec `kind:"SUPERVISEUR"`) et `PR_FIX` (correction de la CI d'une PR existante : `claim` renvoie `{id, kind:"PR_FIX", repo, title, branch, prNumber, prUrl, defaultBranch, attempt, maxAttempts, failures:[{name,url,logTail?}]}` ; le relais pousse sur la branche de la PR, sans `--force`, sans nouvelle PR). `claimNextRun` sert les `PR_FIX` en premier, puis les demandes par ancienneté, et vérifie après la prise qu'aucun run plus ancien n'est déjà `RUNNING` sur le même dépôt (sinon le run est remis en file). Une `PR_FIX` n'est créée que par `createPrFixRun` (`claude-runs.ts`) : la branche doit commencer par `claude/`, différer de la branche par défaut et **appartenir à la PR indiquée** (vérifié auprès de GitHub : branche de tête, PR ouverte, pas de fork ; sans jeton GitHub ou GitHub injoignable, aucun run n'est créé). Colonnes `ClaudeRun` ajoutées : `prNumber`, `fixAttempt`, `fixMaxAttempts`, `fixFailures` (JSON). Le relais suit aussi les PR (`pr-follow`) et pousse un instantané vers `POST /api/seo/superviseur/pr-status` (voir « Superviseur SEO › Suivi des pull requests »). Détails du relais : `docs/superviseur/relais.md` ; intégration et prévisualisation : `docs/superviseur/integration.md` ; installation cloisonnée sur le VPS : `docs/superviseur/installation.md`.

**États** : QUEUED → RUNNING → SUCCESS | FAILED | STOPPED. Un état final ne change plus. Arrêt demandé + échec rapporté = STOPPED. Tests : `claude-run-events.test.ts` (pur) et `claude-runs.integration.test.ts` (vraie base SQLite temporaire : prise atomique, un run par dépôt, arrêt, états finaux).

### Agent SEO (analyse d'un site par Claude)

Sur la page d'un site, **« Lancer une analyse »** confie à Claude un examen complet du référencement : mots-clés en hausse, en baisse, proches de la 1ʳᵉ page, nouveaux ou perdus → la page qui les porte → ce qu'il faut y **ajouter**, **retirer**, **réécrire**, ou quelle **nouvelle page** créer ; puis le site entier ; avec les concurrents dans Google (vraies 1res pages relevées, voir « Mots-clés objectifs et concurrents »). C'est un run comme les autres (`ClaudeRun.kind = SEO_AUDIT`, sans projet ni dépôt, `siteId` = identifiant Umami) : même file, même relais, même suivi en direct, même arrêt.

```
Navigateur ── POST /api/analytics/:id/audits ──► le dashboard prépare le DOSSIER (quelques secondes), ClaudeRun SEO_AUDIT (QUEUED)
Relais VPS ── POST /api/ingest/runs/claim ─────► {kind:"SEO_AUDIT", prompt, files:{"dossier.json", "pages/01.md"…}}
Relais VPS ── claude -p (lecture + WebSearch/WebFetch) ─► dernier message = rapport JSON → {report, status:"SUCCESS"}
Relais VPS ── GET /api/ingest/runs/:id/publication ─► rapport .md → branche claude/seo-rapport-… → PR (docs/seo/rapports/)
Navigateur ── GET /api/runs/:id ───────────────► événements + rapport validé (seoReportSchema)
Navigateur ── POST /api/projects/:p/runs ──────► « Confier à Claude » une recommandation : issue → PR sur le dépôt du site
```

- **Dossier** (`seo-audits.ts` → `buildDossier`, calculs purs dans `seo.ts`) : Search Console de la période et de la précédente, lu plus large que l'écran (500 mots-clés, couples mot-clé × page pour savoir quelle page porte quel mot-clé) ; mouvements filtrés (au moins 3 affichages, pondérés par le volume) ; jusqu'à 12 pages lues sur le site (title, meta, canonique, robots, H1-H3, texte du `<main>`, liens, images sans `alt`, types JSON-LD), plus robots.txt et sitemap. Le serveur **ne lit que des adresses du site** (même domaine, www compris), redirections suivies à la main et revérifiées, 8 s et 2 Mo par page. Le dossier est figé dans le run (`dossier`) : relancer l'analyse plus tard compare d'autres données.
- **Claude** (`relay-claude.mjs` → `processSeoRun`) travaille dans un dossier neuf `seo-<id>` (supprimé à la fin), avec **seulement** Read/Glob/Grep, WebSearch, WebFetch : ni commande, ni écriture de fichier, ni `.openclaw` ; durée maximale `MC_SEO_MAX_MINUTES` (30 par défaut). Le texte des pages web (les nôtres comme celles des concurrents) lui est présenté comme une donnée, jamais comme une instruction. Les fichiers remis par le dashboard ont des chemins relatifs vérifiés.
- **Rapport** : le dernier message de Claude, en JSON (retrouvé même entouré d'un bloc de code), validé à l'enregistrement par `seoReportSchema` (tolérant : valeur inconnue → défaut, textes bornés). Rapport absent ou illisible → run en échec, motif affiché. Sa synthèse remplace le « dernier message » du run.
- **Confier une recommandation** : le site est relié à un dépôt d'un projet (`ProjectRepo.siteId`, unique ; choix sur la page du site ou dans la fenêtre d'envoi). La recommandation devient une issue (`recommendationIssue`, modifiable avant l'envoi : elle provient d'une analyse qui a lu des pages web) traitée par le flux habituel — branche `claude/issue-N`, pull request à relire, jamais de push sur la branche par défaut.
- **Sans Search Console** (`GSC_CREDENTIALS` absent, propriété absente, ou aucun mot-clé sur la période : site trop récent) : l'analyse se fait quand même. Le dossier porte `searchConsole: {available: false, reason}`, les pages lues sont l'accueil puis les pages du sitemap les moins profondes (`sitemapPages`, 12 au plus, même domaine), la consigne demande à Claude de partir des pages, des 1res pages Google relevées et de sa recherche web, et de proposer des mots-clés objectifs. Umami reste nécessaire pour sélectionner le site ; un site sans domaine y est refusé.
- Une seule analyse à la fois par site (409 sinon) ; la prise par le relais traite l'analyse d'un site comme un « dépôt occupé ».
- **Rapport en Markdown** (`seo-markdown.ts`, pur) : chaque rapport réussi existe aussi en fichier `.md` daté, détaillé et structuré pour les agents et pour nous — en-tête YAML (`type: rapport-seo`, `site`, `date`, `periode`, nombre de recommandations par priorité, lien du run), puis 1. Synthèse · 2. Chiffres clés (Search Console, mots-clés qui bougent) · 3. Plan d'action (toutes les recommandations numérotées **R1, R2…**, triées par priorité) · 4. Page par page · 5. Site entier · 6. Concurrence et objectifs (part de visibilité, objectifs, 1res pages Google) · 7. Mots-clés proposés · 8. Annexes (pages lues, robots.txt, sitemap, 30 mots-clés les plus affichés) · 9. Méthode et limites. Bouton **« Télécharger le rapport (.md) »** sur la page de l'analyse (`GET /api/runs/:id/markdown`).
- **Versé dans le dépôt du site** : si le site est relié à un dépôt, le relais, après le statut final, lit `GET /api/ingest/runs/:id/publication` puis écrit `docs/seo/rapports/AAAA-MM-JJ-analyse-seo.md` (jamais d'écrasement : `-2`, `-3`… ; `README.md` de convention ajouté s'il manque) sur une branche `claude/seo-rapport-<jour>-<run>` et ouvre une **pull request** (`prUrl` du run, accepté une seule fois après la fin). Un échec ici est seulement journalisé : l'analyse reste réussie. Le même dossier et la même convention (README, `SEO_REPORTS_README`) servent aux audits faits par les agents des chantiers SEO (`AAAA-MM-JJ-audit-<sujet>.md`, `source: audit-chantier`).

### Pilote automatique SEO (analyses planifiées → pull requests)

Réglages par site (`SeoAutopilot`, désactivé par défaut, activable seulement si le site est relié à un dépôt) : intervalle entre analyses (3 jours par défaut), issues confiées par analyse (0 = rapport seulement), plafond de PR ouvertes sur le dépôt, budget du mois. Le worker (`autopilotTick`, toutes les 15 min, `src/lib/seo-autopilot.ts`) fait deux choses : (1) **confie** les recommandations des analyses automatiques terminées (`ClaudeRun.auto` + `autoDelegatedAt`, une seule fois par analyse) : priorité haute puis moyenne, effort petit/moyen, sans doublon de titre déjà confié sur le dépôt, issue = texte de « Confier à Claude » + garde-fous (pas de prix, coordonnées ni mentions légales ; aucun fait inventé ; description de PR claire) ; (2) **lance** les analyses dues via `createAudit`. Les issues créées passent par `createRun` : le relais les traite comme toujours (branche `claude/issue-N`, PR). **Jamais de fusion ni de push sur la branche principale.** Arrêts : budget du mois atteint (dépense des runs `auto` du site), PR ouvertes ≥ plafond (`ProjectRepo.openPrs`, sinon PR automatiques des 14 derniers jours), analyse déjà en cours, pilote en pause. Chaque décision est résumée dans `lastNote` (affichée sur la page du site). API : `GET/PUT /api/analytics/:id/autopilot`. Une analyse lancée à la main n’est jamais confiée automatiquement.

### Mots-clés objectifs et concurrents

Search Console ne donne que **nos** positions. Pour savoir qui occupe la 1ʳᵉ page, chaque site suit jusqu'à **500 mots-clés** (`SeoKeyword`, statut `PROPOSED` → `TRACKED` ou `REJECTED`) dont la page de résultats Google (top 100, ordinateur et mobile) est relevée **chaque semaine** par DataForSEO et gardée dans `SeoRankCheck`. La collecte, les calculs et les écrans sont décrits dans « Suivi des positions et des concurrents (DataForSEO) » ; Serper.dev n'est plus appelé nulle part (le mot « serper » ne subsiste que comme valeur de `source` des anciennes lignes reprises).

- **Qui les choisit** : on les ajoute à la main, par import CSV/TXT ou depuis Search Console (Positions › Vue d'ensemble) ; Claude en propose aussi dans chaque analyse (`keywordTargets` du rapport → propositions `PROPOSED`, `saveProposals` dans `recordReport`, y compris des recherches où le site est absent), qu'on valide ou écarte. Un mot-clé écarté n'est plus reproposé ; une proposition restée sans réponse est remplacée à l'analyse suivante.
- **Relevés** : plus de relevé à la demande. Le worker relève chaque semaine (`rankTick`) ; l'Agent SEO et les anciennes routes **lisent** `SeoRankCheck` (ordinateur, lieu du mot-clé, 26 dernières semaines ; `src/lib/seo-keywords.ts`). Un mot-clé hérité sans rattachement ni relevé garde son historique `SerpCheck` (table conservée, plus alimentée). Sans identifiants DataForSEO, tout fonctionne sauf les relevés : l'écran l'explique et le dossier de l'analyse le dit à Claude.
- **Statistiques de l'Agent** (`src/lib/serp.ts`, pur) : constantes, **part de visibilité** d'un domaine (somme des taux de clic de ses positions rapportée à « 1er partout »), tendance entre deux relevés sur les mêmes mots-clés, courbe hebdomadaire du site et de ses 4 premiers concurrents. Son taux de clic (`ctrOf`) et le dénominateur de `visibility()` viennent de la courbe unique `seo/rank-ctr.ts` (`ctrAt`) : il n'existe plus de seconde courbe. Les écrans Positions et Concurrents utilisent `rank-metrics*.ts` et cette même courbe.
- **Anciennes routes** : `GET/POST /api/analytics/:id/keywords` et `PATCH /api/analytics/:id/keywords/:keywordId` (`{status}`), toujours servies pour l'Agent ; les routes du suivi des positions sont listées dans « Routes d'API du suivi des positions ».

## Module SEO

Le module « Sites » est devenu le module **SEO** (`/seo`), calqué sur les écrans de Semrush (Projects, barre d'outils) et d'Ahrefs (Dashboard, Organic Traffic Insights). Le socle pose le schéma, la coquille, le kit d'interface et les jobs ; chaque domaine fonctionnel a ses pages, ses routes d'API et ses composants (voir « Organisation du code par domaine »).

### Modèle de données

Un **site** (`Site`) est l'unité du module : nom, domaine, portée (`scope` DOMAIN / SUBDOMAIN / SUBFOLDER / URL + `scopeValue`), pays (`ci`) et langue (`fr`) cibles, ville facultative, propriété Search Console (`gscProperty`), propriété GA4 (`ga4PropertyId`), site Umami lié (`umamiWebsiteId`, **unique**), dossier (`SiteFolder`), archivage (`archivedAt` : historique gardé, plus aucune mise à jour). `SiteCompetitor` : 10 concurrents au plus par site (limite appliquée côté logique), unique `[siteId, domain]`.

**Rien d'existant n'est cassé.** `SeoKeyword.siteId`, `SerpCheck` (via le mot-clé), `ClaudeRun.siteId` et `ProjectRepo.siteId` gardent l'**UUID Umami** ; la correspondance avec le nouveau site est `Site.umamiWebsiteId`. C'est ainsi que `/sites/<uuid Umami>` redirige vers `/seo/<id du site>`. Aucune donnée n'est migrée automatiquement : l'import des sites depuis Umami crée les `Site` correspondants. **Avec le suivi des positions**, les mots-clés sont aussi rattachés au site par `SeoKeyword.seoSiteId` (voir « Suivi des positions et des concurrents (DataForSEO) »).

**Dates.** Toutes les dates « jour » du module (`date` des tables ci-dessous) sont des textes `AAAA-MM-JJ`, sans fuseau : jour Search Console (fuseau du Pacifique) ou GA4. Elles se comparent et se trient comme du texte, donc aucune dérive d'heure ; les plages se lisent par `date >= from AND date <= to`.

| Modèle | Granularité | Index et lectures |
|---|---|---|
| `GscRow` (Search Console, table fine) | une ligne par **jour × requête × page × pays × appareil** (les dimensions de l'API) ; `ctr` = fraction 0..1, `position` = position moyenne ; les requêtes anonymisées par Google en sont absentes | unique `[siteId, date, query, page, country, device]` (import idempotent, et lecture par site + jour grâce au préfixe) · `[siteId, query, date]` · `[siteId, page, date]`. Sert aux tableaux (requêtes, pages, pays, appareils) |
| `GscDay` (agrégats journaliers) | une ligne par **jour × appareil**, plus une ligne `device = 'ALL'` (tous appareils) ; issues d'appels distincts de l'API (dimension `date`, puis `date`+`device`), donc **exactes** même pour les requêtes anonymisées | unique `[siteId, date, device]`. Un graphique sur 12 mois lit ≤ 365 lignes (≤ 4 × 365 avec les appareils) : réponse en quelques millisecondes, sans balayer `GscRow` ; c'est ce qui tient la cible « tableau de bord en moins de 2 s » |
| `GscQueryDay` · `GscPageDay` · `GscCountryDay` (agrégats par dimension) | une ligne par **jour × requête** (ou **page**, ou **pays**) : `clicks`, `impressions` et `positionSum` = Σ (position × impressions). La position moyenne d'une période est donc Σ `positionSum` / Σ `impressions`, exacte quelle que soit la durée. Calculés depuis `GscRow` (voir « Agrégats Search Console par dimension ») | unique `[siteId, date, query]` (resp. `page`, `country`) · index **couvrant** `[siteId, query, date, clicks, impressions, positionSum]` (resp. `page` ; `[siteId, country, date]` pour les pays). Les onglets Requêtes, Pages et Pays lisent ces tables, bien plus petites que `GscRow` |
| `Ga4DailyPage` | une ligne par **jour × page d'arrivée** : `sessions` venues de la recherche organique de **tous les moteurs** (Google, Bing, etc.), `conversions` (événements clés, décimal) | unique `[siteId, date, landingPage]` · `[siteId, landingPage, date]` |
| `SeoSyncRun` | une ligne par collecte (`source` GSC/GA4, `kind` BACKFILL/DAILY) : `status` RUNNING → SUCCESS, ou RETRYING (3 tentatives au plus, `attempts`) puis FAILED ; `rowCount`, plage importée (`rangeFrom`/`rangeTo`), `heartbeatAt` (dernier signe de vie, voir « Battement de vie des collectes »), `error` en français sans clé ni réponse brute | `[siteId, source, startedAt]` · `[status]`. C'est le « journal des collectes » visible dans l'interface |

Les suppressions d'un site sont en cascade (concurrents, Search Console et ses agrégats, GA4, journal) ; ses **mots-clés et l'historique de leurs positions sont conservés** (orphelins, récupérables si le site est recréé : voir « Suivi des positions et des concurrents ») ; l'usage normal est l'**archivage**, pas la suppression.

### Agrégats Search Console par dimension

- **Écriture.** `replaceDayAggregates` (`src/lib/seo/gsc-aggregates.ts`) remplace, pour le jour importé, les lignes `GscQueryDay`, `GscPageDay` et `GscCountryDay` **dans la même transaction que `GscRow` de ce jour** ; la ligne `GscDay` « ALL » est écrite en dernier et sert de marqueur de reprise. Réimporter un jour (les 4 derniers le sont à chaque passage) remplace donc ses agrégats d'un bloc : jamais de doublon, jamais de jour à moitié écrit.
- **Reconstruction automatique et migration de remplissage.** La migration `20261020163727_seo_agregats` crée les trois tables, la colonne `SeoSyncRun.heartbeatAt` et remplit les agrégats depuis `GscRow` (`INSERT … SELECT … GROUP BY`) ; elle ne contient que des ajouts. Pour un site dont les agrégats seraient vides alors que `GscRow` ne l'est pas (base restaurée, import interrompu), `ensureGscAggregates` les reconstruit une fois ; il est appelé au début de chaque passage d'import (même sans clé Google) et avant une relance manuelle, et une erreur n'y est jamais propagée (elle est seulement journalisée).
- **Repli sur `GscRow`.** Quand un site n'a **aucun** agrégat pour la dimension (pas encore reconstruits, bases de test qui ne remplissent que `GscRow`), les lectures se replient sur `GscRow` : résultats identiques, seul le temps de réponse change.
- **Qui lit quoi** (`src/lib/seo/gsc-queries.ts`). La vue d'ensemble d'une propriété entière ne lit que `GscDay` (`device = 'ALL'`, ≤ 365 lignes par an) ; les dimensions Requêtes, Pages et Pays lisent les agrégats par jour ; la dimension Appareils lit `GscDay` ; la courbe du CTR par position reste sur `GscRow` (elle range chaque ligne selon sa position) ; les hausses et baisses lisent les mêmes sources que les dimensions. L'écran Trafic (`traffic.ts`) lit `GscPageDay` pour les totaux par page et ne lit `GscRow` que pour les requêtes des pages affichées.
- **Index et ordre physique.** Les index des agrégats contiennent les colonnes lues (`clicks`, `impressions`, `positionSum`) : la lecture par page ou par requête sur 12 mois ne touche pas la table. Les lignes sont écrites **rangées par jour** (`ORDER BY date, clé` dans la migration et dans `rebuildGscAggregates`) : une plage de dates se lit presque séquentiellement, 4 à 5 fois plus vite qu'avec des lignes rangées par clé. `GscRow` a un index couvrant `[siteId, date, position, clicks, impressions]` (migration `20261020190000_seo_agregats_index_ctr`) pour la courbe du CTR par position. D'autres index couvrants sur `GscRow` ont été mesurés (clés page + requête) sans gain net sur les lectures qui y restent : non retenus. `src/lib/db.ts` active `PRAGMA mmap_size` (1 Gio d'adressage, environ -20 à -30 % sur le rapport Trafic).
- **Performances (bancs `gsc-queries.perf.test.ts`, 1,46 M de lignes `GscRow`, 12 mois avec comparaison ; `traffic.bench.integration.test.ts`, 1 M de lignes, 20 000 pages).** Avant les agrégats : requêtes 2,5 s, pages 3,0 s, pays 1,9 s, CTR 1,75 s, rapport Trafic 4,4 à 5,2 s. Après : requêtes 0,9 s, pages 0,7 s, pays 7 ms, CTR 1,4 s, rapport Trafic 1,5 à 1,7 s ; vue 28 jours : toutes les lectures sous 0,7 s. Chiffres machine au repos (rapport Trafic : environ 1,5 s) ; sur une machine chargée par d'autres processus les temps montent de 30 à 80 % (rapport Trafic : 2,1 à 2,8 s) et le repli sur `GscRow` passe de 2,7 s à 6 à 11 s. Les deux bancs lisent le seuil `SEO_PERF_MAX_MS` (défaut 2000 ms) : relevez-le ou relancez au calme sur une machine chargée. Hors objectif : les sites à portée restreinte (lecture de `GscRow` filtrée par page, 2,5 à 2,9 s sur 12 mois pour requêtes, pays et appareils) et le repli sur `GscRow`.
- **Isolation des erreurs.** Chaque section lourde de la page Search Console (tableau, CTR, hausses et baisses) est son propre composant serveur asynchrone et sa propre frontière d'erreur (`sections.tsx`) : une lecture qui échoue remplace seulement cette section par un encart « Impossible de charger cette section ».

### Battement de vie des collectes

Une collecte `RUNNING` ou `RETRYING` met à jour `SeoSyncRun.heartbeatAt` à chaque jour (Search Console) ou tranche (GA4) écrit et à chaque changement d'état. Le dernier signe de vie est `heartbeatAt`, à défaut `startedAt` (lignes antérieures à la colonne). Une collecte dont le dernier signe de vie date de **moins de 30 minutes** est vivante : un autre processus (le site web ou le worker) travaille, rien d'autre n'est démarré pour ce site. Au-delà, elle est **abandonnée** : le prochain passage la reprend (GA4) ou la clôt en échec « interrompue » puis repart de la dernière date importée (Search Console). Une longue reprise d'historique qui avance n'est donc plus abandonnée à tort : le seuil se mesure depuis le dernier jour écrit, pas depuis le démarrage. Règles comparées (`src/lib/seo/sync-liveness.ts`, `gsc-import.ts`, `ga4-import.ts`) :

| Règle | Search Console (GSC) | Google Analytics 4 (GA4) |
|---|---|---|
| Fréquence | tick horaire du worker ; une collecte **réussie** par site et par jour (Europe/Paris) ; relance manuelle possible, qui ignore cette règle (`requestGscSync`) | tick horaire ; une collecte **terminée** (réussie ou échouée) par site et par jour (Europe/Paris) ; pas de relance manuelle |
| Premier passage (BACKFILL) | 16 mois, tranches de 30 jours, du plus ancien au plus récent | 16 mois, tranches d'un mois calendaire, idem |
| Ensuite (DAILY) | 4 derniers jours disponibles (fin = avant-hier à Los Angeles) | 4 derniers jours (fin = hier à Paris) |
| Unité d'écriture | une transaction **par jour** : `GscRow`, agrégats, puis `GscDay` « ALL » en dernier (marqueur de reprise) | une transaction **par tranche** (plage remplacée en bloc) |
| Ce qui est repris | le lendemain du dernier `GscDay` « ALL » ; une collecte abandonnée est close FAILED « interrompue », une nouvelle collecte repart du marqueur | le curseur (`rangeTo`) de la collecte RUNNING/RETRYING, ou FAILED pour un BACKFILL : la même ligne `SeoSyncRun` est réutilisée (`startedAt` remis à maintenant) |
| Tentatives | 3 par collecte ; chaque tentative recalcule la plage depuis le marqueur | 3 par collecte ; le curseur reste en mémoire |
| Pauses entre tentatives | 30 s puis 2 min ; l'état repasse à RUNNING après la pause | 2 s puis 5 s ; l'état reste RETRYING jusqu'à la fin |
| Battement de vie (`heartbeatAt`) | création, début de tranche, chaque jour écrit, chaque changement d'état | création ou reprise, chaque tranche écrite, chaque changement d'état |
| Seuil d'abandon | 30 min sans signe de vie : en deçà « déjà en cours », au-delà abandonnée | 30 min sans signe de vie (même règle, `isRunAlive`) : en deçà « déjà en cours », au-delà reprise |
| Délai après un échec | 6 h avant la relance automatique (un FAILED « interrompue » ne compte pas) ; la relance manuelle l'ignore | jusqu'au lendemain (jour Paris) ; le BACKFILL échoué est repris le lendemain à son curseur |
| Sans clé Google | rien n'est écrit (ni collecte ni échec) | clé absente : rien ; clé illisible : un FAILED par site et par jour |
| Début de chaque passage | reconstruction des agrégats vides (`ensureGscAggregates`) | rien |

### Portée du site

`Site.scope` décide quelles pages comptent (`src/lib/seo/scope-filter.ts`, logique pure testée ; le même filtre existe en mémoire et en SQL, sans jamais concaténer de valeur) :

- **DOMAIN** et **SUBDOMAIN** : aucun filtre, la propriété Search Console / GA4 correspond déjà au périmètre suivi.
- **SUBFOLDER** (`scopeValue` = « hôte/chemin », ex. `exemple.com/blog`) : les pages dont le chemin est ce dossier ou en dépend (`/blog`, `/blog/article`, `/blog?x=1`, mais pas `/blogger`), sur l'hôte et son « www. », en http comme en https.
- **URL** (`scopeValue` = adresse complète) : cette page exacte et ses variantes (http/https, « www. », barre finale ; avec ou sans paramètres si l'adresse suivie n'en contient pas), pas les pages en dessous.

**Casse et encodage.** Une seule règle, en mémoire (`matchesGscPage`, `matchesLandingPath`) comme en SQL : toute l'URL est comparée **sensible à la casse** (`GLOB`, jokers `*`, `?`, `[` neutralisés) ; le filtre met le schéma et l'hôte en minuscules, comme Search Console les renvoie, donc `/Blog/x` n'appartient pas au sous-dossier `exemple.com/blog` et un hôte stocké en majuscules n'est pas reconnu. Les classes `[hH]…` pour tolérer la casse de l'hôte rendaient les lectures en portée restreinte 1,6 à 1,9 fois plus lentes (12 mois : requêtes 2,5 s → 4,1 s) ; le préfixe littéral reste à +10 à 20 % du `LIKE` d'origine (requêtes 2,8 s, pages 1,4 s, pays 2,3 s, CTR 2,1 s). Le chemin du filtre est mis sous la forme encodée que renvoie Search Console (`canonicalPath` : UTF-8 en pourcentage, espace en `%20`, hexadécimal en majuscules, octets non réservés décodés, octets réservés comme `%2F` gardés) : `café`, `caf%C3%A9` et `caf%c3%a9` donnent la même portée. Les URL stockées doivent déjà être sous cette forme (c'est le cas chez Google).

En portée restreinte (SUBFOLDER, URL), `GscDay` n'a pas de page : les totaux et les séries viennent de `GscPageDay` filtré (à défaut `GscRow` filtrée). Ils n'incluent donc **pas les requêtes anonymisées** par Google, absentes de `GscRow` et rattachables à aucune page, alors que ceux d'une propriété entière (`GscDay`) les incluent. Les résultats portent l'indicateur `scopeRestricted` pour que l'interface le signale.

### Changement de propriété : purge des données

`updateSite` (`src/lib/seo/sites.ts`) compare la nouvelle valeur à l'actuelle, **après rognage** : une valeur identique (même avec des espaces) ne change rien ; vider le champ, ou le renseigner après l'avoir vidé, compte comme un changement. La mise à jour reste **immédiate** : une transaction courte met à jour le site, supprime les journaux `SeoSyncRun` de la source concernée et pose un **marqueur de purge**. Les gros tableaux sont ensuite vidés **par lots, hors transaction** (`src/lib/seo/purge.ts`) :

- `gscProperty` change → vidage de `GscRow`, `GscQueryDay`, `GscPageDay`, `GscCountryDay` et `GscDay` du site ;
- `ga4PropertyId` change → vidage de `Ga4DailyPage`.

Rien d'autre n'est touché (autres sources, autres sites, concurrents). **Marqueur** : une ligne `SeoSyncRun` avec `attempts = 0` (les vraies collectes ont `attempts >= 1`), `kind = BACKFILL`, `status = RUNNING`, un seul par (site, source). Tant qu'il existe, **aucun import ne démarre** pour ce site et cette source (`gate` et `requestGscSync` côté Search Console, saut du site côté GA4) : aucune donnée de la nouvelle propriété ne se mélange à l'ancienne. Toutes les lectures du journal ignorent les marqueurs (`REAL_RUNS = { attempts: { gt: 0 } }`, à appliquer à toute nouvelle lecture de `SeoSyncRun`). Un import de l'ancienne propriété encore en vol vérifie, dans sa transaction d'écriture, que son journal existe encore et qu'aucun marqueur n'existe : sinon il s'arrête proprement (`CollectCancelledError`, pas d'échec compté).

**Lots.** `DELETE … WHERE rowid IN (SELECT rowid … WHERE siteId = ? LIMIT n)` (SQL brut, tables d'une liste blanche), avec rendu de la main entre deux lots. better-sqlite3 est synchrone : un lot bloque la boucle d'événements le temps de son exécution. La taille `n` part de 500 lignes et s'adapte à la durée mesurée du lot (cible 150 ms, entre 50 et 5 000). Mesures sur 1,46 M de lignes `GscRow` (4,0 M de lignes avec les agrégats) : purge complète en 860 à 880 s ; boucle d'événements bloquée au plus 1,1 à 1,3 s par à-coup (médiane 16 ms, p99 0,8 à 1,0 s), avec des lots fixes de 2 000 comme avec la taille adaptative. Sur une base de 240 000 lignes, un lot de 2 000 lignes de `GscRow` dure environ 0,5 s et un lot de 500 environ 0,16 s : les à-coups restants à grande échelle ne viennent donc pas que de la taille du lot (points de contrôle du WAL, hypothèse non vérifiée). Le marqueur est retiré **en dernier** ; `heartbeatAt` est rafraîchi à chaque lot. `updateSite` lance la purge en tâche de fond dans le processus web ; si ce processus s'arrête, le worker la reprend quand le battement a plus de 2 minutes (`purgeTick` : au début de `seoTick` et toutes les 60 s). Un second changement pendant une purge ne crée pas de second marqueur : la purge en cours vide tout le site pour la source.

**Interface.** `SiteDetailDto.purging` (`{ gsc, ga4 }`, absent quand rien n'est en cours), `GscSyncState.purging` et `Ga4Status.purging`. L'écran Paramètres affiche l'encart « Suppression des anciennes données … en cours » (`PurgeNotice`) et se rafraîchit seul toutes les 5 s jusqu'à la fin ; la réponse de modification porte toujours `warnings`. Amélioration possible avec une migration de schéma : une colonne dédiée sur `Site` plutôt qu'une ligne `SeoSyncRun` détournée.

**Anciennes routes rattachées au Site.** `/api/analytics/[id]/keywords`, `/audits`, `/search` et `/search/keyword` retrouvent le domaine par `Site.umamiWebsiteId = id` (`resolveLegacySite`, `src/lib/seo-keywords.ts`), Umami en repli seulement ; un site archivé est refusé (400) pour toute écriture (mots-clés, analyses, lien de dépôt `PUT …/repo`, et délégation `POST /api/projects/[id]/runs` quand le dépôt est relié à un site archivé). `getKeywords` n'écrit plus rien : le domaine mémorisé des mots-clés est synchronisé à l'ajout, au lancement d'une analyse et au relevé du worker (`syncKeywordDomain`).

### Suivi des positions et des concurrents (DataForSEO)

Suivi des positions (F4) et des concurrents (F12). **DataForSEO a remplacé Serper** pour les relevés de positions : SERP Google organique en file standard, top 100, **mobile et ordinateur**, **une fois par semaine**, pour 500 mots-clés au plus par site. Trois migrations, sans suppression de donnée : `20261021090000_seo_positions`, `20261021120000_seo_positions_occupants` (une colonne `SeoRankCheck.featureHolders`, simple `ADD COLUMN`) et `20261021130000_seo_positions_conserver_mots_cles` (une suppression de site ne supprime plus ses mots-clés ni leurs relevés, voir ci-dessous). La première ajoute colonnes, tables et index, mais, comme toujours avec Prisma sur SQLite, l'ajout de la clé étrangère `seoSiteId` fait **recréer la table `SeoKeyword`** (`RedefineTables` : création de la nouvelle table, copie intégrale des lignes, suppression de l'ancienne, renommage) ; `SerpCheck` n'est pas touchée. Aucune donnée n'est perdue (testé), mais ce n'est pas un simple `ADD COLUMN` : sauvegardez la base avant le déploiement.

**Suppression d'un site : mots-clés et positions conservés (décision de l'utilisateur).** La troisième migration passe `SeoKeyword.seoSiteId` en `ON DELETE SET NULL` (et non plus `CASCADE`) et rend `SeoRankCheck.siteId` nullable, lui aussi en `SET NULL` ; `SeoRankCheck.keywordId` reste en cascade (seule la suppression du mot-clé lui-même emporte ses relevés, ce que l'application ne fait jamais). Supprimer un site laisse donc ses mots-clés et leurs relevés en **orphelins** (`seoSiteId` et `siteId` nuls), exclus de tous les écrans du site et comptés avec les mots-clés hérités. Si un site de même UUID Umami (ou de même `Site.id` pour un mot-clé créé sans Umami) est recréé, `adoptOrphans` les rattache de nouveau **et repointe aussi `SeoRankCheck.siteId`** ; le rapprochement se fait sur `SeoKeyword.siteId`, jamais sur le domaine (un site recréé sans Umami reçoit un nouvel `id` : ses anciens mots-clés ne reviennent pas tout seuls). La rétention (`rank-retention.ts`) réduit un relevé orphelin au top 20 (ses concurrents ne sont plus connus). Cette recréation de tables est testée sur base remplie (`rank-migration.integration.test.ts` : aucune ligne perdue, `foreign_key_check` vide).

**Modèle de données.** Choix : on **étend `SeoKeyword`** au lieu de créer un modèle parallèle (l'Agent SEO et les anciennes routes continuent de fonctionner ; `SerpCheck` reste en lecture pour les mots-clés hérités).

| Modèle | Rôle | Clés et index |
|---|---|---|
| `SeoKeyword` (colonnes ajoutées) | `seoSiteId` → `Site.id` (`SET NULL` : suppression du site = orphelin), `tags` (JSON d'étiquettes en minuscules), `locationCode` / `locationLabel` / `languageCode` (lieu propre au mot-clé, nul = lieu et langue du site), `placeKey` (clé de lieu non nulle : `locationCode`, ou 0 pour le lieu du site), `source` (`manual` / `csv` / `gsc` / `agent` / `serper`). `page` = page cible. | unique `[siteId, query, placeKey]` · unique `[seoSiteId, query, placeKey]` · `[seoSiteId, status]`. `siteId` (ancien) reste obligatoire : UUID Umami pour un mot-clé hérité, **`Site.id` pour un mot-clé créé sans Umami** (règle `siteId = umamiWebsiteId ?? id`). Une même requête peut être suivie dans plusieurs lieux (voir « Plusieurs lieux pour un même mot-clé » ci-dessous) |
| `SeoRankCheck` | `siteId` **nullable** (`SET NULL` : relevé orphelin). Un relevé par **mot-clé × appareil (`desktop` / `mobile`) × lieu (`locationCode`) × semaine (`weekStart` = lundi AAAA-MM-JJ)** : `position` (nul = non classé dans le top 100), `url`, `features` (éléments présents), `ownFeatures` (éléments occupés par le site), `featureHolders` (JSON `{ élément: [domaines] }`, 10 domaines au plus par élément, `{}` pour un relevé d'avant la colonne), `source` (`dataforseo` ou `serper` pour l'historique repris), `taskId`, `results` = top 100 compact (JSON `[[rang, domaine, url?], …]`, URL gardée pour le top 10 seulement ; **dernière colonne**, pour que les lectures qui ne la demandent pas ne la chargent pas) | unique `[keywordId, device, locationCode, weekStart]` · `[siteId, weekStart, device]` · index **couvrant** `[siteId, device, weekStart, keywordId, position]` (indicateurs sans toucher `results`) |
| `RankedPageChange` | Changement de la page classée par Google pour une série **mot-clé × appareil × lieu** entre deux relevés hebdomadaires (migration additive `20261214120000_ranked_page_change`). Champs : `motCleId`, `appareil`, `codeLieu`, `date` (lundi de la semaine du relevé où la nouvelle page apparaît), `pageAvant`, `pageApres`, `positionAvant`, `positionApres`. Alimentée à chaque relevé par `ranked-page-change.ts` (appelé depuis `rank-collect.ts`) ; aucune purge | clé unique naturelle : relancer un relevé n'ajoute aucun doublon |
| `SeoKeywordMetric` | cache par **requête × lieu × langue** : `volume`, `difficulty` (0-100), `intent`, `cpc` ($), `competition` (densité 0-1), `trend` (JSON, 12 volumes mensuels du plus ancien au plus récent), `collectedAt` | unique `[query, locationCode, languageCode]` · `[collectedAt]` |
| `DataForSeoSpend` | **une ligne par appel facturé** : `month` (AAAA-MM UTC), `createdAt`, `service`, `costUsd`, `taskId`. Contient aussi les **marqueurs `serp_pending`** (service « serp_pending », coût 0 : tâche DataForSEO en cours, voir « Collecte »), qui ne sont **jamais** une dépense | `[month]` · `[createdAt]`. Alimente le compteur mensuel |
| `SeoLabsCache` | cache Labs : `kind` (`domain_overview` / `ranked_keywords` pour la vue d'un domaine ; `gap_ranked_keywords` pour l'écart de mots-clés, qui lance **un appel `ranked_keywords` par domaine** — le site puis chaque concurrent, résultats naturels triés par volume — et fusionne les listes à la lecture), `target` (domaine normalisé, une ligne par domaine), lieu, langue, `payload` (JSON parsé), `itemCount`, `collectedAt`. Validité **30 jours** (`isLabsCacheFresh`) | unique `[kind, target, locationCode, languageCode]` · `[collectedAt]` |

**Reprise des données (dans la migration).** (a) Chaque `SeoKeyword` dont `siteId` = `Site.umamiWebsiteId` reçoit `seoSiteId` et `source = 'serper'` ; les mots-clés sans site correspondant restent à `seoSiteId` nul (« orphelins », lisibles par l'Agent, jamais supprimés). (b) Les `SerpCheck` des mots-clés rattachés sont copiés dans `SeoRankCheck` : appareil `desktop`, source `serper`, semaine = lundi de `checkedAt`, `locationCode` d'après le pays (`ci` 2384, `fr` 2250, `sn` 2686, `ma` 2504, `tn` 2788, `dz` 2012, `cm` 2120, `be` 2056, `ch` 2756, `ca` 2124, `us` 2840, `gb` 2826, `de` 2276, `es` 2724, `it` 2380, sinon 0 = inconnu), `results` converti au format compact, un seul relevé (le plus récent) par mot-clé et par semaine, JSON invalide toléré. Hors `SeoKeyword` (recréée avec toutes ses données, seules les nouvelles colonnes sont remplies : `seoSiteId` et `source`), les anciennes tables (`SerpCheck`) ne sont ni modifiées ni vidées. Testée par `src/lib/seo/rank-migration.integration.test.ts` (base neuve et reprise sur données héritées).

**Plusieurs lieux pour un même mot-clé (décision H70, migration `20261206090000_seo_mots_cles_lieux_multiples`).** Un site peut suivre la même requête dans plusieurs lieux (le pays du site et une ville, ou deux pays) : une ligne `SeoKeyword` par lieu, avec ses relevés, ses alertes et ses métriques. L'unicité passe de (site, requête) à (site, requête, `placeKey`), pour `siteId` comme pour `seoSiteId`. `placeKey` existe parce que SQLite tient deux NULL pour distincts dans un index unique : un index sur `locationCode` laisserait passer deux lignes « lieu du site ». Règles :
- **même lieu = même suivi** : le lieu effectif (lieu propre, sinon celui du site) décide ; « lieu du site » et « code du pays du site » sont un seul suivi, jamais relevé deux fois (`src/lib/seo/keyword-place-key.ts`) ;
- **chaque lieu compte comme un mot-clé** pour le plafond `MAX_SITE_KEYWORDS` et pour le coût ; l'ajout d'un lieu de plus est annoncé avant l'envoi et dans le rapport (« ajouté pour X ; il reste suivi pour Y ») ;
- quand un calcul ne veut qu'une ligne par requête, le choix est déterministe (`preferredRowByQuery` : suivie, puis lieu du site, puis la plus ancienne) ;
- la migration est écrite à la main, sans recréer la table (`ADD COLUMN`, remplissage, `DROP INDEX IF EXISTS`, `CREATE UNIQUE INDEX`) ; deux **déclencheurs SQLite** (`SeoKeyword_placeKey_after_insert`, `SeoKeyword_placeKey_after_update`) remettent `placeKey = COALESCE(locationCode, 0)` quand une écriture l'oublie (ancienne version de l'application, script). Prisma ne connaît pas ces déclencheurs (`migrate diff` ne les voit pas) : **une future migration qui recréerait la table `SeoKeyword` doit les recréer**. Testée par `src/lib/seo/lieux-multiples-migration.integration.test.ts`.

**Types partagés** : `src/lib/seo/rank-types.ts` (appareils, éléments de la page de résultats et libellés, intentions, tranches de position, `NOT_RANKED_POSITION = 100`, `MAX_HOLDERS_PER_FEATURE`, formats JSON `RankResult` / `FeatureHolders`, lignes décodées `RankCheck` / `KeywordMetric`, `SpendStatus`, catégories de l'écart de mots-clés, validité des caches, `SiteRankSummary` pour les blocs du tableau de bord, `weekStartOf`, décodeurs JSON tolérants). C'est le seul vocabulaire commun aux écrans et à la collecte.

**Client DataForSEO** (`src/lib/dataforseo/` : `client.ts`, `config.ts`, `transport.ts`, `serp-parse.ts`, `labs-parse.ts`, `spend.ts`, `spend-prisma.ts`, `domain.ts`, `locations.ts`, `errors.ts`, `util.ts` ; aucune dépendance, **aucun appel réel dans les tests** : le transport est injectable). Authentification Basic par `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` (variables d'environnement du serveur, lues à l'exécution, jamais journalisées ni citées dans une erreur) ; sans elles, `tryCreateDataForSeoClient` renvoie `null`, `createDataForSeoClient` lève `DataForSeoNotConfiguredError`, les écrans expliquent quoi faire et aucun relevé n'a lieu (`getSpendStatus` fonctionne quand même). API : `serp.postTasks` (lots de 100, file standard, profondeur 100, appareil, lieu, langue) puis `serp.listReady` puis `serp.getTask` (analyse typée : résultats organiques, éléments présents et domaines qui les occupent ; `findOwnRank`, `ownedFeatures`, `toRankResults`) ; `labs.domainRankOverview`, `labs.rankedKeywords`, `labs.domainIntersection` (2 à 6 domaines) ; `keywords.overview` ; `locations.list` (gratuit). **Métriques de mots-clés = Labs `keyword_overview`** (volume, difficulté, intention, CPC, densité, tendance) : `search_volume` de Keywords Data ne donne ni difficulté ni intention. Erreurs traduites en français sans identifiant (`DataForSeoApiError` avec `retryable`).

**Coûts et plafond.** Tarifs d'estimation (constantes de `config.ts`) : SERP standard 0,0006 $ par page de 10 résultats (top 100 = 0,006 $ la tâche), Labs 0,012 $ + 0,00012 $ par résultat (`estimateLabsCost`). **Plafond mensuel : 50 $ (`DATAFORSEO_MONTHLY_CAP_USD`, paramètre `monthlyCapUsd` du client), global à tous les sites**, tout compris (positions, mots-clés, concurrents). AVANT chaque appel facturé, le client estime le coût : si dépense du mois + estimation dépasse le plafond, il lève `DataForSeoCapReachedError` sans rien envoyer ; un lot `task_post` trop gros est réduit au nombre de tâches qui tiennent (`notPosted`, `capReached`). Après chaque appel, le coût **réel** de la réponse est enregistré (`DataForSeoSpend` via `createPrismaSpendLedger`, une ligne par tâche pour `task_post`). Les appels gratuits (`tasks_ready`, `task_get`, lieux) ne sont ni comptés ni bloqués. Le mois est en UTC. Au-delà du plafond, tout est **en pause** jusqu'au mois suivant.

#### Collecte (worker)

Fichiers : `src/lib/seo/rank-collect.ts` (protocole, état), `rank-collect-logic.ts` (pur : combinaisons, étiquettes, lecture des relevés), `rank-place.ts` (lieu d'un mot-clé), `keyword-metrics.ts` (métriques), `rank-retention.ts`, `rank-cost.ts`, `site-keywords.ts` (ajout, retrait, import Search Console, rattachement des orphelins), `keyword-import.ts` (lecture pure des CSV/TXT), `rank-keywords-import.ts` (côté navigateur) et `rank-keyword-admin.ts` (gestion). Le worker (`src/worker/index.ts`) lance `rankTick` toutes les 10 minutes (récupère les tâches prêtes, gratuit, puis envoie celles de la semaine en cours qui manquent), `metricsTick` toutes les 6 h (une métrique n'est rafraîchie qu'une fois par mois, par lots de 700) et `retentionTick` une fois par jour ; `orphansCheck` rattache au démarrage les mots-clés hérités.

- **Une seule collecte par mot-clé, appareil, lieu et semaine** (l'unicité du relevé la garantit : un relevé existant se remplace, ne se double pas). Un mot-clé dont le pays est inconnu n'a pas de lieu : il n'est pas relevé (compté dans `skippedNoLocation`).
- **File standard seulement.** Les tâches SERP sont postées avec `priority: 1` (`SERP_STANDARD_PRIORITY`) ; la valeur 2 est la file prioritaire, facturée le double et hors des estimations du plafond. Un test l'interdit.
- **Tâches en cours : marqueurs `serp_pending`.** Avant l'envoi d'un paquet, un marqueur (ligne `DataForSeoSpend`, service « serp_pending », coût 0, `taskId` = étiquette du relevé, de la forme `acc:<mot-clé>:<d|m>:<lieu>:<semaine>`) est écrit ; il est retiré quand le relevé est écrit ou la tâche refusée. Tant qu'un marqueur ou un relevé existe pour une combinaison, elle n'est pas replanifiée : une tâche postée (donc facturée) n'est ni perdue ni payée deux fois. Un marqueur de plus de 24 h est considéré perdu. `SeoRankCheck` ne contient jamais de ligne « en attente ». **Tout affichage de lignes ou de ventilation de dépenses exclut ces marqueurs** (`PENDING_SERVICE_NAME` dans `spend-summary-core.ts`).
- **Résultat partiel de `postTasks`.** Les tâches portent toujours un `tag`. Si une requête échoue après des envois déjà facturés, `postTasks` ne lève pas : il renvoie les tâches créées (`posted`), celles dont la création est incertaine (`uncertain` : retrouvées par `serp.listReady()` grâce au tag avant tout renvoi), celles non envoyées (`notPosted`) et `interruption`. Il ne lève que si rien n'a été envoyé ou si le plafond est atteint d'emblée. Après un refus individuel, la combinaison n'est pas redemandée avant 6 h (dans ce processus).
- **Rétention** (`rank-retention.ts`). `results` est le plus gros champ (environ 3 Ko par relevé ; à 500 mots-clés, deux appareils et 52 semaines, environ 160 Mo par site et par an sans réduction). Le top 100 complet est gardé pour les **2 dernières semaines** (courante et précédente) ; au-delà, par `UPDATE` de `results` seulement, il est réduit au **top 20 plus les entrées des domaines des concurrents suivis** (`SiteCompetitor`), quel que soit leur rang. **Aucune ligne n'est supprimée** : `position`, `url`, `features`, `ownFeatures` et `featureHolders` (petit, conservé tel quel) restent. Les calculs de plus de 2 semaines ne peuvent donc compter que sur ces entrées.
- **États de collecte** (`getCollectionStatus`) : `not_configured` (pas d'identifiants), `paused` (plafond atteint), `no_keywords`, `collecting` (des tâches sont en cours), `up_to_date` ; avec relevés attendus / reçus / en cours de la semaine et date du dernier relevé.

#### Positions

Écrans `/seo/[siteId]/positions/**` : Paysage, Vue d'ensemble, Pages, Cannibalisation, Éléments SERP. Lectures : `rank-queries.ts` ; calculs : `rank-metrics.ts` / `rank-metrics-core.ts` / `rank-metrics-types.ts` (visibilité, trafic estimé, position moyenne, répartition, gains et pertes, variations 7/30/90 jours, cannibalisation), `rank-filters.ts`, `rank-settings.ts`, `rank-demo-data.ts` ; interface dans `src/components/seo/positions/**` (un dossier par sous-onglet, avec une `logic.ts` pure et testée) et `src/components/seo/rank/**` (réglages, bandeaux d'état, cellules communes). `SiteRankSummary` alimente les blocs du tableau de bord (`src/components/seo/dashboard/**`). Les lectures de masse excluent `results`.

- **Courbe de CTR unique** : `src/lib/seo/rank-ctr.ts` est la seule source de l'application (indicateurs, part de voix, écran Concurrents, et `ctrOf` / `visibility` de `src/lib/serp.ts` pour l'Agent SEO : `ctrAt`, sans tableau propre). C'est une estimation de marché, pas une mesure du site.
- **Part de voix** (`src/lib/seo/rank-share-of-voice.ts`, pur) : part des **clics estimés** du site parmi le site **et** les concurrents suivis, pour la semaine affichée. Clics d'un domaine = Σ volume × CTR(position) sur les mots-clés suivis ; part de voix = clics du site ÷ (clics du site + clics de chaque concurrent suivi) × 100. La position d'un concurrent est son meilleur rang dans `results` (sous-domaines compris) ; absent du relevé = 0 clic. **Sans concurrent suivi, l'indicateur est masqué** (une invitation propose d'en suivre un). `results` n'est lu (`loadCompetitorRanks`) que pour les semaines affichées et seulement quand il y a des concurrents suivis. Cette formule remplace l'ancienne formule fermée.
- **Occupants des éléments de la page de résultats.** La collecte écrit `SeoRankCheck.featureHolders` (JSON `{ élément: [domaines] }`, 10 domaines au plus par élément, minuscules, sans `www.`). Helper pur : `src/lib/seo/rank-feature-holders.ts`. Règle d'affichage : relevé **ancien** (`featureHolders` vaut `{}` alors que `features` n'est pas vide) = donnée absente, afficher « n/d » ; relevé **récent** (`featureHolders` non vide) où un élément présent n'a pas d'occupant = « non identifié ». Un relevé récent dont aucun élément n'a de domaine est indiscernable d'un ancien : il est traité comme donnée absente (choix prudent). Affichage : Positions › Éléments SERP (`holders.tsx`) et comparaison de l'écran Concurrents.
- **Gestion des mots-clés** (Vue d'ensemble, `rank-keyword-admin.ts`) : le retrait d'un mot-clé (`DELETE`) le passe en `REJECTED` et garde l'historique de ses relevés ; ces mots-clés **retirés du suivi** sont distingués des **propositions refusées de l'Agent** (source `agent`, jamais relevées) et se remettent en suivi par « Suivre à nouveau ». Les mots-clés orphelins se rattachent depuis le même écran.

#### Concurrents

Écran `/seo/[siteId]/concurrents` : comparaison, découverte, vue d'un domaine, variations, écart de mots-clés. Calculs : `src/lib/seo/competitors-rank.ts` (comparaison et découverte, tirées du même relevé : sans coût), `competitors-labs.ts` (Labs : vue d'un domaine, variations, écart ; **écrit `SeoLabsCache`**, validité 30 jours), `competitors-gap.ts`, `competitors-data.ts`, `competitors-schemas.ts`, `competitors-types.ts` ; interface dans `src/components/seo/concurrents/**`. Une analyse Labs n'est lancée que par un clic explicite (POST) ; les lectures (GET) ne lancent jamais d'appel facturé et affichent le cache et l'estimation. Les comparaisons de plus de 2 semaines ne s'appuient que sur les entrées conservées par la rétention.

- **Raisons du vide** (onglets Comparaison, Découverte, Variations) : `rankingsEmptyKind` (`src/components/seo/concurrents/empty-logic.ts`, pur) distingue aucun mot-clé suivi (renvoi vers Positions → Vue d'ensemble, bloc « Gérer les mots-clés »), relevé en attente (N mots-clés suivis, premier relevé en cours de collecte, sans bouton), DataForSEO non configuré, site archivé, et pas de relevé pour l'appareil. `CompetitorsContext` porte `trackedKeywords` et `archived` (une requête `count` en plus). Relevés présents mais aucun concurrent suivi : bandeau vers Paramètres → Concurrents et l'onglet Découverte.

- **Écart de mots-clés** : le site et **5 concurrents au plus = 6 domaines** (`MAX_GAP_DOMAINS` dans `competitors-types.ts`), rangés en **six catégories** (partagés, manquants, faibles, forts, inexploités, uniques). Dans notre modèle de coût (`estimateLabsCost`), le coût Labs ne dépend pas du nombre de cibles, mais du nombre de résultats demandés.

#### Compteur de dépense

Fichiers : `src/lib/seo/spend-summary.ts` (lecture) et `spend-summary-core.ts` (calculs purs), `rank-cost.ts` (estimation) ; interface dans `src/components/seo/spend/**`. Il montre la dépense du mois, le **plafond de 50 $ par mois (global à tous les sites)**, le niveau d'alerte (avertissement dès 80 %, « plafond atteint » à 100 % : les relevés sont alors **en pause**), l'état de la collecte et la ventilation par service (marqueurs `serp_pending` exclus). Le **coût prévisionnel mensuel** vaut mots-clés suivis × appareils × 4,33 semaines × 0,006 $ + coût des métriques : c'est une **estimation, pas une facturation**, et les analyses de concurrents (Labs, à la demande) n'y sont **pas** comptées. Il est visible dans **Paramètres du site**, section « Relevés de positions (DataForSEO) » (ancre `#releves`), et en résumé sur la page **Projets** (`/seo`). Il n'expose jamais la valeur des identifiants.

#### Routes d'API du suivi des positions

| Route | Rôle |
|---|---|
| `GET /api/seo/:siteId/mots-cles` (`?status=&tag=&q=`) | liste des mots-clés avec métriques, dernière position et compteurs |
| `POST /api/seo/:siteId/mots-cles` | ajout : `{query, …}` pour un mot-clé ou `{items: [...]}` pour plusieurs ; renvoie le rapport d'ajout (201) |
| `POST …/mots-cles/import` | import `{content, filename?, tags?}` : le fichier CSV/TXT est analysé **côté serveur** (1 Mo et 5 000 lignes au plus) |
| `POST …/mots-cles/import-search-console` | `{days?, limit?, minImpressions?, tags?}` (corps facultatif ; défauts 90 jours, 50 mots-clés, 10 affichages minimum) |
| `PATCH` / `DELETE …/mots-cles/:keywordId` | modification (statut, étiquettes, page cible, lieu, langue) ; `DELETE` = retrait du suivi : statut `REJECTED`, historique conservé |
| `POST …/mots-cles/rattacher` | rattache au site les mots-clés hérités qu'il peut reprendre (`adoptOrphans`) |
| `GET …/mots-cles/collecte` | `{status, estimate, spend}` : état de la collecte, coût prévisionnel (tous sites, part par site), compteur de dépense |
| `GET /api/seo/mots-cles-orphelins` | mots-clés sans site rattaché (tous sites) |
| `GET` / `POST /api/seo/:siteId/concurrents/domaine` | vue d'un domaine : GET lit cache et estimation (`?domaine=`) ; POST `{domaine, actualiser?}` lance l'analyse si le cache n'est plus valide |
| `GET` / `POST /api/seo/:siteId/concurrents/ecart` | écart de mots-clés : GET `?concurrents=a.com,b.com&limite=500` (cache et estimation) ; POST `{concurrents, limite, actualiser?}` |
| `GET` / `POST /api/seo/sites/:siteId/concurrents`, `DELETE …/:competitorId` | concurrents suivis du site (10 au plus) |

Les routes `mots-cles` et `concurrents` sont sous `src/app/api/seo/[siteId]/`, celles des concurrents suivis sous `src/app/api/seo/sites/[siteId]/`. Les ajouts de mots-clés et les appels payants refusent un site archivé.

#### Reprise de l'ancien dispositif

Le stub `src/lib/serper.ts` et `isDue` sont supprimés ; `adoptOrphans` (mots-clés et relevés) est appelé aussi à la création d'un site, à l'import Umami (sites créés ou liés) et au changement de site Umami (jamais au changement de domaine : le rapprochement se fait sur `SeoKeyword.siteId`), en plus du passage du worker au démarrage ; la collecte écrit le relevé payé d'un mot-clé orphelin avec `siteId` nul au lieu de le jeter ; le panneau des orphelins de Positions affiche d'abord ce que CE site peut reprendre, puis le total global ; la documentation ne cite plus Serper que pour décrire l'historique repris.

Les hypothèses de format de l'API DataForSEO sont à confirmer au premier appel réel ; la table des codes de lieu (`COUNTRY_LOCATION_CODES`) se vérifie avec `locations.list`.

### Audit technique et vitesse

Audit technique d'un site (score de santé, problèmes, explorateur de pages, rapports thématiques, comparaison d'audits) et mesure de la vitesse (Core Web Vitals), sur le modèle de Site Audit de Semrush et d'Ahrefs. Le robot d'exploration est interne (aucun service payant) ; la vitesse vient de l'API gratuite PageSpeed Insights. Le worker (`src/worker/index.ts`) planifie, explore et évalue ; le serveur web lit, règle et lance un audit à la demande.

#### Modèle de données

Tout est rattaché à `Site` en cascade : supprimer un site supprime ses données d'audit (contrairement aux mots-clés, conservés). Deux migrations additives : `20261021165833_seo_audit` (8 tables, aucun `ALTER` ni `DROP`) et `20261021210000_seo_audit_reevaluation` (une colonne nullable `SiteAudit.reevaluateRequestedAt`, un seul `ALTER TABLE ... ADD COLUMN`).

| Modèle | Rôle |
|---|---|
| `SiteAuditSettings` | Une ligne par site (créée à la demande, valeurs par défaut en base) : fréquence (`DAILY` par défaut, `WEEKLY`, `MANUAL`), `hour` (**2**, fuseau Africa/Abidjan = UTC+0) et `minute`, `weekday` (1 lundi … 7 dimanche), robot `MOBILE`/`DESKTOP`, `requestsPerSecond` (2), `maxPages` (**5 000**, maximum 10 000), `renderJs` (désactivé), sources (site, sitemap, liste d'URL), règles d'inclusion/exclusion et paramètres d'URL à supprimer (listes JSON), `httpCredentials` (`encryptJson({ utilisateur, motDePasse })`, AES-256-GCM de `src/lib/crypto.ts` ; jamais renvoyé aux écrans), `respectRobots` (activé), `speedPages` (JSON ; vide = accueil + les 20 pages les plus visitées de Search Console) |
| `SiteAudit` | Une exécution : `status` (`QUEUED` → `RUNNING` → `SUCCESS` / `FAILED` / `CANCELED`), `trigger` (`SCHEDULED` / `MANUAL`), dates, `heartbeatAt` (battement de vie, comme `SeoSyncRun`), `pagesDiscovered` / `pagesCrawled`, compteurs `errorCount` / `warningCount` / `noticeCount`, `healthScore`, `settingsSnapshot` (réglages utilisés), `siteFacts` (JSON d'`AuditSiteFacts` : robots.txt, sitemaps, HTTPS, certificat, plus les faits d'exploration `crawl.*` ; jamais d'identifiants), `error` (français, sans secret), `detailsPurgedAt` (audit ancien réduit au score et aux compteurs), `reevaluateRequestedAt` (demande de réévaluation des contrôles, traitée par le worker) |
| `AuditPage` | Une ligne par **URL et par audit** (unique `[auditId, url]`) : code HTTP, chaîne de redirection, profondeur, temps, poids HTML/CSS/JS/images, balises (titre, description, H1, canonique, robots, hreflang, `lang`), liens (sortants internes/externes/cassés, entrants), images sans alt, types de données structurées (+ `schemaInvalidCount`), contenu mixte, présence dans le sitemap, `linkRank`, mots, `contentHash`, rendu JS ou non, erreur de récupération. Dix index, tous préfixés par `auditId`, calqués sur les filtres de l'explorateur |
| `AuditLink` | Lien source → cible (interne/externe, `nofollow`, ancre courte, code HTTP de la cible rempli en fin d'exploration). **Nécessaire** : pages orphelines, liens cassés et leurs pages sources, LinkRank. Supprimés avec les audits au-delà des 10 derniers |
| `AuditIssue` | Audit × contrôle × page (`pageId` nul = problème de site). `checkId` sans clé étrangère : identifiant du catalogue, ou `custom:<id>` pour un contrôle personnalisé. `severity` = niveau effectif au moment de l'audit |
| `SiteCheckOverride` | Surcharge par site d'un contrôle du catalogue : activé ou non, niveau (nul = niveau par défaut). Unique `[siteId, checkId]` |
| `SiteCustomCheck` | Contrôle personnalisé = filtre enregistré de l'explorateur (JSON, voir `types-filter.ts`), avec nom, niveau, rapport d'accueil |
| `PageSpeedMeasure` | Au plus une mesure par site × URL × appareil × **jour** (`date` AAAA-MM-JJ) : champ CrUX (LCP, INP, CLS, portée URL/origine), laboratoire (note, LCP, CLS, TBT), recommandations (JSON), erreur |

**Index des clés étrangères enfants.** Chaque clé étrangère qui subit une cascade ou un `SetNull` a un index dont elle est la première colonne : `AuditLink.toPageId` et `AuditIssue.pageId` (suppression d'une page), `PageSpeedMeasure.auditId` (suppression d'un audit) ; `AuditLink.fromPageId` est couvert par l'unique `[fromPageId, toUrl]` et `auditId` par les composites. Sans eux, supprimer des pages devient quadratique (19 s contre moins de 2 s pour 2 000 pages et 100 000 liens) ; un test de non-régression le vérifie.

**Rétention** : les 10 derniers audits réussis de chaque site gardent leur détail, mais les `AuditLink` ne sont gardés que pour les 3 derniers audits `SUCCESS` (les liens d'un audit dont `reevaluateRequestedAt` est non nul sont épargnés jusqu'à la fin du recalcul). Les plus anciens perdent leurs `AuditPage`, `AuditLink` et `AuditIssue` mais gardent la ligne `SiteAudit` (score, compteurs, faits du site), `detailsPurgedAt` renseigné. Un audit échoué ou annulé depuis plus de 7 jours perd aussi son détail. Les mesures PageSpeed ne sont pas touchées. La purge (`retention.ts`) supprime **les liens et les problèmes avant les pages**, par lots de 1 000, et ne pose `detailsPurgedAt` qu'à la fin : une purge interrompue est reprise au passage suivant. Ordre de grandeur : environ 360 octets par lien enregistré ; au réglage par défaut (5 000 pages), compter de l'ordre de 0,8 Go par site pour les liens des 3 audits conservés, davantage pour 10 000 pages ou des pages à très gros menus.

#### Catalogue et contrats partagés (`src/lib/seo/audit/`)

- `checks-catalog.ts` : 116 contrôles (26 Erreurs, 58 Avertissements, 32 Remarques) répartis sur les huit rapports (Exploration, Robots.txt, HTTPS, International, Performance, Maillage interne, Contenu et balises, Balisage). Chaque contrôle : identifiant **stable** (stocké en base, un test fige la liste), rapport, niveau par défaut, libellé / explication / correction en français, portée (`page` ou `site`), seuils par défaut (`params`) et données nécessaires (`needs`). Un commentaire `// verifiable :` dit ce que la logique compare.
- **Contrôles informatifs** (`informational: true` : `response-fast`, `response-correct`, `schema-types-detected`) : ils servent aux répartitions d'un rapport (tranches de temps de réponse, types de données détectés). Ils ne créent **aucun `AuditIssue` comptée** et n'entrent ni dans les compteurs, ni dans le score, ni dans le top 10 des problèmes. `isInformational(id)` et `reportableChecks()` les distinguent ; `response-slow` reste un vrai problème.
- `types.ts` : `AuditPageData` (forme d'une page produite par le robot, 1-1 avec `AuditPage`, listes déjà décodées), `AuditLinkData`, `AuditIssueData`, `AuditRunSummary`, `AuditSiteFacts`, niveaux et rapports avec leurs libellés, `computeHealthScore` (pages internes explorées sans problème de niveau Erreur ÷ pages internes explorées × 100 ; `null` sans page explorée ; jamais 100 tant qu'une page est en erreur) et `healthBand` (faible 0-30, moyen 31-70, bon 71-90, excellent 91-100).
- `types-filter.ts` : filtres ET/OU de l'explorateur (arbre de conditions, 3 niveaux de groupes et 20 conditions au plus, champs filtrables, validation `parsePageFilter`), partagé entre les contrôles personnalisés, l'explorateur et les écrans.
- `types-settings.ts` : `AuditSettingsDto`, `DEFAULT_AUDIT_SETTINGS`, bornes (`MAX_AUDIT_PAGES` 10 000, `MAX_SPEED_PAGES` 20, `MAX_REQUESTS_PER_SECOND` 5), schéma zod de mise à jour, `auditStartOffsetMinutes(siteId)` (décalage déterministe de 0 à 59 minutes après l'heure choisie, pour échelonner les sites).
- `types-speed.ts` : contrat de lecture PageSpeed (`PageSpeedReading`, `SpeedOverview`), seuils Core Web Vitals et `rateVital`.

**Valeurs par défaut** (toutes modifiables par site) : 5 000 pages par audit (maximum 10 000) ; audit quotidien vers 2 h (Africa/Abidjan), sites échelonnés ; PageSpeed sur l'accueil + 20 pages les plus visitées, mobile et ordinateur (≈ 42 mesures par site et par jour) ; robot à 2 requêtes par seconde.

#### Cycle de vie d'un audit

1. **Planification** (`schedule.ts`, logique pure ; `job-tick.ts`) : le minuteur `auditScheduleTick` du worker passe toutes les 5 minutes. `scheduleAudits` clôt en `FAILED` (« Audit interrompu ») les audits sans battement de vie depuis 30 minutes, puis met en file un audit programmé pour chaque site non archivé dont l'heure est passée (`isAuditDue` : quotidien rattrapé tant que l'instant prévu n'est pas honoré, hebdomadaire rattrapé 2 jours au plus, manuel jamais ; pas de second audit le même jour local ; deux reprises « interrompu » au plus par jour). Un audit manuel part de `POST .../audit/runs` (`enqueueAudit`, `job-queue.ts`).
2. **File** (`job-queue.ts`) : un seul audit à la fois. `enqueueAudit` refuse avec un code stable (409 `AUDIT_ALREADY_RUNNING` ou `SITE_ARCHIVED`, 400 si le rendu JavaScript est demandé mais Chromium absent). Le minuteur `auditRunTick` traite la file toutes les 30 secondes et au démarrage (`runAuditQueue`) ; à l'arrêt du worker, l'audit en cours est marqué interrompu (`interruptRunningAudit`) puis relancé à son échéance.
3. **Job** (`job-run.ts`, `runAudit`) : charge les réglages et déchiffre les identifiants (en mémoire seulement : jamais dans un journal, un message, `settingsSnapshot` ni `siteFacts`), fige les réglages utilisés, prépare les récupérateurs (site, site sans identifiants, liens externes) et, si le rendu JavaScript est actif, Chromium. Un battement de vie est écrit pendant tout le job. Tout passage en échec est conditionnel à `RUNNING` : un audit annulé ou terminé n'est jamais écrasé. Une erreur devient un message français sans secret.
4. **Exploration** (`crawl.ts`, `crawl-url.ts`, `crawl-html.ts`, `crawl-facts*.ts`, `crawl-external.ts`, `robots.ts`, `sitemap.ts`, `persist.ts`) : une requête à la fois, espacée d'au moins `1000 / requestsPerSecond` ms (et du `Crawl-delay` de robots.txt s'il est plus grand). Les faits du site sont collectés d'abord (robots.txt, sitemaps, HTTPS, certificat), puis l'exploration suit les sources choisies (liens, sitemap, liste d'URL) et les règles d'inclusion/exclusion. Mémoire bornée : adresses vues, file et lot en cours (50 pages), les pages partent au magasin au fur et à mesure. Plafonds techniques : 1 000 liens internes et 100 liens externes retenus par page (compteurs exacts), 3 h d'exploration au plus, HTML coupé à 5 Mo (page comptée dans `crawl.truncatedPages`), 15 s par requête, 10 redirections, 50 000 adresses de sitemap, 200 sondes de liens externes. Une erreur de récupération devient la ligne de la page (`fetchError`) et ne fait jamais échouer l'audit.
5. **Rendu JavaScript** (`render.ts`, `render-proxy.ts`, `render-path.ts`, facultatif) : rendu des pages avec Chromium sans tête (voir « Chromium et rendu JavaScript »).
6. **Finalisation** (`checks-run.ts`, `finalizeAudit`) : calcule le LinkRank (`linkrank.ts`), évalue les contrôles effectifs du site (catalogue + surcharges) et les contrôles personnalisés actifs en mémoire, puis écrit tout en **une seule transaction** (problèmes, LinkRank, compteurs, score, statut `SUCCESS`) : un échec ne laisse ni audit réussi ni problèmes partiels. La logique des contrôles est dans `checks-logic-*.ts` (`-registry` relie chaque contrôle à sa fonction ; `-pages-a`, `-pages-b`, `-pages-c` pour les contrôles de page, `-site` et `-robots` pour ceux du site, `-data` pour les lectures groupées).
7. **Score** (`score.ts`) : les compteurs comptent des **occurrences** (une ligne `AuditIssue` = 1, problèmes de site et contrôles personnalisés compris, contrôles informatifs exclus) ; le score ne porte que sur les problèmes de page, hors pages bloquées par robots.txt, et vaut `null` sans page explorée : les écrans affichent « — », jamais 0. La lecture pour les écrans est dans `score-issues.ts` (problèmes, top, pages d'un problème, compteurs par rapport, répartitions). `linksTruncated` signale que le robot a plafonné les liens de certaines pages : les contrôles de liens sont alors à lire avec prudence.
8. **Rétention** (`retention.ts`, `applyRetention`) : juste après la finalisation, sans jamais bloquer l'audit (voir « Modèle de données »).
9. **Vitesse** (`speed-run.ts`, `runSpeedMeasures`) : la série part ensuite dans une file propre au worker, sans retenir la file des audits ; quand elle écrit des mesures, elle demande une réévaluation pour que les contrôles `pagespeed-*` les voient (voir « Vitesse PageSpeed » et « Moteur de contrôles »).

La réévaluation des contrôles après un changement de réglage est faite par le worker : voir « Moteur de contrôles, réévaluation et lecture ».

#### Vitesse PageSpeed (`src/lib/seo/speed/`)

- `pagespeed-client.ts` : client de l'API PageSpeed Insights v5, un appel à la fois avec une pause entre deux appels, quelques nouvelles tentatives sur 429/5xx/erreur réseau (en respectant `Retry-After`), arrêt de la série si le quota est dépassé. La clé d'API vient de la variable d'environnement `PAGESPEED_API_KEY` (facultative, mais le quota sans clé est faible) ; elle voyage dans l'en-tête `X-Goog-Api-Key` (jamais dans l'adresse), n'apparaît dans aucun message, journal ni réponse, et les écrans reçoivent seulement « clé configurée ou non ».
- `pages.ts` : l'accueil est toujours la première page ; ensuite les pages choisies dans les réglages (`speedPages`) ou, à défaut, les plus visitées sur 28 jours d'après Search Console (hors fichiers, dans la portée du site), 21 adresses au plus.
- `measure.ts` : une mesure par page × appareil (mobile puis ordinateur) × jour ; les mesures du jour déjà réussies sont sautées (sauf `force`) ; une page en échec n'arrête pas les autres ; une série à la fois par site et par processus, bornée à 45 minutes. `requestSpeedMeasure` sert le bouton de mesure à la demande (toute la série ou une seule page ; « forcer » est limité à 10 par jour et par site).
- `parse.ts`, `rows.ts`, `recommendations-fr.ts` : lecture de la réponse (champ CrUX, laboratoire Lighthouse) et recommandations traduites en français. `read.ts` et `read-types.ts` : synthèse, historique d'une page, détail d'une mesure et bloc compact du tableau de bord (`getHomeSpeedCompactBatch`, en nombre fixe de requêtes).

#### Moteur de contrôles, réévaluation et lecture

- **Évaluation** (`src/lib/seo/audit/checks-logic-*.ts`, `checks-run.ts`) : 116 contrôles en fonctions pures (page ou site), alimentés par des chargeurs SQL (pages lues par lots de 1 000 ; faits de liens calculés en une seule passe sur `AuditLink`, par lots de 50 000 lignes ; doublons de titre, de description, de H1 et de contenu par un `groupBy` sur tout l'audit ; cibles canonical/hreflang retrouvées par paquets ; mesures PageSpeed). `finalizeAudit` et `reevaluateAudit` calculent TOUT en mémoire (LinkRank, problèmes, compteurs, score) puis écrivent en une seule `$transaction` sous forme de tableau : jamais de lecture d'un jeu partiel, un échec laisse l'ancien état. Un audit qui n'est plus `RUNNING` n'est jamais écrasé par `finalizeAudit`. Les compteurs comptent des occurrences (une ligne `AuditIssue` par page et par contrôle). Le calcul rend la main à la boucle d'événements entre les lots.
- **Réévaluation par le worker.** Une modification de contrôle (activation, niveau, contrôle personnalisé) est enregistrée par la route, qui pose `SiteAudit.reevaluateRequestedAt` sur le dernier audit lisible puis répond **202** `{ …, recalculating: true }` sans aucun calcul. Le minuteur `auditReevaluateTick` du worker (15 s) prend les audits `SUCCESS` dont la colonne n'est pas nulle, exécute `reevaluateAudit`, puis remet la colonne à nul seulement si sa valeur n'a pas changé : une demande arrivée pendant le calcul relance un calcul au tick suivant (regroupement des demandes). Audit purgé ou non terminé : colonne remise à nul et une ligne de journal sans détail. Erreur transitoire du moteur : la demande est conservée et reprise au tick suivant ; au 3e échec consécutif (compteur en mémoire du worker, par audit) elle est abandonnée avec une ligne claire. `recalculating` vaut `reevaluateRequestedAt != null` dans les lectures `issues`, `top` et `rapports`. Le bandeau « Recalcul en cours » (`RecalcWatcher`, prop facultative `auditId` pour suivre l'audit affiché) interroge toutes les 5 s la route légère `GET .../audit/recalcul`, qui s'appuie sur `readRecalculating(siteId, auditId?)` (`src/lib/seo/audit/recalc-state.ts`, une seule lecture de `reevaluateRequestedAt`). Il apparaît sur la Vue d'ensemble, Problèmes, Rapports et Comparaison (audit « vers » affiché) ; pas sur l'Explorateur, qui ne lit jamais les problèmes. Au bout de 3 minutes, il renvoie au programme d'arrière-plan (« vérifiez que le worker tourne »).
Une mesure de vitesse à la demande qui a écrit au moins une mesure sans erreur demande aussi la réévaluation du dernier audit `SUCCESS` non purgé du site (`requestReevaluationForLatestAudit`, `src/lib/seo/audit/speed-reevaluate.ts`), pour que les contrôles `pagespeed-*` voient la mesure.
- **Page orpheline** (définition unique, moteur et statistiques du robot) : page HTML lue, présente au sitemap, de `depth` nul (jamais atteinte par un lien pendant l'exploration). Si la source « site » (suivre les liens) est désactivée dans les réglages de l'audit, aucune page n'est atteinte par un lien : le contrôle `page-orphan` reste muet et la statistique `orphanPages` du robot vaut 0.
- **Fin de job et file.** Chromium est fermé juste après l'exploration. Un audit est terminé (`SUCCESS`) dès la finalisation et la rétention ; la série PageSpeed (jusqu'à 45 min, **non annulable** : elle s'arrête par sa borne de 45 min, ou si le site est supprimé ou archivé, revérifié toutes les 10 mesures) part ensuite dans une file de série unique au niveau du worker (au plus une série à la fois), sans retenir la file des audits : l'audit suivant peut démarrer avant elle. Quand elle a écrit au moins une mesure, elle pose `reevaluateRequestedAt` pour que les contrôles `pagespeed-*` voient les mesures du jour. À l'arrêt du worker, les séries en attente sont abandonnées.
- **Budget de temps.** L'exploration d'un audit s'arrête proprement au bout de 3 h (`CRAWL_TIME_BUDGET_MS`) : l'audit est finalisé sur les pages déjà explorées (SUCCESS partiel), avec les faits `crawl.stoppedByTimeBudget`, `crawl.pagesNotCrawled` et, si le Crawl-delay rend l'exploration complète impossible, `crawl.crawlDelayIncompatible`. Ces faits sont relus par `extractPartialAudit` (`overview-logic.ts`, fonction pure) et affichés par le bandeau d'avertissement « Audit partiel : exploration arrêtée après 3 h ; N pages connues n'ont pas été explorées » (`partial-audit-banner.tsx`) dans la Vue d'ensemble, près du bandeau `linksTruncated`, et en tête de la synthèse imprimable ; le message `crawlDelayIncompatible` s'affiche tel quel. Le bandeau exige `stoppedByTimeBudget` ou un message Crawl-delay.
- **Sécurité des entrées.** Les règles d'inclusion et d'exclusion d'URL sont comparées par un motif en temps linéaire (`glob-match.ts`, plus de regex dynamique) ; les corps de requête des routes d'écriture sont lus en flux avec un plafond d'octets (`readBoundedJson`).
- **`linksTruncated`** : le robot enregistre au plus 1 000 liens internes et 100 liens externes par page (les compteurs `internalLinksOut` / `externalLinksOut` restent exacts). Quand une page a plus de liens internes que d'enregistrés, `linksTruncated` est vrai pour l'audit : `page-one-inlink` et `linkrank-very-low` restent muets et l'indicateur est exposé dans la lecture des problèmes pour que l'écran l'explique.

#### Réglages par site

`GET` et `PATCH .../audit/settings` (`schedule-settings.ts`) : mise à jour partielle validée (400 avec le premier message français). `credentials` : un objet remplace (chiffré), `null` efface, absent laisse intact ; la réponse n'expose que `hasCredentials`. L'écran est la section « Audit » des Paramètres du site (`#audit`, `AuditSettingsSection` dans `settings-section.tsx` et `settings-form.tsx`).

#### Sécurité

- **SSRF** (`fetch-guard.ts`) : seules les adresses du site (même hôte, avec ou sans `www.`) en http(s) sur les ports 80 et 443 sont lues ; le nom d'hôte est résolu **une fois** et la connexion se fait sur l'adresse validée (pas de « DNS rebinding ») ; si une seule adresse résolue n'est pas publique, la requête est refusée ; les redirections sont suivies à la main, chaque saut est revérifié, une redirection hors domaine n'est pas suivie ; délai total et taille du corps bornés (décompression gzip/deflate/brotli en flux, donc sans bombe de décompression) ; certificat HTTPS toujours vérifié, aucun cookie conservé. Les liens externes sont sondés par un récupérateur à part (`crawl-external.ts`), borné lui aussi.
- **Chromium** : tout son trafic passe par un proxy local de filtrage (`render-proxy.ts`) qui applique la même décision et se connecte à l'adresse validée ; téléchargements, permissions, fenêtres, service workers et WebRTC sont neutralisés.
- **Identifiants HTTP** : chiffrés au repos (AES-256-GCM), jamais renvoyés aux écrans, jamais dans un journal, un message d'erreur, `settingsSnapshot` ni `siteFacts` ; envoyés en Basic uniquement vers le domaine du site, et seulement en HTTPS : sur http uniquement si l'adresse de départ du site est elle-même en http, et jamais après un passage de https à http dans une chaîne de redirections.
- **Limites de taille** : filtre de l'explorateur (20 000 caractères, 3 niveaux, 20 conditions), 200 lignes par page de résultats, 50 contrôles personnalisés par site, nom de contrôle limité à 80 caractères, corps JSON borné (`readBoundedJson`).
- **Requêtes** : l'explorateur ne construit aucun SQL à la main (liste blanche de champs, requêtes Prisma) ; les requêtes brutes de la comparaison ne reçoivent que des paramètres liés.

#### Contrôles personnalisés, explorateur et comparaison

- **Explorateur** (`page-query.ts`) : `queryAuditPages` traduit un filtre ET/OU en requête sur une liste blanche de champs, avec colonnes au choix, tri et pagination (200 lignes au plus). Les opérateurs « contient », « ne contient pas », « commence par » et « finit par » **refusent les caractères `%` et `_`** (jokers du `LIKE` de SQLite que Prisma n'échappe pas) avec un message français ; « égal » et « différent » les acceptent. Les colonnes disponibles et leurs opérateurs sont servis par `pages/colonnes`.
- **Contrôles personnalisés** (`custom-checks.ts`) : un filtre de l'explorateur enregistré avec un nom, un niveau et un rapport d'accueil ; chaque page qui correspond devient un problème `custom:<id>`. Le filtre est relu par `parsePageFilter` à chaque lecture ; s'il est devenu illisible, la ligne est renvoyée avec `filterError` et ignorée à l'évaluation. `previewCustomCheck` donne le nombre de pages concernées sans rien enregistrer.
- **Comparaison** (`compare.ts`) : historique des audits, évolution du score, comparaison de deux audits (par défaut le dernier et le précédent), pages ajoutées ou disparues, pages « nouvelles » ou « corrigées » par contrôle. Un problème est identifié par (contrôle, adresse de la page), un problème de site par (contrôle, site) ; une page disparue compte comme corrigée, une page ajoutée comme nouvelle. Calculs en SQL groupé ; `newCount` vaut `null` sans audit précédent lisible.
- **Audit lu** : par défaut le dernier audit `SUCCESS` non purgé ; un audit demandé doit appartenir au site (404), être terminé et ne pas être purgé (409). Sans audit, les lectures renvoient une réponse vide cohérente.

#### Suppression d'un site

`deleteSite` (`src/lib/seo/sites.ts`) procède en trois temps :

1. Il passe d'abord en « annulé » (`CANCELED`) les audits du site en file ou en cours : le robot relit le statut et s'arrête entre deux pages, au lieu d'écrire dans des tables en cours de vidage.
2. Il vide ensuite, **par lots et hors transaction**, les données d'audit volumineuses : liens, problèmes, pages, mesures PageSpeed puis audits (enfants avant parents).
3. Il supprime enfin le site ; la cascade du schéma emporte le reste (concurrents, données Search Console et GA4, journal, réglages d'audit, surcharges de contrôles, contrôles personnalisés). Si le robot a encore écrit une dernière page entre-temps, la cascade l'emporte (quelques lignes).

Si un lot échoue, l'erreur remonte et le site reste en place : rappeler la suppression reprend là où elle s'est arrêtée. Les mots-clés du site et leurs relevés de positions sont conservés (orphelins, voir « Suivi des positions et des concurrents (DataForSEO) »).

#### Organisation du code

| Domaine | Dossiers et fichiers |
|---|---|
| Robot et planification | `src/lib/seo/audit/` : `crawl*.ts`, `fetch-guard.ts`, `robots.ts`, `sitemap.ts`, `render*.ts`, `persist*.ts`, `site-facts.ts`, `job-queue.ts`, `job-run.ts`, `job-tick.ts`, `job-types.ts`, `schedule.ts`, `schedule-settings.ts`, `retention.ts` ; point d'entrée `src/worker/index.ts` (`auditScheduleTick`, `auditRunTick`, `auditReevaluateTick`) |
| Moteur de contrôles et score | `src/lib/seo/audit/` : `recalc-state.ts` (lecture légère de l'état de recalcul), `speed-reevaluate.ts`, `checks-catalog.ts`, `checks-run.ts`, `checks-logic-*.ts` (dont `checks-logic-settings.ts` pour les réglages par contrôle et `checks-logic-recalc.ts`), `score.ts`, `score-issues.ts`, `score-route.ts`, `linkrank.ts`, `types.ts`, `types-settings.ts`, `types-speed.ts` |
| Comparaison et contrôles personnalisés | `src/lib/seo/audit/compare.ts`, `custom-checks.ts`, `page-query.ts`, `types-filter.ts` |
| Vitesse | `src/lib/seo/speed/` (`pagespeed-client.ts`, `pages.ts`, `measure.ts`, `parse.ts`, `rows.ts`, `recommendations-fr.ts`, `read.ts`, `read-types.ts`, `types.ts`) ; lien avec le job : `src/lib/seo/audit/speed-run.ts` |
| Routes d'API | `src/app/api/seo/[siteId]/audit/{settings,runs,issues,checks,custom-checks,pages,compare,speed}/**` (voir « Routes et pages ») |
| Écrans et composants | `src/app/seo/[siteId]/audit/**` ; kit `src/components/seo/audit/` (jauge, pastilles, tableaux, filtres, comparaison ; sous-dossiers `overview/`, `problems/`, `reports/`, `explorer/`) ; vitesse `src/components/seo/audit/speed/` ; barre d'onglets `src/components/seo/shell/audit-tabs*.ts(x)` ; section « Audit » des Paramètres (`settings-section.tsx`, `settings-form.tsx`) |
| Tableau de bord | `src/lib/seo/dashboard-health.ts` (bloc « Santé du site »), `src/lib/seo/dashboard*.ts`, `src/components/seo/dashboard/{speed-block,overview-speed}.tsx` |
| Exports | routes CSV `src/app/api/seo/[siteId]/audit/export/{problemes,pages-controle,pages}/route.ts` (aides communes `context.ts`, `csv.ts`, `rows.ts`) ; page imprimable `src/app/seo/[siteId]/audit/synthese/` ; liens `src/components/seo/audit/export-links.tsx` |

Pour le plan d'actions (à venir) : prévoir l'emplacement d'un bouton « Créer une tâche » par problème, pas la fonction.

### Recherche de mots-clés et rédaction

Recherche de mots-clés (F13 : fiche d'un mot-clé, dix premiers résultats, idées, groupes, filtres, stratégie de contenu, listes) et assistant de rédaction par IA (F14 : brief, génération, éditeur à notes en direct, commandes sur la sélection, optimisation d'une page, titres et descriptions, fiche du site), sur le modèle de Keyword Overview / Keyword Magic Tool / SEO Writing Assistant de Semrush et de Keywords Explorer / AI Content Helper d'Ahrefs. Les données de mots-clés viennent de **DataForSEO Labs** (même client, même compteur, même plafond de 50 $ par mois que le suivi des positions) ; les textes sont produits par un modèle de langage via **OpenRouter**. Rien n'est publié automatiquement : un humain relit, et tout texte est enregistré avec son site, son mot-clé, sa date et son auteur (« vous »).

#### Modèle de données

Une migration additive, `20261022090000_seo_motscles_ia` (8 `CREATE TABLE`, 12 `CREATE INDEX`, aucun `ALTER`, `DROP` ni écriture de donnée ; un test la vérifie sur base neuve, sur base remplie et contre la dérive de `schema.prisma`). Le cache des recherches Labs **réutilise `SeoLabsCache`** (aucune table dédiée : `kind` est libre, `target` accepte « mot-clé » ou « mot-clé|empreinte des paramètres », lieu et langue sont déjà des colonnes, validité de 30 jours par `isLabsCacheFresh` de `rank-types.ts`).

| Modèle | Rôle | Clés, index et suppression d'un site |
|---|---|---|
| `SeoKeywordList` | liste de mots-clés : `siteId` nullable, `name`, `tags` (JSON, minuscules) | unique `[siteId, name]` · `[siteId]` · **SetNull** : la liste survit au site. Deux listes SANS site peuvent porter le même nom (en SQLite les NULL sont distincts) : la logique applicative le contrôle |
| `SeoKeywordListItem` | mot-clé d'une liste : `keyword`, lieu (`locationCode`, `locationLabel`), `languageCode`, `data` (JSON de `KeywordOverview` figé à l'ajout) et `dataAt`, `tags`, `note` | unique `[listId, keyword, locationCode, languageCode]` · **Cascade** depuis la liste |
| `SeoContentStrategy` | stratégie de contenu : `seeds` (5 au plus, limite logique), lieu, langue, `status` (`PENDING` / `RUNNING` / `DONE` / `FAILED`), `result` (JSON de `ContentStrategyResult`), `costUsd`, `error` | `[siteId, createdAt]` · **Cascade** (donnée dérivée) |
| `SeoWritingProfile` | fiche du site pour l'IA : activité, public, `tone` (1 très familier … 5 très soutenu), mots à éviter (JSON), consignes | `siteId` unique (une par site) · **Cascade** |
| `SeoWritingDocument` | document : `siteId` nullable + `siteDomain`, `keyword`, lieu, langue, `title`, `type` (`ARTICLE` / `OPTIMIZED_PAGE` / `OTHER`), `status` (`GENERATING` / `DRAFT` / `IN_REVIEW` / `VALIDATED`), `brief` (JSON de `ContentBrief`), `content` (HTML de l'éditeur), `sourceUrl`, `author` (« vous ») | `[siteId, updatedAt]` · `[siteId, keyword]` · **SetNull** : un texte écrit ou payé ne disparaît pas avec le site (`siteDomain` permet de le reconnaître) |
| `SeoWritingVersion` | instantané daté (titre, contenu) : `kind` (`AI_GENERATION` / `MANUAL_SAVE` / `AI_COMMAND`), `label` | `[documentId, createdAt]` · **Cascade** depuis le document |
| `SeoAiSpend` | **une ligne par appel au modèle** : `month` (AAAA-MM UTC), `usage`, `model`, `inputTokens`, `outputTokens`, `cachedTokens`, `costUsd`, `costSource` (`reported` : coût facturé rendu par OpenRouter, ou `computed`), `generationId`, `documentId`, `siteId` | `[month]` · `[createdAt]` · `[documentId]` · `[siteId]` · SetNull sur le document et sur le site (le compteur ne perd jamais une dépense) |
| `SeoAiSettings` | réglages communs à tous les sites : ligne unique `id = 1`, `monthlyCapUsd` (30 par défaut) | créée à la demande par `setAiMonthlyCap` |

Les mots-clés du suivi des positions (`SeoKeyword`) restent un modèle à part : une liste enregistrée est un espace de travail de recherche, pas un suivi ; l'envoi d'un mot-clé vers le suivi ou vers l'assistant passe par `KeywordHandoff`.

#### Client IA (`src/lib/seo/ai/`)

Fichiers : `client.ts` (`getAiState`, `aiComplete`, `aiStream`, fabrique `createAiClient` à dépendances injectables ; réexporte `getAiSpend` et `setAiMonthlyCap`), `types.ts` (contrat), `pricing.ts` (table de prix par modèle), `errors.ts` (erreurs typées en français, `scrubSecrets`), `sse.ts` (lecture du flux), `spend.ts` (compteur et plafond). **Aucun SDK** : l'API est celle, compatible OpenAI, d'OpenRouter (`POST https://openrouter.ai/api/v1/chat/completions`) appelée par `fetch`. **Les formes de requête et de réponse sont celles de cette API, à confirmer au premier appel réel** (aucun appel réel dans les tests : `fetch` est simulé).

- **Modèle** : `SEO_AI_MODEL`, par défaut `deepseek/deepseek-v4.1-flash-1017` (contexte de 1 M de jetons ; 0,30 $ / 1,20 $ par million de jetons en entrée / sortie, lecture de cache 0,006 $). `deepseek/deepseek-v4-pro-0813` (1,32 $ / 3,96 $) est aussi dans la table de prix ; son prix de lecture de cache n'étant pas publié, il est compté au prix d'entrée (choix prudent). Un modèle inconnu est compté au tarif le plus élevé de la table.
- **Clé** : `OPENROUTER_API_KEY`, lue à chaque appel et jamais figée. Sans clé, `getAiState()` renvoie `{ configured: false, message }` (message français) sans lever, les écrans s'affichent et les actions IA sont désactivées ; un appel direct rejette avec `AiError("not_configured")` avant tout accès réseau ou base. La clé n'apparaît dans aucun message, journal ni URL (`scrubSecrets` nettoie aussi les messages repris du fournisseur).
- **Requête** : en-têtes `Authorization: Bearer`, `X-Title: Mission Control`, `HTTP-Referer` (= `APP_URL` s'il est défini). Message `system` = blocs `stable` d'abord (fiche du site, brief) puis les autres, sans valeur variable dans le préfixe : le cache automatique de DeepSeek s'appuie sur un préfixe identique (pas de `cache_control`). Raisonnement `reasoning: { effort: "low" | "medium" | "high", exclude: true }` (jamais rendu dans le texte), `usage: { include: true }`, `max_tokens` toujours posé (défaut 8 000 pour `aiComplete`, 16 000 pour `aiStream`).
- **Sortie structurée** : `aiComplete` envoie `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }` avec le schéma issu de `z.toJSONSchema` (zod 4) et valide la réponse. Les schémas IA sont **stricts** : toutes les propriétés requises, valeurs absentes en `.nullable()`, jamais `.optional()` (`assertStrictCompatible` l'impose). JSON invalide : une seule nouvelle tentative, puis `AiError("invalid_output")`. Une troncature (`finish_reason: length`) est signalée par `truncated`.
- **Flux** : `aiStream` renvoie tout de suite un `AiTextStream` (itérable de fragments + `result()`) ; les commentaires SSE (`: OPENROUTER PROCESSING`) sont ignorés, une erreur en cours de flux `{"error": …}` fait échouer l'itération, `AbortSignal` annule la requête. Sans paquet `usage` en fin de flux, un coût `computed` prudent est enregistré.
- **Erreurs** : 400, 401 (clé refusée), 402 (crédit OpenRouter épuisé), 403 (modération), 408, 429 (avec `Retry-After`), 5xx traduits en français. Deux nouveaux essais au plus, sur 429, 5xx et erreurs réseau, avant tout octet reçu.
- **Compteur et plafond** : plafond mensuel **30 $** par défaut (`SeoAiSettings`), commun à tous les sites, réglable de 0 (exclu) à 1 000 $ (`setAiMonthlyCap`, arrondi au centime). AVANT chaque appel, refus `AiError("cap_reached")` si dépense du mois + estimation prudente du coût maximal (caractères / 2,5 en entrée au prix plein, plus `max_tokens` au prix de sortie) dépasse le plafond ; APRÈS, enregistrement du coût RÉEL (`usage.cost`, source `reported`), à défaut du coût calculé (`computed`). Alerte dès 80 % (`warning`), `reached` à 100 %. Deux appels simultanés peuvent chacun passer la vérification : le dépassement possible est borné par l'estimation d'un appel. `getAiSpend(mois?)` donne dépense, plafond, reste, niveau, nombre d'appels et ventilation par usage.

#### Contrats partagés

Figés avec ce volet : toute évolution passe d'abord par ce document. Fichiers purs (types, constantes, schémas zod, petites fonctions), importables côté navigateur ET côté serveur.

- `src/lib/seo/keywords-research/types.ts` : `KeywordOverview` (volume, volume mondial, tendance 12 mois, difficulté, niveau, intention, CPC, densité concurrentielle, éléments de la page de résultats, potentiel de trafic, sujet parent), `SerpOverviewRow` / `KeywordSerpOverview` (top 10), `IdeaMode` (`broad`, `phrase`, `exact`, `related`, `suggestions`, `questions`), `KeywordIdea`, `KeywordIdeasResult`, `KeywordCluster` (trois niveaux), `KeywordFilter` (schéma zod, `applyKeywordFilter`), `ContentStrategyResult` / `ContentStrategyDto`, DTO et schémas des listes, `KeywordHandoff` (envoi vers le suivi ou l'assistant), `KEYWORD_EXPORT_COLUMNS`. Intentions et éléments de la page de résultats viennent de `rank-types.ts` (pas de doublon). **Six niveaux de difficulté** (`difficultyLevel`) : 0-14 Très facile, 15-29 Facile, 30-49 Abordable, 50-69 Difficile, 70-84 Très difficile, 85-100 Extrême (la valeur est arrondie avant classement).
- `src/lib/seo/keywords-research/cost.ts` : catalogue `LABS_CALLS` des appels prévus et estimateurs de coût (fiche d'un mot-clé environ 0,012 $, idées environ 0,096 $ pour 700 résultats, top 10 0,002 $, fiche complète environ 0,027 $, stratégie à 5 graines environ 0,089 $), `LABS_CACHE_KINDS` (`kw_overview`, `kw_serp`, `kw_ideas_<mode>`, `kw_difficulty`, `kw_intent`, `kw_pages` : les valeurs de `SeoLabsCache.kind`) et `keywordCacheTarget` (empreinte déterministe des paramètres). Seul `keyword_overview` est un point d'entrée déjà utilisé par le client existant ; les autres (idées, termes associés, suggestions, difficulté, intention, trafic estimé des pages, concurrents SERP, SERP direct à 0,002 $ la page) sont d'après la documentation DataForSEO et **leurs formes de réponse sont à confirmer au premier appel réel**. Le nombre de mots-clés par page (via `ranked_keywords`) n'est pas compté dans les estimations.
- `src/lib/seo/writing/types.ts` : `SiteWritingProfile` (ton sur 5 niveaux), `ContentBrief` (longueur min / cible / max, termes liés pondérés, questions, plan H2/H3, lisibilité visée, sujets du top 10 avec leurs termes, ton visé, sources lues) et `briefAiOutputSchema` (la part demandée au modèle), DTO de documents et de versions, `ContentScores` (contenu et sujets, SEO avec dix contrôles, lisibilité de Kandel-Moles adaptée au français, ton et phrases éloignées, sujets surlignés), `SelectionCommand` (reformuler, développer, résumer, continuer, question), propositions de titre (30 à 60 caractères) et de description (70 à 160), optimisation d'une page. Les sorties du modèle n'ont pas d'identifiant : le moteur attribue les `id` (`topicIdFromLabel`, `toPageSuggestions`) et remplit en local urls, nombre de mots, termes, lisibilité et sources.

#### Navigation et écrans

Entrées « Mots-clés » (`/seo/[siteId]/mots-cles`) et « Rédaction » (`/seo/[siteId]/redaction`) actives dans le groupe du site, « Paramètres » en dernier ; « Rapports » est actif (voir « Alertes, plan d'actions et rapports »). Sous-onglets de Mots-clés : Explorer (`/mots-cles`), Idées (`/idees`), Stratégie (`/strategie`), Listes (`/listes`) ; de Rédaction : Documents (`/redaction`), Fiche du site (`/fiche-site`), Optimiser une page (`/optimiser`). Page d'un document : `/seo/[siteId]/redaction/[docId]` (404 si le document n'appartient pas au site). Logique pure des onglets dans `src/components/seo/shell/{keywords,writing}-tabs-logic.ts` ; `switchSitePath` ramène à `/redaction` en changeant de site depuis un document. Les pages sont branchées sur les routes d'API décrites plus bas.

- **Accès aux données** : les écrans ne lisent jamais la base ni `fetch` directement. `createKeywordsApi(siteId)` (`src/components/seo/keywords-research/api-source.ts`, implémentation `keywords-api.ts`) et `createWritingApi(siteId)` (`src/components/seo/writing/api-source.ts`, implémentation `writing-api.ts`) renvoient les objets `KeywordsApi` et `WritingApi` (types dans `api-types.ts` de chaque dossier). Les données de démonstration (`keywords-demo.ts`, `writing-demo.ts`) ne servent plus qu'aux tests des écrans ; `USE_DEMO_DATA` vaut `false`.
- **Mots-clés** : `explorer-screen.tsx`, `ideas-screen.tsx` (filtres, arbre de groupes, barre d'actions, ajout à une liste, export), `strategy-screen.tsx`, `lists-screen.tsx`. Un appel payant passe par un devis affiché avant confirmation (`use-quoted-run.ts`, `quote-panel.tsx`) : la confirmation renvoie en `maxCostUsd` le montant du devis affiché.
- **Rédaction** : `documents-screen.tsx`, `profile-form.tsx` (fiche du site), `optimize-screen.tsx`, `editor-screen.tsx` (page d'un document : brief, génération, éditeur, notes, versions, export, titres et descriptions).
- **Éditeur** : TipTap, créé avec `immediatelyRender: false` (l'éditeur n'existe qu'après le premier rendu, pour éviter un décalage entre le rendu serveur et le navigateur ; `article-editor.tsx`).
- **Section « IA » de Paramètres du site** (`#ia` ; `src/components/seo/writing/ai-settings-*`, `ai-cap-form.tsx`, `ai-spend-panel.tsx`) : état de la clé, modèle (lecture seule), dépense du mois et plafond avec la mention « Réglage commun à tous les sites ». Le champ du plafond est modifiable : il appelle `PATCH /api/seo/[siteId]/ia` (route `ia`, voir plus bas) ; le montant est arrondi au centime et doit être strictement supérieur à 0 et au plus 1 000 $ (0 exclu). Il n'existe pas de Paramètres généraux du module.

#### Routes d'API

Les routes existantes du suivi des positions sous `/api/seo/[siteId]/mots-cles` (liste, ajout, `import`, `import-search-console`, `rattacher`, `collecte`, `[keywordId]`) ne bougent pas. La recherche de mots-clés prend des préfixes dédiés, sans chevauchement. Corps lus avec un plafond (`readBoundedJson`), isolation par `siteId` dans toutes les routes (une ressource d'un autre site est introuvable : 404), appels payants refusant un site archivé.

**Format des erreurs.** Corps JSON `{ error: "message français" }`. Les routes de mots-clés (`keywordRoute`, `route-helpers.ts`) y ajoutent un `code` applicatif que l'écran distingue : `cap_reached` (402), `not_configured` (503), `site_archived`, `cost_changed`, `strategy_running`, `strategy_done`, `list_full`, `search_not_cached` (409), `invalid_param` (400). Un échec de DataForSEO donne 502 (message traduit, sans secret). Les routes de rédaction et `ia` (`writingHandler`, `route-kit.ts`) renvoient seulement `{ error }` avec le statut, sans code applicatif : 400 corps invalide (premier message de validation), 402 plafond mensuel d'IA atteint (ou solde DataForSEO), 404, 409 (site archivé, brief inutilisable, génération déjà en cours), 422 (page illisible), 429, 502, 503 (clé OpenRouter ou identifiants DataForSEO absents).

**Recherche de mots-clés** (`/api/seo/[siteId]/mots-cles/…`, moteur `src/lib/seo/keywords-research/`)

| Route | Méthodes et paramètres | Réponse et erreurs |
|---|---|---|
| `recherche/fiche` | GET `?q&lieu&langue` (lieu et langue absents : pays et langue du site) ; POST `{ query, locationCode, languageCode, refresh?, maxCostUsd? }` | Enveloppe `KeywordEnvelope<KeywordCard>`. POST : 402 `cap_reached` et 503 `not_configured` (corps `{ error, code, envelope }`), 409 `site_archived` ou `cost_changed` (le devis dépasse `maxCostUsd`), 400, 404 |
| `recherche/serp` | GET `?q&lieu&langue&detail=urls\|traffic\|counts` (défaut `traffic`) ; POST comme `fiche` plus `detail?` | Enveloppe `KeywordEnvelope<KeywordSerpOverview>` ; mêmes erreurs |
| `recherche/idees` | GET `?q&lieu&langue&mode&limite&tri&page&taille&groupes=1` plus les filtres (`volMin`, `volMax`, `kdMin`, `kdMax`, `cpcMin`, `cpcMax`, `motsMin`, `motsMax`, `intentions`, `inclure`, `exclure`, `elements`, `elementsMode`) ; POST `{ query, locationCode, languageCode, mode?, limit?, filter?, sort?, page?, pageSize?, clusters?, refresh?, maxCostUsd? }` | Enveloppe `KeywordEnvelope<IdeasView>`. `mode` : broad (défaut), phrase, exact, related, suggestions, questions ; `limite` de 1 à 1 000, incluse dans la cible du cache ; `taille` 50 par défaut, 200 au plus ; tri « volume:desc ». Le moteur renvoie toutes les idées du mode, la route filtre, trie et pagine, et calcule les groupes sur toutes les idées filtrées. Mêmes erreurs |
| `strategie` | GET `?limite` (1 à 50, 20 par défaut) ; POST `{ action }` : `quote` `{ seeds, locationCode, languageCode }` → 200 `StrategyQuote` (rien n'est facturé, accepté même sur un site archivé) ; `start` `{ seeds, locationCode, languageCode, maxCostUsd? }` → 202 `{ strategy }` ; `resume` `{ strategyId, maxCostUsd? }` → 202 `{ strategy }` | GET `{ strategies }`. POST : 400 (0 ou plus de 5 graines, doublon, action inconnue), 402 `cap_reached`, 404, 409 `site_archived` / `strategy_running` / `cost_changed` / `strategy_done` (reprise d'une stratégie terminée), 503 `not_configured` |
| `strategie/[strategyId]` | GET | `{ strategy, progress { phase, label, stepsDone, stepsTotal }, resumable }` ; lecture seule, ne facture ni ne relance rien ; 404 (stratégie inconnue ou d'un autre site) |
| `listes` | GET ; POST `{ name, tags? }` | `{ lists }` ; 201 `{ list }` ; 409 (nom déjà pris, ou `list_full` à 100 listes par site) |
| `listes/[listId]` | GET (filtres de la recherche, `tri`, `page`, `taille`) ; PATCH `{ name?, tags? }` ; DELETE | `{ list, items, total, filtered, page, pageSize, pageCount }` ; `{ list }` ; `{ deleted: true }` ; 404 |
| `listes/[listId]/elements` | POST `{ items }` (1 à 500) ; DELETE `{ itemIds }` (1 à 500) | 201 `{ added, alreadyPresent, items }` (409 `list_full` à 5 000 éléments) ; `{ removed }` |
| `listes/[listId]/elements/[itemId]` | PATCH `{ tags?, note? }` ; DELETE | `{ item }` ; `{ removed: 1 }` ; 404 |
| `envoi` | POST `{ to: "tracking" \| "writing", items: [{ keyword, locationCode, languageCode, locationLabel? }] }` (1 à 500 vers le suivi ; 20 au plus par envoi vers la rédaction, `MAX_WRITING_PER_SEND`) | `{ to, message, report? \| documents? }`, aucun appel payant ; 409 `site_archived` vers la rédaction |
| `export` | GET (paramètres d'adresse) ou POST (mêmes champs en JSON, filtre au format `KeywordFilter`) : `source=idees\|liste`, `q`, `lieu`, `langue`, `mode`, `limite` ou `liste`, `format=csv\|xlsx`, `colonnes`, `tri`, filtres ; en POST seulement, `keywords` : sélection facultative de 1 à 5 000 mots-clés (normalisés, doublons retirés), seules les idées ou éléments portant l'un d'eux sont exportés (CSV comme XLSX), après le filtre et dans le tri demandé, les mots-clés absents de la source étant ignorés ; 400 si la liste est vide ou dépasse 5 000 ; corps JSON jusqu'à 2 Mio | Téléchargement ; en-tête `X-Export-Truncated: 1` au-delà de 50 000 lignes ; 409 `search_not_cached` si la recherche n'est pas en cache ; 404 liste inconnue |

**Rédaction et IA** (`/api/seo/[siteId]/…`, moteur `src/lib/seo/writing/`)

| Route | Méthodes et paramètres | Réponse et erreurs |
|---|---|---|
| `ia` | GET ; PATCH `{ capUsd }` | `{ state, spend }` (état de la clé et du modèle, dépense du mois) ; PATCH : 400 si le plafond n'est pas dans ]0 ; 1 000] |
| `redaction/fiche-site` | GET ; PUT (fiche entière) | `{ profile, exists, updatedAt }` ; fiche vide tant qu'elle n'est pas enregistrée |
| `redaction/documents` | GET `?q&type&statut&limite` (1 à 500, 200 par défaut) ; POST (création d'un document vide) | `{ documents }` ; 201 `{ document }` (création permise sur un site archivé) |
| `redaction/documents/[docId]` | GET ; PATCH (titre, contenu, statut, brief : enregistrement automatique, aucune version) ; DELETE | `{ document }` ; `{ ok: true }` ; PATCH refuse le statut `GENERATING` (400) |
| `…/[docId]/brief` | POST `{ refresh? }` | Relève la page de résultats, construit puis enregistre le brief : `{ brief, unreadable, serp, costUsd { serp, ai } }`. Le mot-clé est celui du document ; 400 sans pays, 409 site archivé, 402, 503 |
| `…/[docId]/generer` | POST `{ instruction? }` | Flux SSE (voir plus bas). Avant le flux, en JSON : 402, 503, 409 (site archivé, brief inutilisable, génération déjà en cours depuis moins de 10 minutes) |
| `…/[docId]/commande` | POST `{ command, selection, context?, question?, instruction? }` ; `command` : `rephrase`, `expand`, `summarize`, `continue`, `ask` | Flux SSE, rien n'est enregistré ; mêmes refus avant le flux |
| `…/[docId]/versions` | GET ; POST (version horodatée, le document prend ce contenu) | `{ versions }` (sans contenu) ; 201 ; 50 versions au plus par document |
| `…/[docId]/versions/[versionId]` | GET | `{ version }` avec son contenu |
| `…/[docId]/versions/[versionId]/restaurer` | POST | Remet l'ancienne version dans le document et crée une nouvelle version ; l'historique n'est pas réécrit |
| `…/[docId]/export` | GET `?format=docx\|html&version=` | Téléchargement ; 400 sans format valide |
| `…/[docId]/publier` | GET ; POST (corps : extrait, catégories, étiquettes, envoi comme nouvel article) | GET : état d'envoi (connexion, texte validé ou non, envoi précédent, `canSend`) ; POST : envoie le texte au statut Validé vers WordPress, toujours en brouillon (un second envoi met à jour le même article). 409 `ALREADY_LIVE` (article déjà publié) ou site archivé, 409 `POST_GONE` (article introuvable), 400, 422, 502 ; jamais 401 pour un échec côté WordPress |
| `…/[docId]/originalite` | GET ; POST `{ maxCostUsd }` | GET : `{ latest, history }` (dernier relevé d'originalité ou `null`, 10 relevés d'historique) ; POST : lance l'analyse à la demande, 200 `{ run }` ; 404, 409 (site archivé, `cost_changed`), 400, 503 (voir « Score d'originalité ») |
| `…/[docId]/originalite/devis` | GET | `{ quote }` : pages à lire, SERP en cache ou non, coût estimé, textes du site comparés ; sans effet de bord. Phase 3 : `?paraphrase=1` ajoute la part IA (`aiCostUsd`) ; le POST de `originalite` accepte `withParaphrase` |
| `…/[docId]/originalite/reecriture/devis` | POST | Devis de la réécriture anti-reprise (pire cas : appel groupé + retentative) ; sans effet de bord |
| `…/[docId]/originalite/reecriture` | POST | Réécrit les passages repris demandés, contrôle serveur, une retentative groupée ; 404, 409 (site inactif, `run_stale`, `cost_changed`), 400, 503, 402 ; rien n'est stocké |
| `…/[docId]/originalite/rapport-pdf` | GET | PDF « Rapport d'originalité » du dernier relevé du texte ; 404 sans relevé, 503 `pdf_unavailable` sans Chromium |
| `/api/seo/[siteId]/originalite-pages` | GET ; POST | GET : dernier scan et pages notées (paginées, triées) ; POST : lance un scan en arrière-plan, un seul à la fois par site : 202 `{ scan }`, 404, 409 (`scan_running`, `site_archived`, `no_pages`) ; GET : paramètres `sort`, `order`, `level`, `limit`, `offset` (400 si invalides) et `history` des 5 derniers scans (phase 3) |
| `/api/seo/[siteId]/originalite-pages/[scanId]` | GET | Statut du scan (pages lues / notées) et ses éléments, mêmes paramètres que GET ; 404 si le scan n'est pas du site (phase 3) |
| `/api/seo/[siteId]/originalite-pages/[scanId]/annuler` | POST | Annule un scan en cours : 200 `{ scan }`, 409 `scan_finished` s'il est terminé (phase 3) |
| `wordpress` | GET ; PUT (adresse, utilisateur, mot de passe d'application, catégorie par défaut) ; DELETE | GET : `configured`, adresse, catégorie par défaut, dernier test (jamais d'identifiant) ; PUT : enregistre les identifiants chiffrés (409 si site archivé, 400 adresse refusée) ; DELETE : 204 |
| `wordpress/test` | POST (identifiants saisis, ou corps vide pour tester la connexion enregistrée) | 200 `{ ok, … }` ; `ok: false` avec `code` pour tout échec côté WordPress ; 400 corps invalide ou rien d'enregistré ; 409 site archivé pour des identifiants saisis |
| `wordpress/terms` | GET | Catégories et étiquettes du WordPress relié, lues en direct (300 premiers éléments au plus) |
| `redaction/titres` | POST `{ keyword, title?, content? }` | `{ titles, descriptions, costUsd, model }` (un appel IA, longueur de chaque proposition contrôlée) |
| `redaction/optimiser` | POST `{ url, keyword? }` | 201 `{ document, scores, suggestions, costUsd }` ; adresse limitée au domaine du site, contrôlée AVANT la configuration et le plafond de l'IA (400 « n'appartient pas au domaine du site » même sans clé IA) ; 422 si aucune page n'est lisible ; le document n'est créé qu'après une analyse réussie |

Les contrôles qui précèdent une action payante de rédaction, dans cet ordre : site (404), site actif (409), IA configurée (503), plafond mensuel d'IA (`assertAiBudget`, 402), puis validation du corps (400) : un 409 ou un 503 passe donc avant un 400. Exception : `optimiser` valide d'abord le corps, puis contrôle que l'adresse appartient au domaine du site (400), AVANT la configuration (503) et le plafond (402) de l'IA ; seuls le site (404) et le site actif (409) le précèdent.

#### Flux SSE de la rédaction

`generer` et `commande` répondent en `text/event-stream` (`sse-response.ts`, `sseResponse`). Chaque événement est une ligne `data: {JSON}` suivie d'une ligne vide, avec un champ `type` :

- `start` : le flux est ouvert ;
- `delta` : `{ text }`, un fragment à ajouter ;
- `done` : bilan final. `generer` : `{ document, version, usage, truncated, aborted }` (le document est déjà revenu à `DRAFT`) ; `commande` : `{ html, command, usage, truncated, aborted }` ;
- `error` : `{ error, status }`, échec en cours de flux (message français, jamais de secret).

Un commentaire `: ping` part toutes les 15 secondes pour garder la connexion ouverte. Les refus détectés AVANT le flux (corps invalide, site, IA non configurée, plafond mensuel déjà atteint, brief inutilisable) sont des réponses JSON ordinaires, dont le **402** (`assertAiBudget`). Le contrôle fin du plafond (coût maximal de l'appel) a lieu au moment de l'appel au modèle, flux déjà ouvert : il sort alors en événement `error` avec `status: 402`. De même pour toute autre erreur traduite (503, 429, 502…) ; une erreur imprévue donne `status: 500`.

**Annulation.** Le bouton d'arrêt ferme la connexion : le signal de la requête annule le flux du modèle. Le texte déjà reçu est conservé, `aborted` vaut `true` et le coût déjà engagé est enregistré par le client IA.

**Enregistrement en fin de génération (`generer`).** Statut `GENERATING` pendant le flux (considéré périmé après 10 minutes) ; à la fin, une version `AI_GENERATION` « Génération IA » (« Génération interrompue » si annulée), puis retour à `DRAFT` AVANT l'événement `done`. Sur erreur en cours de flux, le texte partiel est conservé dans une version « Génération interrompue par une erreur », le statut revient à `DRAFT` (bloc `finally`) et l'événement `error` garde le statut de l'erreur d'origine. Le HTML produit passe par `sanitizeEditorHtml`. `commande` n'enregistre rien : l'écran insère le texte après validation, puis l'enregistre par la route des versions.

**Lecture côté écran** (`src/components/seo/writing/stream-parse.ts`, `use-text-stream.ts`). `readTextStream(response, signal)` découpe le flux en événements (`SseParser`, fins de ligne unifiées, commentaires ignorés) et rend les fragments un à un. Un `error` est levé en `ApiError(status, message)` ; un flux fermé avant `done` est une coupure (`ApiError` 502) ; l'annulation par le signal termine l'itération sans erreur ; une réponse qui n'est pas du SSE est lue comme du texte brut. À la fin, le `html` final de `done` ne sert qu'à compléter ce qui manque, sans réécrire ce qui est déjà affiché.

#### Notes en direct (`src/lib/seo/writing/scoring/`)

Fonctions pures, sans import serveur, utilisées dans le navigateur (éditeur) et sur le serveur. Point d'entrée `scoring/index.ts` : `scoreContent({ html, brief, title, keyword, siteDomain })` renvoie exactement `ContentScores` ; `analyzeContent` renvoie en plus `details` (positions des phrases, ton de chaque phrase, détail des contrôles) ; `createContentScorer` crée un scoreur à cache. **Les formules sont résumées dans l'en-tête de `index.ts`**, qui fait foi : score de contenu par couverture pondérée des termes de chaque sujet du top 10 (`topics.ts`), score SEO sur dix contrôles (`seo.ts`), lisibilité de Kandel et Moles adaptée au français (`readability.ts`, `syllables.ts`), ton par heuristique locale (`tone.ts`, `tone-lexicon.ts`).

- **Positions.** Le texte de référence est `details.text` (texte des blocs joints par un saut de ligne) ; `scores.topics.sentences[i].start/end` s'y rapportent. `details.highlights` ajoute le numéro de bloc et la position dans le bloc ; `toEditorRanges` (`editor-ranges.ts`) les convertit en positions TipTap.
- **Côté navigateur.** `src/components/seo/writing/live-scores.ts` crée UN scoreur persistant pour tout le module (`computeLiveAnalysis`, `computeLiveScores`, exposé par `defaultComputeScores` dans `api-source.ts`) : à chaque frappe, seule la phrase modifiée est recalculée. Le surlignage est une extension TipTap, `highlight-extension.ts` : de simples décorations d'affichage, jamais de modification du document, d'entrée d'historique ni de trace dans le HTML enregistré ; `editor-logic.ts` convertit les plages et écarte les blocs dont le texte ne correspond plus à l'analyse ; les couleurs viennent de `topic-colors.ts`. Le panneau des notes est `scores-panel.tsx` / `scores-sections.tsx`.
- **Côté serveur.** `src/lib/seo/writing/scoring-port.ts` (`getContentScorer()`) est l'unique point d'appel du calcul réel pour les moteurs : « Optimiser une page » (`optimiser`) renvoie ainsi des notes réelles.
- **Performance visée** : moins de 30 ms par frappe pour 3 000 mots (cache par phrase, caches bornés à 20 000 entrées ; test `scoring/perf.test.ts`).
- **Seuil de 20 mots.** Sous 20 mots, l'écran ne mesure ni la lisibilité ni le ton (`MIN_WORDS_FOR_STYLE`, `scores-logic.ts`, message « Écrivez au moins 20 mots… »). De même, la lisibilité moyenne du brief ignore les pages concurrentes de moins de 20 mots (`brief-stats.ts`).
- Les objets renvoyés sont partagés avec le cache : ne jamais les modifier.

#### Stratégie de contenu en tâche de fond

`src/lib/seo/keywords-research/strategy-run.ts`, données dans `SeoContentStrategy`. `POST strategie` (`start`) crée la ligne et lance l'exécution dans le processus du serveur web SANS l'attendre (réponse 202) ; un **registre en mémoire** des exécutions actives sert à refuser une seconde stratégie du site (409 `strategy_running`).

- **États** : `PENDING`, `RUNNING`, puis `DONE` ou `FAILED` (message d'erreur sans secret dans `error`).
- **Reprise EXPLICITE seulement** : aucune reprise automatique, ni au démarrage ni à la lecture. `POST strategie` avec `action: "resume"` relance une stratégie `FAILED` ou orpheline ; une stratégie `DONE` répond 409 `strategy_done`. La reprise ne repaie pas ce qui est déjà payé : le moteur relit pendant 30 jours le cache de tout ce qui a été acheté, et la progression est déduite de ce cache (aucune colonne en plus).
- **Orpheline** : après un redémarrage du serveur, une stratégie `RUNNING` ou `PENDING` sans exécution dans le processus est signalée `resumable: true` par `GET strategie/[strategyId]`, qui ne relance jamais rien.
- **Écran** (`strategy-screen.tsx`, `strategy-logic.ts`) : lit la progression par `GET strategie/[strategyId]` toutes les 4 s (`POLL_INTERVAL_MS`), au plus 75 fois ; au-delà, un message indique que le calcul continue en arrière-plan.
- Le devis (`quote`) et l'état n'utilisent que le cache (`execute: false`) : rien n'est facturé.

#### Cache, devis et dépense des recherches de mots-clés

- **Cache** : table `SeoLabsCache` (`cache.ts`), `kind` parmi `LABS_CACHE_KINDS` de `cost.ts` (`kw_overview`, `kw_serp`, `kw_ideas_<mode>`…), `target` = `keywordCacheTarget(mot-clé, paramètres)` (empreinte déterministe ; la limite d'idées en fait partie), lieu et langue en colonnes, validité de **30 jours** (`isLabsCacheFresh`). `refresh: true` (POST) force un nouvel appel au coût du devis.
- **Enveloppe des GET** : jamais d'appel facturé ; statut 200 avec un `status` parmi `ready` (données en cache), `needs_call` (devis dans `estimateUsd`), `cap_reached` (le devis dépasse ce qu'il reste du plafond mensuel de 50 $) et `not_configured` (identifiants absents). Une enveloppe `needs_call` peut porter `fromCache: true` sans données : les écrans testent `data !== null`.
- **POST** : exécute le devis confirmé. `maxCostUsd` est le coût que l'utilisateur a vu ; si le devis recalculé le dépasse, 409 `cost_changed`.
- **Export** : relit la recherche dans le cache (`execute: false`) et ne facture jamais ; sans recherche en cache, 409 `search_not_cached`. L'écran d'export transmet les mêmes `q`, `lieu`, `langue`, `mode` et `limite` que la recherche. L'export d'une sélection de lignes (CSV ou Excel) passe aussi par cette route (POST, champ `keywords`) : aucun fichier n'est construit dans le navigateur.
- **Dépense** : chaque appel payant enregistre son coût RÉEL au compteur de DataForSEO (`labs-runner.ts`), sous un code de service libellé dans `SERVICE_LABELS` (`spend-summary-core.ts`) : `labs_keyword_overview`, `kw_serp_top10`, `kw_page_metrics`, `kw_ranked_count`, `kw_ideas`, `kw_related`, `kw_suggestions`, `serp_live_top10` (relevé pour un brief). Le plafond de 50 $ par mois est le même que pour le suivi des positions.

#### Organisation du code

| Volet | Fichiers |
|---|---|
| Fondations | `prisma/` (migration `20261022090000_seo_motscles_ia`), `src/lib/seo/ai/**`, `src/lib/seo/keywords-research/{types,cost}.ts`, `src/lib/seo/writing/types.ts`, navigation `src/components/seo/shell/{nav-items,seo-nav,keywords-tabs*,writing-tabs*}` |
| Moteur de recherche de mots-clés | `src/lib/seo/keywords-research/**` (hors `types.ts` et `cost.ts`) ; routes `src/app/api/seo/[siteId]/mots-cles/{recherche,listes,strategie,envoi,export}/**` |
| Moteur de rédaction | `src/lib/seo/writing/**` (hors `types.ts` et `scoring/**`) ; routes `src/app/api/seo/[siteId]/redaction/**` et `src/app/api/seo/[siteId]/ia/` |
| Notes en direct | `src/lib/seo/writing/scoring/**` : fonctions pures, utilisables côté navigateur et côté serveur (aucun import serveur) |
| Écrans | `src/components/seo/keywords-research/**`, `src/components/seo/writing/**`, pages `src/app/seo/[siteId]/mots-cles/**` et `src/app/seo/[siteId]/redaction/**`, section « IA » des Paramètres (`src/app/seo/[siteId]/parametres/page.tsx`) |

#### Limites connues

- **Aucun test contre les services réels.** Les tests simulent `fetch` ; ni DataForSEO ni OpenRouter n'ont été appelés.
- **Formes de réponse supposées.** Celles de DataForSEO Labs (idées, termes associés, suggestions, difficulté, intention, trafic estimé des pages, SERP, nombre de mots-clés par page) sont d'après la documentation et **à confirmer au premier appel réel** ; de même pour OpenRouter. La correction se fait dans l'analyse (`kw-parse.ts`, `ideas-parse.ts`, `src/lib/seo/ai/client.ts`), jamais dans les contrats.
- **Registre de stratégies en mémoire** : propre à un processus, perdu au redémarrage (la stratégie devient orpheline et se reprend par `resume`) ; deux processus ne se voient pas.
- **Corrections d'optimisation non stockées** : `optimiser` ne renvoie les corrections qu'à la création du document ; elles ne sont pas enregistrées en base.
- **Mot-clé du brief** : la route `brief` n'accepte que `refresh` ; le mot-clé utilisé est celui du document (`buildBrief` ignore celui de la requête). L'interface ne propose pas de rafraîchissement du brief.
- **Envoi groupé** : un envoi vers la rédaction qui échoue en cours de route laisse les brouillons déjà créés (un brouillon vierge du même site, mot-clé, lieu et langue est toutefois réutilisé).
- **`recherche/serp`** n'est appelée par aucun écran : la fiche (`recherche/fiche`) contient déjà les dix premiers résultats ; la route reste disponible pour un usage direct.
- **Plafond de listes** (100 par site) vérifié sans transaction : deux créations simultanées peuvent le dépasser. Deux listes SANS site peuvent porter le même nom (contrôle applicatif).
- **Plafond d'IA** : deux appels simultanés peuvent chacun passer la vérification ; le dépassement possible est borné par l'estimation d'un appel.
- **`ranked_keywords`** (nombre de mots-clés par page) n'est pas compté dans les estimations de `cost.ts` ; il est estimé à part par `ranked-cost.ts` (`estimateRankedCountCost`, 10 pages au plus).
- **Lisibilité du brief** : le texte des pages concurrentes inclut les titres, alors que le scoreur des notes en direct les exclut ; l'écart peut atteindre quelques points.
- Les identifiants des sujets de brief et des suggestions sont attribués par le moteur, pas par le modèle.

#### Variables d'environnement

| Variable | Rôle |
|---|---|
| `OPENROUTER_API_KEY` | clé d'API OpenRouter, facultative ; sans elle, les actions IA sont désactivées avec un message |
| `SEO_AI_MODEL` | identifiant OpenRouter du modèle ; facultatif (défaut `deepseek/deepseek-v4.1-flash-1017`) ; en commentaire dans `.env.example` |
| `SEO_CHAT_MODEL` | modèle de la discussion avec le superviseur (identifiant OpenRouter), lu à chaque appel ; défaut `anthropic/claude-sonnet-5.5` (`DEFAULT_CHAT_MODEL`, hypothèse H1 en attente de validation). Son tarif doit figurer dans `MODEL_PRICES` (`src/lib/seo/ai/pricing.ts`), sinon il est facturé au tarif le plus élevé connu |
| `OPENROUTER_BASE_URL` | **réservée aux essais** (faux modèle local, `scripts/chat-recette/`). Remplace `https://openrouter.ai/api/v1`. En production, une adresse dont l'hôte n'est ni `localhost`, ni `127.0.0.1`, ni `[::1]` est **ignorée** : la clé ne part alors qu'à OpenRouter. Ailleurs, une adresse qui n'est pas http(s) est refusée (message qui ne reprend pas la valeur lue) |
| `ANTHROPIC_API_KEY` | clé de l'API Anthropic directe (console.anthropic.com), facultative. **Présente : le chat l'utilise** (au lieu d'OpenRouter) ; les autres fonctions IA restent sur OpenRouter. Lue à chaque appel, jamais journalisée ni citée dans une erreur ; envoyée uniquement à `api.anthropic.com` |
| `CHAT_FOURNISSEUR` | `anthropic` ou `openrouter` : force le fournisseur du chat. Facultative ; absente, `ANTHROPIC_API_KEY` non vide choisit Anthropic, sinon OpenRouter. Une autre valeur est ignorée |
| `CHAT_EFFORT` | effort de réflexion du chat sur Anthropic (`low`, `medium`, `high`, `xhigh`, `max`) ; défaut `low`. Facultative |
| `ANTHROPIC_BASE_URL` | **réservée aux essais** (faux serveur local) : remplace `https://api.anthropic.com`. En production, une adresse dont l'hôte n'est ni `localhost`, ni `127.0.0.1`, ni `[::1]` est **ignorée** (la clé ne part qu'à Anthropic) ; une adresse non http(s) est refusée sans être citée |
| `ANTHROPIC_API_VERSION` | en-tête `anthropic-version` ; défaut `2026-10-21`. À ne changer qu'en cas de refus de l'API |
| `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` | déjà utilisées (voir « Suivi des positions et des concurrents ») |

### Alertes, plan d'actions et rapports

Trois volets du module SEO posés ensemble : **alertes** (situations détectées par l'outil, avec un écran et un relais WhatsApp), **plan d'actions** (idées calculées localement, tâches propres au SEO) et **rapports** (modèles de blocs, planification, PDF, envoi). Cette section décrit le schéma, les contrats partagés, les ticks du worker, les messages WhatsApp, les rapports et leurs PDF, les routes d'API, la navigation, les écrans et l'organisation du code.

#### Modèle de données

Migration `20261022120000_seo_alertes_rapports`, **strictement additive** : 9 `CREATE TABLE`, leurs index, et une colonne ajoutée à une table existante. Pour `AlertSettings`, Prisma proposait de reconstruire la table (DROP + RENAME) ; la migration utilise à la place un `ALTER TABLE … ADD COLUMN … DEFAULT true` écrit à la main, sans dérive (`prisma migrate diff --exit-code` ne trouve aucune différence). Les valeurs énumérées (types, statuts, gravités…) sont stockées en **texte** ; leurs listes sont dans les fichiers de contrat (voir plus bas).

| Modèle | Rôle | Unicité | Index | Suppression |
|---|---|---|---|---|
| `SeoAlert` | Alerte enregistrée : une même situation n'existe qu'une fois, remise à jour tant qu'elle dure (`lastSeenAt`), résolue automatiquement (`autoResolved`) ou à la main ; `notifiedAt` pour l'envoi WhatsApp | `dedupKey` | `[siteId, status]` · `[siteId, kind]` · `[ruleId]` | Cascade depuis `Site` ; `ruleId` → `SeoAlertRule` en **SetNull** |
| `SeoAlertRule` | Alerte de positions personnalisée (cible mot-clé ou étiquette, condition, seuil, appareil) | — | `[siteId]` | Cascade depuis `Site` |
| `SeoSiteAlertSettings` | Réglages des alertes d'un site : une ligne par site, créée à la demande (interrupteur général, un interrupteur par type, seuils, étiquette prioritaire) | `siteId` | — | Cascade depuis `Site` |
| `SeoPageProbe` | État de la sonde des pages importantes : une ligne par site et par page (`lastStatus`, `failures` = échecs consécutifs, `lastCheckedAt`, `lastError`) | `[siteId, url]` | — | Cascade depuis `Site` |
| `SeoIdea` | Idée du plan d'actions, calculée localement (type, source, priorité, statut, chiffres qui la justifient dans `rationale`) | `dedupKey` | `[siteId, status]` · `[siteId, type]` | Cascade depuis `Site` |
| `SeoTask` | Tâche du plan d'actions, propre au SEO (sans lien avec le Kanban) | — | `[siteId, status]` · `[siteId, completedAt]` | Cascade depuis `Site` |
| `SeoReport` | Rapport : nom, modèle, blocs (JSON), planification, destinataires (JSON), compte expéditeur, envoi automatique, période | — | `[siteId]` · `[schedule]` · `[senderAccountId]` | Cascade depuis `Site` ; `senderAccountId` → `Account` en **SetNull** |
| `SeoReportRun` | Rapport produit pour une période : statut, résumé, PDF, erreur, date d'envoi | `dedupKey` (rapport + période : pas de double envoi) | `[reportId, createdAt]` · `[siteId, createdAt]` | Cascade depuis `SeoReport` et depuis `Site` |
| `SeoBranding` | Logo et couleurs de la structure : une seule ligne (`id = 1`), créée à la demande | `id` | — | Aucune (réglage global, sans site) |

`AlertSettings.alertSeo` (booléen, vrai par défaut) est l'interrupteur général SEO des alertes WhatsApp (voir plus bas).

Points à connaître :
- **`SeoTask.dueDate`** est un texte `AAAA-MM-JJ` : jour calendaire sans fuseau, comme les autres dates du module SEO. Le Kanban stocke `Milestone.dueDate` en `DateTime` à minuit UTC : l'écart est voulu, les tâches SEO n'ont pas de projet.
- **`SeoAlertRule.keywordId`** n'a pas de clé étrangère : une règle dont le mot-clé a disparu est ignorée par le moteur.
- **Limites** de 10 règles personnalisées par site et de 20 rapports par site : contrôles applicatifs, pas de contrainte en base.
- **`SeoPageProbe`** garde le compte d'échecs consécutifs de la sonde, donc entre deux passages et après un redémarrage du worker ; l'alerte part après 2 échecs.
- **`SeoTaskReminders` n'existe pas** : le réglage `taskReminders` de `SeoSiteAlertSettings` gouverne les rappels de tâches (veille de l'échéance, puis retard).
- **Logo** de la structure (`SeoBranding.logoData`, base64, 300 Ko au plus) : servi par une route d'image, **jamais inclus dans les DTO**.
- **PDF** d'un rapport : un fichier sous `data/` ; le chemin `pdfPath` n'est jamais renvoyé aux écrans.

#### Contrats partagés

Trois fichiers fixent l'interface entre les moteurs, les routes et les écrans : `src/lib/seo/alerts/types.ts`, `src/lib/seo/actions/types.ts` et `src/lib/seo/reports/types.ts`. TypeScript pur, zod pour les entrées, **aucun import serveur** (utilisables côté navigateur). Chacun a son `types.test.ts`.

- **Alertes** (`alerts/types.ts`) : les 7 types par défaut (`DEFAULT_ALERT_KINDS`) plus `custom` et `digest` (`ALERT_KINDS`), leurs libellés français, les gravités et les statuts (OPEN / SEEN / RESOLVED) ; les interrupteurs (`ALERT_SWITCH_KEYS`) et la correspondance type → interrupteur (`ALERT_KIND_SWITCH`) ; le format de `SeoAlert.detail` (`AlertDetail`, `parseAlertDetail`, `serializeAlertDetail`) ; les schémas des réglages du site et des règles personnalisées (10 par site au plus, `MAX_ALERT_RULES_PER_SITE`), les DTO et les schémas de changement de statut et de liste ; les **clés de dédoublonnage** `pageErrorKey`, `positionDropKey`, `leaveTop10Key`, `competitorAheadKey`, `newKeywordsKey`, `trafficDropKey`, `newBlockingIssueKey`, `customAlertKey`, `digestKey` et `taskReminderKey`. La même chaîne sert de `SeoAlert.dedupKey` et de `PendingAlert.key` du moteur WhatsApp ; elle commence par `seo:`, ne contient aucun « : » dans ses morceaux variables (`keyPart`) et **change quand la situation change** (autre semaine de relevé, autre audit, autre incident).
- **Plan d'actions** (`actions/types.ts`) : 7 types d'idée, sources, priorités et statuts (NEW / TASKED / DISMISSED) avec leurs libellés ; `ideaDedupKey` ; types, priorités et statuts de tâche (TODO / DOING / DONE) et origines (`idea`, `audit_issue`, `alert`, `manual`) ; DTO et schémas de création, de modification et de liste d'une tâche, de conversion d'une idée ; `taskFromIdea` et `taskFromAlert` (pré-remplissage) ; `nextCompletedAt` (`completedAt` posé au passage à « Fait », retiré à la réouverture) ; `isTaskOverdue` et `isTaskDueTomorrow` ; `TaskMarker { date, label, taskId }` et `taskMarkers` (repères des tâches faites sur les courbes).
- **Rapports** (`reports/types.ts`) : blocs en **union discriminée** (`metric`, `table`, `line`, `bar`, `donut`, `heading`, `text`, `image`) ; catalogue des sources avec mesures et dimensions autorisées (`SOURCE_MEASURES`, `SOURCE_DIMENSIONS`) ; périodes (`periodFor`, `previousPeriod`, `blockPeriod`) ; les 6 modèles prêts (`REPORT_TEMPLATES`) ; planification (`nextDueAt`, `lastDueAt`, `dueRunFor`, `reportRunKey`) ; schémas de création et de modification ; DTO ; branding (couleurs `#RRGGBB`, logo PNG / JPEG / SVG de 300 Ko au plus ; le **nettoyage du SVG se fait côté serveur**, le contrat ne fait que le contrôle de contenu). Règles de planification : échéance à 07:00 heure du serveur, le lundi pour l'hebdomadaire, le 2 du mois pour le mensuel (avec le mois écoulé) ; un rapport créé après sa dernière échéance ne la rattrape pas ; après un arrêt du worker, **seule la dernière échéance** est produite.

Toute évolution de ces contrats passe d'abord par ces fichiers.

#### Ticks du worker et branchement dans le moteur d'alertes

- **Trois ticks du worker**, branchés dans `src/worker/index.ts` (les fonctions y sont importées sous d'autres noms : `evaluateSeoAlerts`, `probeSeoPages`, `produceSeoReports`), chacun avec un drapeau anti-chevauchement (convention existante) et un premier passage au démarrage. Chacun renvoie le nombre d'éléments traités ; le worker n'écrit dans le journal que si ce nombre est supérieur à 0 :
  - `seoAlertsTick()` (`src/lib/seo/alerts/tick.ts`, **toutes les 5 minutes**) : pour chaque site non archivé, calcule une empreinte à partir de quelques agrégats (`tick-fingerprint.ts`). Si elle a changé depuis le dernier passage réussi, lance les évaluateurs des positions (`rank-eval.ts`), de Search Console (`gsc-eval.ts`) et de l'audit (`audit-eval.ts`), puis crée, met à jour, rouvre ou résout les `SeoAlert` (`store.ts`). Après l'échec d'un évaluateur, l'empreinte n'est pas gardée et ses alertes ne sont pas résolues : nouvelle tentative au passage suivant. Ce tick ne touche jamais aux alertes « page en erreur ».
  - `seoPageProbeTick()` (`src/lib/seo/alerts/probe-tick.ts`, **toutes les 30 minutes**) : sonde l'accueil, puis les pages des mots-clés suivis (20 au plus par site, `selectProbePages`), en HEAD puis en GET (corps limité à 64 Ko), derrière la garde SSRF, 3 pages à la fois, 10 secondes de délai maximum. Une alerte n'est levée qu'après 2 échecs consécutifs (`PROBE_FAILURES_BEFORE_ALERT`). Si l'alerte « page en erreur » est éteinte pour un site, la sonde supprime les lignes de ce site et résout ses alertes ouvertes.
  - `seoReportsTick()` (`src/lib/seo/reports/tick.ts`, **toutes les 5 minutes**) : crée les brouillons des rapports planifiés dont l'échéance est passée, puis reprend au plus 5 rapports par passage (PDF, envoi automatique). Les nouveaux essais sont espacés de 5 minutes, puis de 30 minutes, avec 3 essais au plus ; un rapport encore en attente 3 jours après sa création passe en échec, avec le message « Échec : le rapport n'a pas pu être produit dans le délai. ».
- **Branchement dans `collectAlerts`** (`src/lib/alerts/engine.ts`) : `collectSeoAlerts(settings, { now, since, appUrl })` (`src/lib/seo/alerts/collect.ts`, détaillé dans « Messages WhatsApp des alertes SEO ») est appelée si `settings.alertSeo`, dans un `.catch` comme YouTube : une panne SEO n'empêche pas les autres alertes. `AlertKind` reçoit `seo` ; `SECTIONS` (`src/lib/alerts/rules.ts`) reçoit la section « 🔎 SEO » après YouTube et avant « À venir ». Le moteur WhatsApp garde le dédoublonnage (`AlertLog.dedupKey`), le regroupement, les heures calmes et la limite de 6 messages par heure.
- **Deux niveaux d'interrupteur** : `AlertSettings.alertSeo` (général, écran « Alertes » existant) et, par site, `SeoSiteAlertSettings.enabled` plus un interrupteur par règle.
- **Usage IA `report`** : ajouté à `AI_USAGES` (`src/lib/seo/ai/types.ts`) pour le résumé des rapports (libellé « Résumé de rapport »), compté dans le plafond mensuel de l'IA.
- **Courbes** : `TrendChart` accepte `markers?: { date: string; label: string }[]` (ligne verticale discrète à la date de l'axe la plus proche, libellé dans l'infobulle et dans le tableau pour lecteurs d'écran). La fonction pure `placeMarkers` (`src/components/seo/ui/chart-math.ts`) ignore un marqueur hors de la fenêtre affichée et regroupe les marqueurs tombant sur un même point. Les écrans y passent les `TaskMarker` des tâches faites. L'option `snapWindowDays` de `placeMarkers` (prop `markerSnapDays` de `TrendChart`) rattache un repère au point précédent s'il tombe dans les N jours qui le suivent (6 sur les courbes hebdomadaires de positions). La liste des tâches est limitée à 500 lignes côté écran (`TASKS_LIMIT`, tâches non faites en premier) alors qu'un site peut en avoir 2 000.

#### Messages WhatsApp des alertes SEO

`collectSeoAlerts` (`src/lib/seo/alerts/collect.ts`) fournit au moteur WhatsApp (`src/lib/alerts/engine.ts`, toutes les 30 secondes) les alertes SEO à envoyer. Elle ne renvoie rien si l'interrupteur général `AlertSettings.alertSeo` est éteint. Le dédoublonnage (`AlertLog.dedupKey`), les heures calmes et la limite de 6 messages par heure restent ceux du moteur.

Une situation n'est collectée que si elle est `OPEN`, n'a pas encore de `notifiedAt`, a été constatée depuis la fenêtre du moteur (12 heures au plus), appartient à un site non archivé, et son interrupteur (site ou règle) est allumé.

- **Une alerte seule** tient en 2 ou 3 lignes : `🔴 Site — titre` (icône 🔴 critique, 🟠 à surveiller, ℹ️ information ; le nom du site est tronqué à 60 caractères, le titre à 140), puis, si le détail porte une valeur « avant → après », la ligne `avant → après unité` (200 caractères au plus), puis le lien `<APP_URL>/seo/<siteId>/alertes`.
- **Dans un message groupé**, chaque alerte tient en **une seule ligne** : `• ` suivi de la première ligne (`• 🔴 Site — titre`), sous l'intitulé « 🔎 SEO » (après YouTube, avant « À venir »). Le moteur garde 8 lignes au total, toutes sections confondues ; au-delà, il ajoute la ligne `… et N autres` (ou `… et 1 autre`).
- **Plafond par cycle** : 5 alertes individuelles au plus (`MAX_INDIVIDUAL`), classées par gravité (critique, à surveiller, information), puis par date de première constatation, puis par clé. Les suivantes forment **une seule** ligne de débordement, au texte exact `…et N autres alertes SEO : <lien>` (`…et 1 autre alerte SEO : <lien>` pour une seule). Le lien est `<APP_URL>/seo/<siteId>/alertes` si toutes les alertes résumées viennent du même site, sinon `<APP_URL>/seo`. `N` est le nombre d'alertes résumées par cette ligne, plafonné à 100 (`MAX_OVERFLOW_IDS`) ; les autres attendent un cycle ultérieur. Le moteur lit au plus 200 alertes par cycle (`MAX_READ`).
- **Clé de déduplication `seo:more`** (`src/lib/seo/alerts/overflow-key.ts`) : `seo:more:<n>:<id>.<id>…`, où `n` est le nombre d'identifiants listés (100 au plus) et où les identifiants sont ceux des `SeoAlert` résumés, séparés par un point (lettres et chiffres seulement). La clé est journalisée dans `AlertLog` comme les autres ; elle porte la liste exacte des alertes résumées, de sorte qu'une alerte nouvelle ne fait jamais marquer par erreur une alerte qui n'est pas partie.
- **`notifiedAt` et journal.** La collecte n'écrit jamais `notifiedAt` au moment de l'envoi. À chaque collecte, une synchronisation (`syncNotified`, 500 alertes au plus) pose `notifiedAt` (date du journal) sur les alertes dont la clé a un journal `AlertLog` en statut `SENT` ; pour une clé `seo:more`, elle le pose sur les identifiants listés dans la clé. Une alerte notifiée n'est plus collectée. Une alerte rouverte après résolution garde son `notifiedAt` : elle n'est pas renvoyée.
- **Échecs.** Si l'envoi échoue, le moteur inscrit `FAILED` (essais +1) pour chaque clé du message, puis réessaie jusqu'à 3 fois, avec 5 minutes d'écart au minimum. La collecte **écarte avant le classement** les alertes dont le dernier journal est `FAILED` et qui ont été tentées il y a moins de 5 minutes ou ont déjà 3 essais : elles ne prennent pas une des 5 places. Conséquence : une alerte dont les trois essais ont échoué reste ouverte dans l'écran Alertes, mais n'est plus envoyée par WhatsApp jusqu'à la fin de la fenêtre de 12 heures.
- **Rappels et rapports** (après la ligne de débordement, dans le même bloc « SEO », sans le plafond de 5) :
  - `collectTaskReminders()` (`src/lib/seo/actions/reminders.ts`) : pour les sites dont les alertes et les rappels de tâches sont actifs, chaque tâche non faite est rappelée la veille de son échéance (« 📅 Plan d'actions SEO — échéance demain »), puis en retard, jusqu'à 7 jours après l'échéance (« ⏰ Plan d'actions SEO — tâche en retard »). Clés `seo:task_due_soon:<taskId>:<échéance>` et `seo:task_overdue:<taskId>:<échéance>`. 10 rappels au plus par site et par cycle.
  - `collectReportNotifications()` (`src/lib/seo/reports/notifications.ts`) : rapports planifiés produits depuis la fenêtre du moteur, avec « 📑 … prêt à relire » (rapport qui attend la personne), « 📨 … envoyé » ou « ⚠️ … » (échec). Clés `seo:report_ready:<runId>`, `seo:report_sent:<runId>` et `seo:report_failed:<runId>`. Les rapports produits à la demande ne notifient pas, et le texte ne contient ni adresse e-mail, ni chemin de fichier, ni message technique.
  - Chacune des deux sources est dans son propre `try/catch` : une panne de l'une n'empêche ni l'autre ni les alertes ci-dessus.

#### Rapports, PDF et Chromium

- **Stockage** (`src/lib/seo/reports/pdf/store.ts`) : un PDF par rapport produit, dans `<REPORTS_DIR>/<siteId>/<runId>.pdf`. La variable `REPORTS_DIR` est facultative ; sans elle, le dossier est `data/reports` sous le dossier de travail du processus, soit `/app/data/reports` dans le conteneur. Dans `docker-compose.yml`, `/app/data` est le volume `mission-control-data`, qui survit aux recréations du conteneur. L'écriture est atomique (fichier temporaire puis renommage) et aucun chemin de fichier ne sort dans les DTO. Un PDF absent répond 404 (« Ce rapport n'a pas de PDF. »).
- **Suppression.** Supprimer un rapport supprime les PDF de ses rapports produits, puis le rapport (`deleteReport`, `src/lib/seo/reports/service.ts`). Supprimer un site supprime le dossier `<REPORTS_DIR>/<siteId>/` après la base (`deleteSite`, `src/lib/seo/sites.ts`) ; un échec disque est journalisé sans bloquer la suppression du site.
- **Chromium.** Le PDF est produit par un Chromium sans tête, piloté par `puppeteer-core` (chargé seulement à la demande) dans `src/lib/seo/reports/pdf/launcher.ts`. Le chemin est celui de la variable `AUDIT_CHROMIUM_PATH` (vide : `/usr/bin/chromium`), trouvé par `resolveChromiumPath` (`src/lib/seo/audit/render-path.ts`). S'il n'existe pas, la production est refusée avec le message « La production du PDF demande Chromium, introuvable sur ce serveur (variable AUDIT_CHROMIUM_PATH). » : 503 à la demande, et un essai du rapport planifié. L'image Docker installe Chromium et définit `AUDIT_CHROMIUM_PATH=/usr/bin/chromium` ; une image construite avec `INSTALL_CHROMIUM=0` ne produit donc aucun PDF.
- **Garanties du lancement** : aucune requête réseau hors `data:`, JavaScript désactivé dans la page, un seul navigateur à la fois, délai total de 60 secondes (lancement compris), navigateur toujours fermé (au besoin arrêté de force). Les messages d'erreur sont en français, sans chemin ni contenu du rapport.
- **Essais.** Un rapport planifié dont la production ou l'envoi échoue reste en attente d'un nouvel essai, repris selon la cadence du tick des rapports ; l'envoi manuel reconstruit le PDF avant d'envoyer.

#### Navigation et écrans

Entrées « Alertes », « Actions » et « Rapports » (désormais active, plus « Bientôt ») entre Rédaction et Paramètres, qui reste en dernier, dans `src/components/seo/shell/nav-items.ts`. Pages `src/app/seo/[siteId]/{alertes,actions,rapports}/` (`layout.tsx`, `loading.tsx`, `error.tsx` avec la prop `retry`, `page.tsx`) et `rapports/[reportId]/page.tsx`. Depuis un rapport précis, le changement de site retombe sur la liste des rapports du nouveau site.

#### Routes d'API

Règles communes : connexion obligatoire ; isolation par site (`siteId`), une ressource d'un autre site répond 404 ; réponses en `Cache-Control: no-store` (sauf le logo, `private, max-age=300`) ; erreurs au format `{ error: "message français" }` ; corps lus avec un plafond (`readBoundedJson` de `src/lib/seo/audit/score-route.ts`) : 16 Ko pour les alertes, les règles et le résumé d'un rapport, 64 Ko pour le plan d'actions, 1,6 Mo pour la création et la modification d'un rapport (`src/app/api/seo/[siteId]/rapports/limits.ts`), 600 Ko pour le réglage « Structure ». Jamais de secret dans les réponses ni les journaux. Sur un site archivé, les écritures du plan d'actions répondent 409 (code `site_archived`) ; les routes d'alertes et de rapports n'en tiennent pas compte, les collectes des alertes ignorent en revanche les sites archivés.

**Alertes** (`/api/seo/[siteId]/alertes/**`)

| Méthode et route | Paramètres ou corps | Réponse | Erreurs notables |
|---|---|---|---|
| `GET alertes` | `status` (OPEN, SEEN, RESOLVED), `kind`, `severity` (info, warning, critical), `from` et `to` (AAAA-MM-JJ, bornes incluses, sur la dernière constatation), `page` (défaut 1), `limit` (1 à 200, défaut 50) | `{ alerts, total, page, pageSize }` : ouvertes d'abord, puis gravité, puis dernière constatation | 400 (paramètre inconnu ou répété, date invalide), 404 |
| `PATCH alertes/[alertId]` | `{ status }` (OPEN, SEEN, RESOLVED) | `{ alert }` | 400, 404 |
| `GET alertes/reglages` | | `{ settings }` (valeurs par défaut sans ligne) | 404 |
| `PUT alertes/reglages` | corps partiel : seuls les champs fournis changent | `{ settings }` complets | 400 |
| `GET alertes/regles` | | `{ rules }` | 404 |
| `POST alertes/regles` | règle : cible (mot-clé ou étiquette), condition, seuil, appareil | 201 `{ rule }` | 400 (mot-clé d'un autre site), 409 (10 règles au plus) |
| `PATCH alertes/regles/[ruleId]` | corps partiel | `{ rule }` | 400, 404 |
| `DELETE alertes/regles/[ruleId]` | | `{ ok: true }` ; les alertes déjà créées sont conservées | 404 |

**Plan d'actions** (`/api/seo/[siteId]/actions/**`)

| Méthode et route | Paramètres ou corps | Réponse | Erreurs notables |
|---|---|---|---|
| `GET actions/idees` | `type`, `status`, `priority`, `limit` (1 à 200) ; `sans_actualisation=1` | `{ ideas, refreshed }`, priorité haute d'abord ; les idées sont actualisées avant la lecture si la dernière actualisation a plus de 6 heures (`refreshed: true`) | 404 |
| `GET actions/idees/[ideaId]` | | `{ idea }` | 404 |
| `PATCH actions/idees/[ideaId]` | `{ status }` : `DISMISSED` (écartée) ou `NEW` (rétablie) | `{ idea }` | 404, 409 (idée déjà transformée en tâche) |
| `POST actions/idees/[ideaId]/tache` | corps facultatif (responsable, échéance, priorité) | 201 `{ task, idea }` | 404, 409 (idée déjà transformée) |
| `POST actions/idees/actualiser` | corps vide accepté | `{ summary, ideas }` | 404 |
| `GET actions/marqueurs` | `from` et `to` (AAAA-MM-JJ, obligatoires ; 800 jours au plus) | `{ markers }` : tâches « Fait » de l'intervalle | 400, 404 |
| `GET actions/taches` | `status`, `type`, `priority`, `limit` (1 à 500) | `{ tasks }`, non faites d'abord | 404 |
| `POST actions/taches` | création de tâche | 201 `{ task }` | 409 (2 000 tâches au plus par site) |
| `GET actions/taches/[taskId]` | | `{ task }` | 404 |
| `PATCH actions/taches/[taskId]` | modification partielle | `{ task }` ; `completedAt` posé au passage à « Fait », effacé à la réouverture | 404 |
| `DELETE actions/taches/[taskId]` | | `{ deleted: true }` | 404 |
| `POST actions/taches/depuis-alerte` | `{ alertId }` | 201 `{ task, created: true }`, ou 200 `{ task, created: false }` si une tâche non faite existe déjà pour cette alerte | 404 (alerte d'un autre site ou inconnue) |
| `POST actions/taches/depuis-audit` | `{ issueId }` (entier positif) | 201 `{ task, created: true }`, ou 200 `{ task, created: false }` de même | 404 (problème d'un autre site ou inconnu) |

**Rapports** (`/api/seo/[siteId]/rapports/**`)

| Méthode et route | Paramètres ou corps | Réponse | Erreurs notables |
|---|---|---|---|
| `GET rapports` | | `{ reports }` : chaque rapport avec son dernier rapport produit (`lastRun`) | |
| `POST rapports` | création (`reportCreateSchema`) | 201 `{ report }` | 400 (compte expéditeur inconnu), 409 (20 rapports au plus par site) |
| `GET rapports/[reportId]` | | `{ report }` | 404 |
| `PATCH rapports/[reportId]` | modification partielle (`reportUpdateSchema`) | `{ report }` | 400, 404 |
| `DELETE rapports/[reportId]` | | `{ ok: true }` ; supprime aussi les rapports produits et leurs PDF | 404 |
| `GET rapports/[reportId]/apercu` | `debut` et `fin` (AAAA-MM-JJ, les deux ou aucun) | page HTML isolée (CSP `sandbox`, sans script), sans résumé IA ni coût | 400, 404 |
| `GET rapports/[reportId]/runs` | `limite` (1 à 200, défaut 50) | `{ runs }`, du plus récent au plus ancien | 400, 404 |
| `POST rapports/[reportId]/runs` | corps facultatif `{ debut, fin }` (les deux ou aucun) ; sans corps, période du modèle | 201 `{ run }` ; rapport produit à la demande, sans notification | 400, 404, 502 (PDF impossible), 503 (Chromium absent) |
| `GET rapports/[reportId]/runs/[runId]` | | `{ run }` | 404 |
| `PATCH rapports/[reportId]/runs/[runId]` | `{ summary }` | `{ run }` ; le PDF est refait au mieux | 404, 409 (rapport déjà envoyé) |
| `GET rapports/[reportId]/runs/[runId]/pdf` | | le PDF en téléchargement (`application/pdf`) | 404 (pas de PDF) |
| `POST rapports/[reportId]/runs/[runId]/envoi` | | `{ run }` ; envoi au compte expéditeur, PDF joint | 400 (pas de compte expéditeur ou de destinataire), 409 (déjà envoyé ou envoi en cours), 502 (envoi refusé, réessayable) |

**Réglage « Structure »** (`/api/seo/branding`)

| Méthode et route | Paramètres ou corps | Réponse | Erreurs notables |
|---|---|---|---|
| `GET /api/seo/branding` | | `{ branding }`, sans le contenu du logo | |
| `PUT /api/seo/branding` | nom, couleurs `#RRGGBB`, logo (objet), retrait du logo (`null`) ou inchangé (champ absent) | `{ branding }` | 400 (logo de plus de 300 Ko, fichier non valide, SVG refusé après nettoyage) |
| `GET /api/seo/branding/logo` | | l'image du logo (son type MIME, `Cache-Control: private, max-age=300`, CSP `sandbox`) | 404 (pas de logo) |

#### Organisation du code

| Volet | Fichier ou groupe | Rôle |
|---|---|---|
| Fondations | `prisma/` (migration `20261022120000_seo_alertes_rapports`) | Schéma des 9 tables et de la colonne `AlertSettings.alertSeo` |
| | `src/lib/seo/{alerts,actions,reports}/types.ts` et leurs `types.test.ts` | Contrats partagés (voir « Contrats partagés ») |
| | `src/lib/seo/ai/types.ts` | Usage IA `report` |
| | `src/worker/index.ts` | Branchement des trois ticks (démarrage et intervalles) |
| | `src/lib/alerts/{engine,rules}.ts` | Moteur WhatsApp : appel de `collectSeoAlerts`, section « 🔎 SEO » |
| | `src/lib/schemas.ts`, `src/app/api/alerts/route.ts`, `src/components/alerts/alerts-view.tsx` | Interrupteur général SEO des alertes WhatsApp |
| | `src/components/seo/ui/{trend-chart.tsx,chart-math.ts}` | Repères datés des courbes (prop `markers`) |
| | `src/components/seo/shell/{nav-items.ts,seo-nav.tsx}` | Navigation du module SEO |
| Moteur des alertes | `src/lib/seo/alerts/collect.ts` | `collectSeoAlerts` : collecte WhatsApp, synchronisation de `notifiedAt`, plafond et débordement |
| | `src/lib/seo/alerts/overflow-key.ts` | Clé `seo:more` de la ligne de débordement (pur) |
| | `src/lib/seo/alerts/tick.ts`, `tick-fingerprint.ts` | Tick d'évaluation (toutes les 5 minutes) et empreinte par site (pur) |
| | `src/lib/seo/alerts/probe-tick.ts`, `probe.ts` | Sonde des pages (toutes les 30 minutes) ; choix des pages, classement et compteur d'échecs (pur) |
| | `src/lib/seo/alerts/rank-data.ts`, `rank-rules.ts`, `rank-eval.ts` | Positions : lecture des relevés, règles pures (chute, sortie du top 10, concurrent devant, règles personnalisées, récapitulatif) et évaluateur |
| | `src/lib/seo/alerts/gsc-rules.ts`, `gsc-eval.ts` | Search Console : baisse de trafic, nouveaux mots-clés dans le top 10 |
| | `src/lib/seo/alerts/audit-eval.ts` | Audit : nouveau problème bloquant, par comparaison de deux audits |
| | `src/lib/seo/alerts/eval-types.ts` | Candidats et clés à garder, partagés entre évaluateurs et `store.ts` |
| | `src/lib/seo/alerts/store.ts` | `reconcileAlerts` et `loadOpenAlerts` : création, mise à jour, réouverture ou résolution des `SeoAlert` |
| | `src/lib/seo/alerts/queries.ts`, `list-query.ts` | Liste paginée et filtrée, changement de statut, comptage des ouvertes ; validation des paramètres de la liste |
| | `src/lib/seo/alerts/rules-admin.ts`, `site-settings.ts` | Règles personnalisées (10 au plus par site) et réglages par site |
| | `src/lib/seo/alerts/*.test.ts` | Tests unitaires et d'intégration (non listés un par un) |
| Moteur du plan d'actions | `src/lib/seo/actions/generators-audit.ts`, `generators-content.ts`, `generators-search.ts` | Idées calculées localement : à partir du dernier audit ; GA4 et rédaction ; Search Console, positions et éléments de la page de résultats |
| | `src/lib/seo/actions/idea-candidate.ts`, `refresh.ts` | Idée candidate et clé de dédoublonnage ; actualisation des idées, déclenchée à la lecture de la liste quand la dernière date de plus de 6 heures (`refreshIdeasTick` n'est pas appelé par le worker) |
| | `src/lib/seo/actions/ideas.ts`, `tasks.ts` | Lecture, écartement et rétablissement des idées ; service des tâches (création depuis une idée, une alerte ou un problème d'audit) |
| | `src/lib/seo/actions/markers.ts`, `rationale-labels.ts` | Repères des tâches « Fait » sur les courbes ; libellés des justifications (pur) |
| | `src/lib/seo/actions/reminders.ts` | Rappels d'échéance des tâches, branchés dans `collectSeoAlerts` |
| | `src/lib/seo/actions/types.ts` | Contrat du plan d'actions (voir « Contrats partagés ») |
| | `src/lib/seo/actions/*.test.ts` | Tests unitaires et d'intégration (non listés un par un) |
| Moteur des rapports et du PDF | `src/lib/seo/reports/service.ts`, `dto.ts` | Création, lecture, modification et suppression des rapports (et de leurs PDF) ; lignes vers les DTO, sans chemin de PDF |
| | `src/lib/seo/reports/produce.ts`, `run-state.ts` | Production (aperçu, à la demande, planifiée), envoi manuel, lecture du PDF ; états et essais (pur) |
| | `src/lib/seo/reports/tick.ts` | Tick des rapports (toutes les 5 minutes) : échéances, reprise, abandon après 3 jours |
| | `src/lib/seo/reports/summary.ts` | Résumé de cinq phrases par l'IA, à partir de chiffres agrégés |
| | `src/lib/seo/reports/deliver.ts` | Envoi par e-mail, PDF joint |
| | `src/lib/seo/reports/notifications.ts` | Notifications WhatsApp des rapports (prêt, envoyé, en échec) |
| | `src/lib/seo/reports/branding.ts`, `sanitize-svg.ts` | Logo et couleurs de la structure ; nettoyage du SVG (liste blanche) |
| | `src/lib/seo/reports/types.ts` | Contrat des rapports (voir « Contrats partagés ») |
| | `src/lib/seo/reports/data/resolve.ts` | Résolution d'un rapport : une fonction par source ; une source en échec donne un bloc vide |
| | `src/lib/seo/reports/data/common.ts`, `helpers.ts`, `types.ts` | Boîte à outils des sources datées, outils purs, données prêtes à dessiner |
| | `src/lib/seo/reports/data/{alerts,audit,speed,tasks}.ts` | Sources datées : alertes, audit technique, vitesse, plan d'actions |
| | `src/lib/seo/reports/data/{gsc,ga4,ranks,competitors}.ts` | Sources de données : Search Console, GA4, positions, concurrents |
| | `src/lib/seo/reports/render/html.ts` | Rendu HTML pur d'un rapport (page A4, sans ressource externe) |
| | `src/lib/seo/reports/render/{charts,styles,format,escape,types}.ts` | Graphiques SVG en ligne, feuille de style, formatage, échappement, entrée du rendu |
| | `src/lib/seo/reports/pdf/launcher.ts` | Chromium sans tête : HTML vers PDF A4 (voir « Rapports, PDF et Chromium ») |
| | `src/lib/seo/reports/pdf/store.ts` | Stockage des PDF sur disque (`<siteId>/<runId>.pdf`) |
| | `src/lib/seo/reports/*.test.ts` | Tests unitaires et d'intégration (non listés un par un) |
| Écrans : alertes | `src/components/seo/alerts/alerts-screen.tsx`, `alerts-list.tsx`, `alert-card.tsx`, `alerts-logic.ts` | Écran Alertes (onglets Alertes, Réglages, Règles), liste filtrable, carte d'une alerte, logique pure des filtres et des liens |
| | `src/components/seo/alerts/alert-settings-panel.tsx`, `settings-logic.ts` | Réglages du site : interrupteurs et seuils |
| | `src/components/seo/alerts/alert-rules-panel.tsx`, `alert-rule-form.tsx`, `rules-logic.ts` | Règles personnalisées |
| | `src/components/seo/alerts/alerts-api.ts`, `api-types.ts`, `api-source.ts` | Accès réel aux routes `alertes/**` ; `USE_DEMO_DATA` vaut `false` |
| | `src/components/seo/alerts/alerts-demo.ts`, `demo-alerts-list.ts`, `demo-alert-settings.ts` | Données de démonstration, utilisées par les tests seulement |
| Écrans : plan d'actions | `src/components/seo/actions/actions-screen.tsx`, `ideas-tab.tsx`, `ideas-logic.ts` | Écran Actions (onglets Idées et Tâches) ; onglet Idées : cartes, filtres, création de tâche |
| | `src/components/seo/actions/tasks-tab.tsx`, `tasks-logic.ts`, `task-card.tsx`, `task-dialogs.tsx` | Onglet Tâches : colonnes, carte, formulaires et suppression |
| | `src/components/seo/actions/actions-api.ts`, `api-types.ts`, `api-source.ts` | Accès réel aux routes `actions/**` ; `USE_DEMO_DATA` vaut `false` |
| | `src/components/seo/actions/actions-demo.ts`, `demo-ideas.ts`, `demo-tasks.ts` | Données de démonstration, utilisées par les tests seulement |
| Écrans : rapports | `src/components/seo/reports/reports-screen.tsx`, `reports-list.tsx`, `reports-list-logic.ts` | Liste des rapports et création à partir d'un modèle |
| | `src/components/seo/reports/report-screen.tsx`, `report-editor.tsx`, `block-config.tsx`, `editor-logic.ts` | Page d'un rapport (onglets Contenu, Aperçu, Envoi, Historique) ; éditeur par blocs |
| | `src/components/seo/reports/report-preview-panel.tsx` | Aperçu du rapport enregistré, sur une période, dans un cadre isolé |
| | `src/components/seo/reports/send-settings.tsx`, `send-settings-logic.ts` | Destinataires, compte expéditeur, envoi automatique |
| | `src/components/seo/reports/runs-history.tsx`, `runs-logic.ts` | Rapports produits : résumé, PDF, envoi manuel |
| | `src/components/seo/reports/branding-section.tsx`, `branding-logic.ts`, `branding-api.ts` | Réglage « Structure » (logo, couleurs) |
| | `src/components/seo/reports/reports-api.ts`, `api-types.ts`, `api-source.ts` | Accès réel aux routes `rapports/**` et `branding` ; `USE_DEMO_DATA` vaut `false` |
| | `src/components/seo/reports/reports-demo.ts`, `branding-demo.ts`, `demo-preview.ts` | Données de démonstration, utilisées par les tests seulement |
| Écrans : autres | `src/lib/seo/dashboard.ts` | `loadOpenAlertsBlock` (bloc « Alertes ouvertes », 5 au plus) et `safeTaskMarkers` (repères des tâches sur les courbes ; une panne ne fait pas échouer la page) |
| | `src/lib/seo/dashboard*.ts` (autres fichiers) | Calculs, filtres et vue d'ensemble du tableau de bord (voir « Tableau de bord ») |
| | `src/components/seo/dashboard/open-alerts-block.tsx`, `overview-sections.tsx` | Bloc « Alertes ouvertes » et sections de la vue d'ensemble |
| | `src/app/seo/[siteId]/{alertes,actions,rapports}/**` | Pages, layouts, chargements et erreurs |
| | `src/app/api/seo/[siteId]/{alertes,actions,rapports}/**`, `src/app/api/seo/branding/**` | Routes d'API (voir « Routes d'API ») |
| | `src/components/seo/sites/**`, `src/lib/seo/sites.ts` | Compteur d'alertes ouvertes sur la carte du site (`countOpenAlerts`, appelé par `dashboard.ts`) ; PDF supprimés avec le site (`deleteSite`) |
| | `src/app/seo/[siteId]/parametres/` | Section « Structure » (logo et couleurs) des Paramètres |
| | `src/components/seo/{dashboard,positions,search-console,trafic}/**` | Branchement des repères dans les composants qui appellent `TrendChart` |
| | `src/components/seo/audit/**` | Bouton « Créer une tâche » par problème d'audit |

**Propriété des fichiers.** Les fondations sont posées : elles ne se modifient plus, sauf évolution du contrat. Le moteur des alertes peut modifier `src/lib/seo/rank-collect.ts` et `src/lib/seo/audit/job-run.ts` pour une évaluation après un relevé ou un audit, mais **préfère une évaluation à chaque tick** (le tick relit les derniers relevés et audits). Le moteur des rapports peut modifier `src/lib/email/compose.ts` et `src/lib/email/send.ts` (pièces jointes, expéditeur système).

Un besoin de schéma ou de contrat hors de ces fichiers se signale à la personne qui tient les fondations au lieu d'être contourné.

### Phase 2 : fondations communes

Le lot 0 de la phase 2 a posé tout ce qui est partagé par les quatre fonctions ci-dessous : le schéma, la navigation et les écrans coquilles. Les quatre lots n'ont plus à toucher à `prisma/schema.prisma` ni à `nav-items.ts`.

Migration `20261024090000_seo_phase2`, **strictement additive** : 8 `CREATE TABLE`, leurs index, et 5 colonnes nullables ajoutées (`AuditPage.schemaItems`, `SeoWritingDocument.wpPostId`, `wpPostUrl`, `wpStatus`, `wpSentAt`), sans `DROP`, `RENAME` ni réécriture de table. Les valeurs énumérées sont stockées en texte ; leurs listes vivent dans le fichier `types.ts` de chaque lot. Toutes les tables dépendent d'un site en `onDelete: Cascade` (directement, ou par leur instantané, leur relevé ou leur audit), sauf `SeoAiVisibilityResult.promptId` (`SetNull` : supprimer une invite garde l'historique, grâce à `promptText`).

| Modèle | Rôle | Unicité et index |
|---|---|---|
| `AuditStructuredIssue` | Problème de données structurées d'une page d'un audit (type, propriété, gravité `error`/`warning`, `code` de règle, syntaxe, message, valeur bornée) | `[auditId, severity]` · `[auditId, type]` · `[pageId]` |
| `SeoBacklinkSnapshot` | Relevé de backlinks d'un site, à la demande : totaux, dofollow/nofollow, rang brut du domaine (0-1000), JSON des répartitions, coût | `[siteId, date]` |
| `SeoBacklink` · `SeoReferringDomain` | Liens et domaines référents d'un instantané | `[snapshotId, sourceRank]` · unique `[snapshotId, domain]` · `SeoReferringDomain [snapshotId, rank]` |
| `SeoAiPrompt` | Invite suivie (20 au plus par site, limite dans le code) ; origine `manual` ou `keyword` | unique `[siteId, text]` · `[siteId, active]` |
| `SeoAiVisibilityRun` | Relevé de visibilité : modèles, devis, coût réel, état `state` (`RUNNING`/`DONE`/`STOPPED`/`FAILED`), invites figées au lancement (`promptsSnapshot`), devis (`estimatedCostUsd`) | `[siteId, startedAt]` · `[state]` |
| `SeoAiVisibilityResult` | Une réponse (invite × modèle) : domaine cité, nommé, rang de la source, extrait borné, sources et concurrents en JSON | unique `[runId, promptId, model]` · `[promptId, createdAt]` |
| `SeoWordPressConnection` | Connexion WordPress d'un site (URL, identifiants chiffrés par `encryptJson`, catégorie par défaut, dernier test) | unique `siteId` |

**Navigation.** Entrées « Backlinks » (`/seo/[siteId]/backlinks`) et « Visibilité IA » (`/seo/[siteId]/visibilite-ia`) entre Rédaction et Alertes (`nav-items.ts`, icônes dans `seo-nav.tsx`). « Données structurées » est le septième sous-onglet d'Audit (`audit-tabs-logic.ts`, segment `donnees-structurees`). WordPress est une section des Paramètres (`#wordpress`) et des boutons de l'éditeur de Rédaction ; « Visibilité IA » est un second encart de la section IA des Paramètres (`#ia`). Les libellés de dépense des services Backlinks sont dans `spend-summary-core.ts` (service de dépense `backlinks`, « Backlinks et autorité de domaine »).

**Coquilles.** Les pages, `loading`, `error` (prop `retry`) et composants coquilles ont été posés par le lot 0 ; chaque lot remplace la coquille de son dossier : `src/components/seo/audit/structured/structured-screen.tsx`, `backlinks/backlinks-screen.tsx`, `ai-visibility/ai-visibility-screen.tsx` et `ai-visibility-settings-section.tsx`, `wordpress/wordpress-settings-section.tsx`.

### Contrôle des données structurées

Validation **locale** (aucun appel externe) des blocs JSON-LD, microdata et RDFa trouvés par le robot d'audit, selon les propriétés requises et recommandées par Google pour les résultats enrichis. Onglet « Données structurées » de l'audit (`/seo/[siteId]/audit/donnees-structurees`).

**Extraction** (`crawl-html.ts`, `structured-extract.ts`, `structured-doc.ts`). Le collecteur est branché sur le flux htmlparser2 de `extractHtml` : JSON-LD (blocs multiples, `@graph`, tableaux, `@id` référencés, `@context`), microdata (`itemscope`/`itemprop`, sans `itemref`) et RDFa simple (vocabulaire schema.org seulement). Les éléments sont gardés sous forme **bornée** dans `AuditPage.schemaItems` (JSON d'un `SchemaDoc`, jamais le HTML) : 80 éléments, 600 nœuds, profondeur 8, chaînes de 400 caractères, 30 000 caractères par page (`SCHEMA_LIMITS`, `structured-types.ts`). `null` = page sans extraction (audit antérieur à la phase 2, page non HTML ou en erreur) ; un document vide = page lue sans donnée. `schemaTypes` et `schemaInvalidCount` restent inchangés (les contrôles existants `home-no-structured-data`, `schema-types-detected`, `schema-jsonld-invalid` et `site-no-organization-schema` s'en servent toujours). `parseSchemaDoc` ne lève jamais.

**Validateur** (`structured-rules.ts` : règles sous forme de tables ; `structured-validate.ts` : `validateStructuredData`, pur et déterministe). Types : Organization, LocalBusiness (+ sous-types usuels), WebSite, WebPage, Article/BlogPosting/NewsArticle, Product + Offer + AggregateRating + Review, FAQPage, BreadcrumbList, Person, Event, JobPosting, Recipe, VideoObject, Service, Course ; les nœuds imbriqués sont validés selon leur propre type. Sept sortes de constat (`StructuredKind`) : propriété requise absente, recommandée absente, valeur invalide (adresse, date ISO 8601, durée, prix, devise ISO 4217, note hors intervalle, entiers, disponibilité), `@context` absent ou erroné, doublon (même entité deux fois ou en deux syntaxes), incohérence (dates inversées, compteur nul avec note, positions non consécutives, adresse relative, renvoi « # » introuvable), JSON illisible. Un type inconnu n'est pas validé. Au plus 3 constats identiques par code et par page. Hypothèse : pour les Article, `headline` est traitée comme requise.

**Contrôles du catalogue** (`checks-catalog.ts`, rapport « Balisage », `checks-logic-structured.ts`) : `schema-required-missing`, `schema-invalid-value`, `schema-context-invalid` (Erreurs), `schema-recommended-missing`, `schema-inconsistent` (Avertissements), `schema-duplicate` (Remarque). Le catalogue compte désormais **116 contrôles** (26 Erreurs, 58 Avertissements, 32 Remarques). Ce sont des contrôles de page ordinaires : un `AuditIssue` par page et par contrôle (détail : nombre, types, cinq exemples), donc comptés dans les compteurs et le score de santé, activables et réglables par site. Le JSON illisible reste porté par `schema-jsonld-invalid`. La validation d'une page est mémoïsée (`structuredFindingsForPage`).

**Détail par constat** (`AuditStructuredIssue` : page, type, propriété, gravité `error`/`warning`, `code` stable `<sorte>:<Type>.<propriété>`, syntaxe, message français, valeur bornée à 200 caractères). Écrit par `checks-run.ts` dans la transaction qui remplace les `AuditIssue` (finalisation comme réévaluation) : seuls les contrôles activés produisent des lignes, la gravité vaut `error` quand le niveau effectif du contrôle est Erreur, `warning` sinon (`structuredRowsFor`). Plafonds : 40 lignes par page, 30 000 par audit. Supprimées en cascade avec la page ou l'audit.

**Routes d'API** (`/api/seo/[siteId]/audit/donnees-structurees/`, mêmes conventions que l'audit : `Cache-Control: no-store`, `audit` par défaut = dernier audit réussi non purgé, 404 site ou page inconnus, 409 audit non terminé ou purgé) :

| Méthode et route | Paramètres | Rôle |
|---|---|---|
| `GET /` | `audit` | Synthèse : `hasDetail`, pages avec / sans données, erreurs, avertissements, tableau par type (pages, erreurs, avertissements). Audit ancien : `hasDetail: false` et `message` « relancez l'audit » |
| `GET problemes` | `audit`, `type`, `gravite`, `syntaxe`, `page` (sous-chaîne d'adresse), `numero`, `taille` (200 au plus) | Constats filtrés et paginés, erreurs d'abord |
| `GET page` | `audit`, `url` (obligatoire) | Détail d'une page : éléments lisibles, constats, `truncated`, `schemaInvalidCount` |
| `GET export` | mêmes filtres | CSV des constats (UTF-8 BOM, séparateur `;`, anti-injection de formule, 50 000 lignes au plus, `X-Export-Truncated`) |

**Écran** (`src/components/seo/audit/structured/`) : `structured-screen.tsx` (client), `structured-screen-logic.ts` (adresses d'API, filtres, pagination) et `structured-logic.ts` (logique pure partagée avec les routes : requête, synthèse par type, lecture humaine d'un document, lignes CSV). Cartes de synthèse, tableau par type (un clic filtre les problèmes), problèmes filtrables par type, gravité, syntaxe et adresse, détail d'une page, export CSV, message « relancez l'audit » pour un audit ancien.

**Réutilisation.** Rien dans les rapports PDF mensuels (plus tard). Aucun appel réseau : tout est calculé à partir de l'exploration.

### Publication WordPress

Un texte de la rédaction au statut **Validé** peut être envoyé vers le WordPress du site, **toujours en brouillon** : l'humain le publie dans WordPress. Le module passe par l'API REST de WordPress avec un **mot de passe d'application** (WordPress › Utilisateurs › Profil), jamais par le mot de passe du compte.

- **Connexion par site** (Paramètres › WordPress, table `SeoWordPressConnection`, une ligne par site) : adresse, utilisateur et mot de passe d'application. Utilisateur et mot de passe sont chiffrés ensemble (`encryptJson`, colonne `credentialsEnc`) et **ne sont jamais renvoyés** : l'écran ne reçoit que `configured`, l'adresse, la catégorie par défaut et le dernier test. Changer l'adresse oblige à ressaisir les identifiants (ils ne suivent jamais vers une autre cible). « Tester la connexion » appelle `GET /wp-json/wp/v2/users/me` (avec repli `?rest_route=` si les permaliens ne sont pas propres) et traduit les échecs : 401, droits insuffisants, mots de passe d'application désactivés, API REST désactivée, adresse qui n'est pas WordPress, redirection, certificat, DNS, délai.
- **Envoi** (`POST .../redaction/documents/{docId}/publier`) : titre du texte, HTML nettoyé par `sanitizeEditorHtml` (puis garde-fou supplémentaire), extrait saisi dans la fenêtre d'envoi (prérempli par le premier paragraphe, car le document ne stocke pas de méta description), catégories et étiquettes (existantes ou créées par leur nom). Le suivi est dans `SeoWritingDocument` (`wpPostId`, `wpPostUrl` = écran de modification WordPress, `wpStatus`, `wpSentAt`). Un **second envoi met à jour le même article** (sans jamais envoyer de champ `status`). Si l'article a été publié, planifié ou rendu privé dans WordPress, l'envoi est **refusé sans écriture** (`ALREADY_LIVE`) ; s'il a été supprimé ou si l'adresse WordPress a changé, l'écran propose « Envoyer comme nouvel article » (`POST_GONE`). Avant toute création (étiquettes comprises), l'article précédent est relu : s'il n'est plus brouillon ou en attente, rien n'est écrit ni créé dans WordPress. Un texte de plus de 500 000 caractères est refusé (jamais tronqué). Un verrou en mémoire évite deux envois simultanés du même texte (valable pour un seul processus).
- **Garde réseau** (`transport.ts`, calquée sur `fetch-guard.ts` dont elle réutilise `isBlockedAddress`) : https obligatoire (l'en-tête d'autorisation n'est jamais envoyé en clair) ; adresses non publiques refusées après résolution DNS unique et validée de toutes les adresses (pas de « DNS rebinding ») ; ports 80 et 443 ; redirections **jamais suivies** ; certificat toujours vérifié ; délai de 15 s ; réponse bornée à 2 Mio après décompression ; aucun cookie. Les adresses locales (`localhost`, `127.0.0.1`) ne sont acceptées qu'**hors production** (`NODE_ENV`).
- **Erreurs et journaux** : toutes les erreurs sont des `WordPressError` à code stable et message français sans secret ; aucun `console.*` dans le module ; le contenu renvoyé par WordPress est traité comme une donnée non fiable (seuls `id`, `status`, `link`, `name`, `slug` validés sont gardés, le détail d'erreur est nettoyé et tronqué). Les routes ne répondent jamais 401 pour un échec côté WordPress (l'écran y verrait une session expirée) : 400 (adresse), 422 (données refusées), 409 (déjà publié / introuvable), 502 (le reste).
- **Routes** : `GET/PUT/DELETE /api/seo/{siteId}/wordpress`, `POST /api/seo/{siteId}/wordpress/test` (200 avec `ok: false` + `code` pour tout échec côté WordPress ; 400 pour un corps invalide ou si rien n'est enregistré), `GET /api/seo/{siteId}/wordpress/terms`, `GET/POST /api/seo/{siteId}/redaction/documents/{docId}/publier`. **Site archivé** : l'enregistrement, le test avec identifiants saisis et l'envoi sont refusés en 409 (sans appel WordPress) ; la lecture, la suppression de la connexion et le test de la connexion enregistrée restent possibles, et l'état d'envoi renvoie `canSend: false`.
- **Organisation du code** : `src/lib/seo/wordpress/` = `types.ts` (contrats et codes d'erreur), `site-url.ts` (normalisation de l'adresse), `transport.ts` (HTTP gardé), `client.ts` + `errors.ts` (API REST), `article.ts` (texte → article), `schemas.ts` (corps zod), `service.ts` (base, chiffrement, envoi), `route-kit.ts`, `fake-wordpress-server.ts` (faux serveur des tests). `src/components/seo/wordpress/` = `WordPressSettings` (Paramètres) et `WordPressPublish` (bouton et fenêtre d'envoi, affichés par `export-menu.tsx` de l'éditeur).
- **Limites connues** : contenu envoyé en HTML simple (pas de blocs Gutenberg) ; une mise à jour ne peut pas vider les catégories ou étiquettes ; pas d'image mise en avant ; la liste des catégories et étiquettes est limitée aux 300 premiers éléments (3 pages de 100).

### Backlinks et autorité de domaine

Page `/seo/[siteId]/backlinks` : liens entrants, domaines référents, répartition des ancres, nouveaux et perdus entre deux relevés, autorité du domaine et comparaison avec les concurrents suivis. Source : **API Backlinks de DataForSEO** (même client, mêmes identifiants, même compteur et même plafond de 50 $ par mois que le reste). **Cette API demande peut-être une souscription DataForSEO séparée** : si le compte ne l'a pas, l'appel échoue avec le code `subscription` (code DataForSEO 40204 ou message citant « subscription »), traduit en 403 `subscription_missing` ; l'écran affiche un message clair et reste utilisable avec les instantanés déjà enregistrés. L'**autorité 0-100** est le `rank` DataForSEO (0-1000) divisé par 10, affiché « Autorité du domaine (estimation DataForSEO) » : une estimation, pas une mesure officielle.

**À la demande uniquement.** Aucun relevé automatique (ni worker, ni lecture de page) : un relevé coûte environ 0,15 $ (résumé 0,02 $ ; domaines référents, liens, ancres : 0,02 $ + 0,00003 $ par ligne ; historique ≈ 0,02 $), tarifs d'estimation dans `config.ts` (`BACKLINKS_*`, `estimateBacklinksCost`). Les `GET` ne facturent jamais. L'écran affiche le **devis ligne par ligne** (lignes déjà en cache à 0 $), demande une confirmation du montant, puis envoie `maxCostUsd` : si le devis recalculé le dépasse, 409 `cost_changed`. Cache de **30 jours** dans `SeoLabsCache` (types `bl_summary`, `bl_domains`, `bl_links`, `bl_anchors`, `bl_history` ; cible = domaine, `domaine|limit=N` ou `domaine|months=12` ; lieu 0, langue `und`) ; « Forcer l'actualisation » ignore le cache. Chaque réponse est écrite dans le cache dès son arrivée : après un échec en cours de route (réseau, plafond), le nouvel essai ne repaie pas ce qui l'a été. L'historique est facultatif (un échec est toléré). Les appels identiques simultanés sont partagés (`shareInFlight`). Service de dépense : `backlinks` (« Backlinks et autorité de domaine »).

**Instantanés.** Un relevé réussi est enregistré (`SeoBacklinkSnapshot` + `SeoBacklink` + `SeoReferringDomain`) : date AAAA-MM-JJ (UTC) = jour de la dernière collecte, totaux (inconnu = 0 en base), `domainRank` brut (0-1000), JSON `breakdown` (`SnapshotDistributions` : ancres par catégorie marque / adresse nue / générique / mot-clé / autre, ancres principales, pays, extensions, types de lien, historique mensuel, troncatures). Lignes gardées : 500 domaines référents et 1 000 liens au plus (les mieux classés). Un relevé entièrement servi par le cache ne crée rien si un instantané du même jour existe (`created: false`) ; un relevé payant le même jour **remplace** l'instantané du jour. **Rétention : 12 instantanés par site** (les plus anciens supprimés avec leurs lignes, en cascade). **Nouveaux et perdus** : comparaison des listes de deux instantanés ; comme elles sont tronquées, elle est signalée **approximative** (`approximate`) dès qu'un côté est tronqué.

**Comparaison avec les concurrents.** Un résumé (0,02 $) par concurrent suivi (10 au plus), à la demande, avec son propre devis et sa propre confirmation ; le site est lu depuis son dernier instantané. Les domaines sans donnée sont listés comme « sans donnée ».

**Routes** (`src/app/api/seo/[siteId]/backlinks/`, réponses `no-store`, erreurs `{ error, code? }`) :

| Route | Rôle |
|---|---|
| `GET …/backlinks` | aperçu (`BacklinksOverview`) : instantanés, répartitions, comptes nouveaux/perdus, devis, dépense, concurrents ; **jamais d'appel facturé**, fonctionne sans identifiants ni souscription |
| `POST …/backlinks/releve` | `{ maxCostUsd, actualiser? }` : exécute le relevé, enregistre l'instantané, renvoie `SurveyResponse` |
| `GET …/backlinks/domaines`, `…/liens` | listes paginées (`releve`, `q`, `tri`, `ordre`, `page`, `taille` ≤ 100 ; `dofollow` pour les liens) |
| `GET …/backlinks/ecarts` | `genre=liens\|domaines`, `sens=nouveaux\|perdus` : dernier relevé contre le précédent |
| `GET` / `POST …/backlinks/concurrents` | comparaison d'autorité : GET lit le cache et le devis, POST `{ maxCostUsd, actualiser? }` lance les résumés manquants |
| `GET …/backlinks/export?type=` | CSV (BOM, `;`, formules neutralisées) : `domaines`, `liens`, `ancres`, `nouveaux-perdus`, `concurrents`, `evolution` ; ne facture jamais |

Codes d'erreur : 402 `cap_reached` (plafond), 403 `subscription_missing`, 409 `cost_changed` / `site_archived` / `no_data`, 503 `not_configured`, 400 `invalid_param`, 404 `snapshot_not_found`, 502 (échec DataForSEO, message traduit sans identifiant).

**Code.** `src/lib/dataforseo/` : `backlinks-types.ts` (contrat), `backlinks-parse.ts` (analyseurs défensifs), membre `backlinks` du client (`summary`, `referringDomains`, `backlinks`, `anchors`, `history`, plafond vérifié avant l'envoi, coût réel enregistré). `src/lib/seo/backlinks/` : `types.ts`, `authority.ts`, `anchors.ts`, `diff.ts`, `compare.ts`, `snapshot-codec.ts`, `export.ts`, `cost.ts` (devis), `survey.ts` (relevé cache d'abord), `retention.ts`, `store.ts` (Prisma), `deps.ts`, `service.ts`. Écran : `src/components/seo/backlinks/` (`backlinks-screen.tsx`, cartes, courbe, panneau de relevé, tableaux, ancres, nouveaux et perdus, comparaison, export). Tests sans réseau (transport et client simulés) ; intégration sur base temporaire.

**Limites.** Les formes de réponse et les tarifs de l'API Backlinks sont d'après la documentation DataForSEO : **à confirmer au premier appel réel** (correction dans `backlinks-parse.ts`, jamais dans les contrats). Le classement des ancres est heuristique (marque d'après le nom et le domaine du site, mots-clés suivis, liste de mots génériques).

### Visibilité dans les IA

Mesure si le site (et les concurrents suivis) sont **cités par des IA qui consultent le web**. On pose une question (une « invite ») à plusieurs modèles via **OpenRouter** (même client, même compteur de dépense IA et même plafond mensuel de 30 $ que la rédaction) et on regarde si le domaine figure dans les **sources** de la réponse et/ou est **nommé dans son texte**. Le relevé est **à la demande uniquement** (jamais automatique : coût), avec un devis affiché avant confirmation.

**Modèles.** Par défaut `perplexity/sonar`, `openai/gpt-4o-mini-search-preview` et `google/gemini-2.5-flash:online`. La variable `SEO_AI_VISIBILITY_MODELS` (identifiants OpenRouter séparés par des virgules, 6 au plus, identifiants invalides ignorés, liste vide = défaut) les remplace . Elle figure dans `.env.example`. Libellés : `modelLabel` (`models.ts`).

**Appel au modèle.** `aiSearch` (`src/lib/seo/ai/client.ts`, ajout rétrocompatible) : appel texte non streamé, SANS `response_format`, qui rend `{ text, citations, usage, model, truncated }`. Il réutilise la clé, le contrôle de plafond, les réessais et l'enregistrement du coût RÉEL (`usage.cost`, qui inclut les frais de recherche web) du client existant. Les citations sont lues par `extractWebCitations` (`ai/web-citations.ts`) de façon défensive : `message.annotations[].url_citation`, `citations` (forme Perplexity), `search_results`. **Les formes de réponse d'OpenRouter sont à confirmer au premier appel réel** (aucun appel réel dans les tests) ; la correction se fait dans `web-citations.ts` ou `client.ts`, jamais dans les contrats. La dépense est comptée sous l'usage `visibility` (« Visibilité IA ») ; le contrôle de plafond du client ne connaît pas les frais de recherche, d'où le garde-fou du devis ci-dessous.

**Modèle de données** (migration du lot 0) : `SeoAiPrompt` (invite : texte, actif, origine `manual` / `keyword`, unique `[siteId, text]`), `SeoAiVisibilityRun` (relevé : modèles, nombre d'invites, `promptsSnapshot` JSON des invites figées au lancement, `estimatedCostUsd`, `costUsd`, `state` RUNNING / DONE / STOPPED / FAILED, `error`), `SeoAiVisibilityResult` (réponse : unique `[runId, promptId, model]`, `promptId` nul si l'invite a été supprimée depuis — `promptText` garde le texte —, `cited` = domaine dans les sources, `mentioned` = domaine ou marque nommé dans le texte, `sourceRank`, `excerpt` borné à 600 caractères, `sources` et `competitors` en JSON, `state` OK / FAILED, `error`). Suppression d'un site : tout part en cascade.

**Invites.** 20 au plus par site, 5 à 300 caractères, doublons refusés (casse, accents et ponctuation ignorés, `promptKey`), activables / désactivables. L'**import** transforme les mots-clés suivis (`SeoKeyword` au statut TRACKED, 100 au plus) en invites (`keywordToPromptText`), dans la limite de la place restante.

**Devis et refus.** `getQuote` : invites actives × modèles, coût estimé PRUDENT par appel (`estimateCallCostUsd` : sonar 0,015 $, gpt-4o-mini-search 0,04 $, gemini-2.5-flash:online 0,03 $ — estimations d'après les tarifs publics, à confirmer ; TOUT autre modèle, y compris un autre `:online`, est compté à 0,50 $ par réponse, estimation volontairement haute signalée à l'écran par `describeUnknownModels` ; le coût réel est celui compté au compteur, avec un plancher égal à l'estimation quand OpenRouter ne rapporte pas `usage.cost`) et reste du plafond mensuel. Refus dans cet ordre (`checkQuote`) : aucune invite (400 `no_prompts`), aucun modèle (400 `no_models`), clé absente (503 `not_configured`), plafond (402 `cap_reached`), coût plus élevé que le devis confirmé (409 `cost_changed`). Site archivé : 409 `site_archived` pour toute écriture et tout lancement ; relevé déjà en cours pour le site : 409 `run_running`.

**Exécution et reprise** (`runner.ts`, `service.ts`). Le relevé tourne dans le processus du serveur web SANS bloquer la réponse (202) ; un registre en mémoire (posé sur `globalThis`, comme `src/lib/db.ts`, pour survivre au rechargement de module) interdit deux relevés simultanés d'un même site. Le verrou du site est posé de façon synchrone à l'entrée de `startRun` et de `resumeRun` (mêmes verrou et exclusion) et libéré dans un `finally` couvrant toutes les sorties. Les couples (invite × modèle) sont traités **un par un**, la réponse enregistrée dès qu'elle arrive. Avant chaque appel, le reste du plafond est comparé au coût estimé. Erreur fatale (clé absente ou refusée, plafond, crédit épuisé, annulation) : le relevé passe à STOPPED, reprenable. Erreur ponctuelle (délai, réseau, réponse invalide) : le couple est enregistré en FAILED (avec le coût déjà facturé quand le fournisseur a répondu puis refusé, `AiError.costUsd`) et on continue ; après 4 échecs de suite le relevé s'arrête. **Reprise EXPLICITE seulement** (`POST releves` avec `resumeRunId`) : seuls les couples non obtenus (absents ou FAILED) sont rejoués, sur les invites figées dans `promptsSnapshot` : ce qui est déjà payé n'est jamais repayé. Un relevé RUNNING en base sans exécution dans le processus (redémarrage) est présenté STOPPED et reprenable ; la lecture ne modifie jamais la base. Fin : DONE si tous les couples sont réussis, sinon STOPPED avec un message. **Annulation** : `POST releves/[runId]/annuler` (`cancelRun`) interrompt l'appel en cours par signal d'annulation ; le relevé passe STOPPED (message « Relevé annulé… »), reprenable ; 409 `run_not_running` si le relevé n'est pas actif dans ce processus. Le DTO d'un relevé porte `resumeEstimateUsd` (devis des réponses manquantes) et `cancellable`.

**Analyse d'une réponse** (fonctions pures de `src/lib/seo/ai-visibility/`). `sources.ts` nettoie les adresses (http/https seulement, identifiants et paramètres de suivi retirés, dédoublonnage, 12 au plus, repli sur les liens du texte si le modèle ne rend aucune citation) ; `detect.ts` cherche le domaine (sous-domaines acceptés, jamais `autreexemple.com` pour `exemple.com`, pas d'adresse e-mail) dans les sources puis dans le texte, et les noms de marque d'au moins 4 caractères (nom du site, nom des concurrents) ; `excerpt.ts` produit un extrait en texte brut ; `analyze.ts` assemble le tout (site : source / texte / les deux / aucun, rang de la première source ; concurrents suivis trouvés, 10 au plus). **Une réponse de modèle est une donnée non fiable** : jamais exécutée, jamais rendue en HTML ou en Markdown, jamais recopiée dans une consigne.

**Aperçu et relevés partiels.** Score, tendance et historique ne sont comparés qu'entre relevés COMPLETS (DONE). Quand le dernier relevé avec réponses n'est pas complet, il est affiché « Relevé partiel » (score, matrice et part de voix de ce relevé), sans tendance ni relevé précédent ; l'historique ne contient que des relevés complets, un point par date à l'écran (le dernier du jour).

**Invites : concurrence.** Création, modification et import passent par un verrou asynchrone par site (file de promesses sur `globalThis`) avec relecture du nombre (20 au plus) et des doublons (`promptKey`) dans le verrou ; une violation de l'unicité en base (P2002) donne 409 `duplicate_prompt`. Une invite doit contenir au moins une lettre ou un chiffre.

**Calculs** (`scores.ts`). Score de visibilité = part des réponses exploitables (hors échecs) où le site est cité (dans les sources OU nommé dans le texte), global et par modèle ; tendance = écart en points avec le relevé précédent (stable sous 1 point) ; **part de voix** = présences d'un domaine suivi (site compris) / total des présences des domaines suivis, une présence par réponse ; matrice invite × modèle (cité, non cité, échec, en attente).

**Routes d'API** (`/api/seo/[siteId]/visibilite-ia/…`, `visibilityHandler` de `route-kit.ts` : erreurs `{ error, code }`, sans cache, isolation par site, corps bornés).

| Route | Méthodes | Réponse |
|---|---|---|
| (racine) | GET | `VisibilityOverviewDto` : invites, modèles, relevé affiché et précédent, relevé en cours ou interrompu, score global et par modèle, tendance, historique, matrice, part de voix |
| `devis` | GET | `{ quote, block }` : devis du prochain relevé et motif de blocage éventuel |
| `releves` | POST `{ maxCostUsd?, resumeRunId? }` | 202 `{ run }` ; sans `resumeRunId`, lance un relevé (devis confirmé en `maxCostUsd`) ; 400, 402, 404, 409, 503 |
| `releves/[runId]` | GET | `{ run }` : état, progression (`succeeded`, `failed`, `total`), coût, `resumable`, `resumeEstimateUsd`, `cancellable` |
| `releves/[runId]/annuler` | POST | 200 `{ run }` ; 404 ; 409 `run_not_running` |
| `invites` | GET ; POST `{ text }` | `{ prompts }` ; 201 `{ prompt }` (409 `duplicate_prompt`, `prompts_full`) |
| `invites/import` | POST (corps vide) | `{ added, skippedDuplicates, skippedNoRoom, prompts }` |
| `invites/[promptId]` | PATCH `{ text?, active? }` ; DELETE | `{ prompt }` ; `{ deleted: true }` |
| `reponses/[resultId]` | GET | détail d'une réponse (extrait, sources, concurrents) |
| `export` | GET `?releve=` | CSV (BOM, « ; », formules neutralisées, 5 000 lignes au plus) du relevé demandé ou du dernier |

**Écran** (`/seo/[siteId]/visibilite-ia`, `src/components/seo/ai-visibility/`). `AiVisibilityScreen` rend `VisibilityScreen` branché sur `createVisibilityApi(siteId)` (`api-source.ts`) : cartes de score (global, par modèle, tendance), courbe d'historique, invites (ajout, modification, activation, suppression, import, compteur n/20), lancement avec devis AVANT confirmation et suivi de la progression toutes les 4 s (75 fois au plus), reprise d'un relevé interrompu, tableau invite × modèle, détail d'une réponse (extrait en texte brut avec la mention « à vérifier »), part de voix, export CSV. Les données de démonstration (`demo.ts`) ne servent qu'aux tests. L'encart « Visibilité IA » de la section IA des Paramètres (`ai-visibility-settings-section.tsx`) liste les modèles, l'état de la clé et le coût d'un relevé complet.

**Limites connues.**
- **Formes de réponse supposées** : celles d'OpenRouter (annotations, `citations`) et les coûts par appel sont à confirmer au premier appel réel.
- **Registre et verrous en mémoire** : propres à un processus, perdus au redémarrage (le relevé devient orphelin et se reprend par `resumeRun`) ; avec plusieurs instances web, deux processus ne se voient pas (deux reprises simultanées, doublons d'invites « normalisés » possibles ; seule l'unicité du texte exact est garantie par la base).
- **Annulation** : un modèle qui ignore le signal plus de 5 s laisse le relevé RUNNING un moment (il s'arrête avant l'appel suivant) ; l'annulation est permise sur un site archivé (arrêter une dépense n'est pas une modification).
- **Reprise** : refusée seulement si le reste du plafond est nul ; le runner revérifie le plafond avant chaque appel.
- **Plafond d'IA** : deux appels simultanés peuvent chacun passer la vérification (voir « Plafond d'IA » plus haut) ; le garde-fou de l'exécution compare le reste du plafond à l'estimation de chaque appel.
- **Détection de marque** : le nom du site et des concurrents (au moins 4 caractères) est cherché comme mot entier dans le texte ; un nom très courant peut donner un faux positif.
- **Aucune rétention** : les relevés s'accumulent (un relevé pèse au plus 20 invites × 6 modèles de réponses bornées).
- **Aucun test contre OpenRouter** : `fetch` est simulé partout.

### Score d'originalité

Note de 0 à 100 donnée à un texte de rédaction : la part du texte qui n'est PAS reprise (mot pour mot ou presque) d'une source connue. Onglet « Originalité » du panneau latéral de l'éditeur, analyse **à la demande** seulement, **sans IA** (aucun coût OpenRouter). Spécification du chantier : `.orchestration/2026-10-24-seo-originalite/spec.md`.

**Contrat partagé** (`src/lib/seo/originality/types.ts`, constantes et types communs au moteur, au service et à l'interface) ; formes de réponse HTTP et schémas zod dans `src/lib/seo/originality/schemas.ts`. Moteur pur : `src/lib/seo/originality/engine/` (lot 1). Service et routes : `src/lib/seo/originality/` hors `engine/` (lot 2). Interface : `src/components/seo/writing/originality/` (lot 3).

**Modèle de données** (migration additive `20261024140000_seo_originalite`). `SeoOriginalityRun` : un relevé par analyse (`documentId` → `SeoWritingDocument` en cascade, `contentHash` = empreinte du texte analysé, `score`, `level` good / watch / low, `costUsd` réel, `fromCache`, `report` JSON `OriginalityReport`, `createdAt`), index `[documentId, createdAt]`. Dernier relevé + 10 d'historique par texte (rétention par le service). Un relevé est **périmé** (`stale`) quand l'empreinte du texte courant diffère de celle du relevé.

**Dépense.** Seul coût possible : le relevé SERP DataForSEO du mot-clé (0,002 $), compté sous le service `originality_serp` (libellé « Originalité (lecture SERP) » dans le compteur de dépense) ; aucun coût s'il est en cache.

**Routes** (`/api/seo/[siteId]/redaction/documents/[docId]/originalite`) : voir le tableau des routes de la rédaction.
- `GET` : `{ latest, history }` (`stale` calculé contre le texte courant, historique de 10 lignes au plus). Aucune dépense, lisible sur un site archivé.
- `GET /devis` : `{ quote }` = contrat `OriginalityQuote` + `mode` (`full` ou `site_only`), `message` (explique le mode « sans concurrents ») et `block` (`not_configured` 503, `cap_reached` 402, `no_location` 400 : même message que le POST quand ni pays/mot-clé ni autre texte du site ne permettent de comparer). Le relevé SERP en cache est seulement LU (`peekSerpTop10`) : aucun appel réseau, aucune écriture.
- `POST { maxCostUsd }` : `{ run }`. **Ordre des contrôles** : 404 (site, puis texte du site) ; 409 (site archivé `site_archived`, puis verrou `run_running`) ; 400 (corps invalide, texte vide `no_text`, ni pays/mot-clé exploitable ni autre texte du site à comparer `no_location`) ; 503 `not_configured` (DataForSEO absent sans relevé en cache ET aucun autre texte du site à comparer) ; 402 `cap_reached` (plafond mensuel DataForSEO) ; 409 `cost_changed` (le devis dépasse `maxCostUsd` ; corps `{ error, code, quote }`). Les erreurs applicatives portent `{ error, code }` (`OriginalityHttpError`, `route-kit.ts`).

**Service** (`src/lib/seo/originality/service.ts`, dépendances injectables : `ports.ts`).
- Sources : (a) top 10 Google du mot-clé du texte (pays du texte, sinon du site) : cache `SeoLabsCache` 30 jours partagé avec le brief (`serp-source.ts`, même cible), sinon `getSerpTop10` (plafond, dédoublonnage), dépense étiquetée `originality_serp` par un compteur enveloppe ; pages lues par `readCompetitorPages` (garde SSRF), en excluant le site lui-même (domaine, sous-domaines, `sourceUrl` du texte) ; (b) autres textes du site (`SeoWritingDocument`, hors texte analysé et hors `GENERATING`, 25 plus récents d'au moins 80 mots, 60 000 caractères au plus chacun). Identifiants `s1`…`sN`, 35 sources au plus (`sources.ts`).
- **Mode sans concurrents** : sans identifiants DataForSEO et sans relevé en cache (ou sans pays / mot-clé), le calcul se fait contre les seuls textes du site, coût 0 ; le rapport reçoit une entrée `failures` `{ url: "", reason }` qui l'explique et le devis porte `mode: "site_only"`.
- Calcul par `computeOriginality` (moteur pur du lot 1, `compute.ts`). Relevé enregistré avec `contentHash` = sha256 du texte brut normalisé (`fingerprint.ts`) ; **rétention** : 10 relevés par texte, ajout et purge des plus anciens dans une même transaction (`createRunAndPrune`) ; si elle échoue, le relevé (déjà payé) est enregistré seul et la purge est rattrapée au lancement suivant. **Coût** : deux textes qui demandent la même requête SERP au même instant partagent un seul appel (et une seule dépense) ; seul le premier à recevoir le relevé en porte le coût dans son `costUsd`, l'autre est marqué `fromCache`. Textes du site : 200 lus au plus pour pouvoir en retenir 25 d'au moins 80 mots ; une page concurrente qui redirige vers le site lui-même est écartée sur son adresse finale.
- **Verrou** en mémoire par texte (`lock.ts`, registre sur `globalThis`) : une seconde analyse simultanée du même texte reçoit 409 `run_running` ; libéré même si le moteur échoue (rien n'est alors enregistré).
- Aucun texte du document ni secret n'est journalisé ; les textes des pages tierces sont des données (jamais des consignes), extraits bornés à 300 caractères par le moteur.
- Tests : logique pure et service sur données simulées (`*.test.ts`), routes contre une base SQLite temporaire (`originalite/routes.integration.test.ts`), sans aucun appel réseau réel.

**Interface** (`src/components/seo/writing/originality/`). Onglet « Originalité » du panneau latéral (`originality-tab.tsx`, `originality-panel.tsx`) : jauge et rapport (`score-gauge.tsx`, `report-view.tsx`), passages repris et sources (`passages-list.tsx`, `sources-list.tsx`), historique (`history-list.tsx`). Cliquer un passage repris le surligne dans l'éditeur par une décoration TipTap (`originality-highlight-extension.ts`, positions calculées par `highlight-logic.ts`) : le surlignage n'ajoute aucune entrée à l'historique d'annulation de TipTap. Lancer une analyse passe par un devis (`flow.ts`, `quote-card.tsx`) : l'utilisateur confirme le coût affiché, qui part en `maxCostUsd` ; un `block` du devis (type `OriginalityQuoteView` de `schemas.ts`) désactive la confirmation et affiche son message. Un relevé est signalé périmé (`stale-notice.tsx`) quand le texte a changé depuis. Un avertissement non bloquant s'affiche sous le seuil de 60 dans le menu d'export et dans la boîte de publication WordPress, via la prop `notice` (`publication-warning.ts`, `publication-warning-view.tsx`). Les types de l'interface viennent tous de `schemas.ts` ; les réponses sont validées par `parseOriginalityOverview`, `parseOriginalityQuote` et `parseOriginalityRun` (`writing-api.ts`).

#### Réécriture anti-reprise

Propose, pour les passages repris d'un relevé, une réécriture qui supprime la reprise mot pour mot. Rien n'est stocké côté serveur : le texte réécrit n'existe que dans la réponse et dans l'écran.

**Fichiers.** `src/lib/seo/originality/rewrite/{service,prompt,check,quote,schemas,errors,route-kit}.ts` ; routes `POST …/originalite/reecriture/devis` et `POST …/originalite/reecriture` (voir le tableau des routes de la rédaction) ; composants `src/components/seo/writing/originality/rewrite/**` (bouton « Réécrire tous les passages » et bouton par passage, devis, révision avant/après), branchés dans `passages-list.tsx` et `originality-tab.tsx`.

**Ordre des contrôles** (route de réécriture) : 404 (site, texte, relevé), 409 site inactif, 409 `run_stale`, 400, 503, 402, 409 `cost_changed`. Le corps est lu avant la recherche du relevé (un JSON invalide donne 400).

**Fonctionnement.**
- Un seul appel IA groupé pour tous les passages demandés (usage « rewrite »). Les extraits de sources et le texte tiers passent par `wrapUntrusted` : ce sont des données, jamais des consignes.
- Contrôle côté serveur avec le moteur `computeOriginality` : l'extrait de la source et le passage original ne doivent plus partager 8 mots consécutifs ou plus. Les passages qui échouent sont renvoyés ensemble dans UNE retentative groupée ; s'ils échouent encore, la réponse porte `stillCopied: true` pour ce passage.
- Une longueur éloignée de plus de 30 % de l'original et l'absence du mot-clé sont signalées dans la note du passage (sans bloquer).
- Le devis est le pire cas : l'appel initial plus la retentative. Le coût réel est enregistré par le client IA avec `siteId` et `documentId`.

**Côté écran.** Accepter une proposition appelle `selectOriginalityRange` puis `replaceSelection` dans l'éditeur, puis crée une version `AI_COMMAND` libellée « Réécriture anti-reprise » (`editor-screen.tsx`). Un relevé périmé (le texte a changé, y compris par une réécriture acceptée) bloque les nouvelles demandes (409 `run_stale`), mais la révision en cours reste applicable passage par passage.

#### Paraphrase par IA

Détection des **reformulations** d'une source (une phrase dite avec d'autres mots), en option de l'analyse d'originalité : case « Chercher aussi les reformulations » (devis mis à jour). Les reformulations n'altèrent NI la note NI le niveau NI l'avertissement de publication (< 60) : elles forment une section distincte « Reformulations probables ». Usage IA `paraphrase` (compté dans le plafond mensuel d'IA commun, 30 $ par défaut).

**Contrat** : `ParaphrasedPassage` (offsets UTF-16 dans `htmlToText(contenu)`, comme `CopiedPassage`, plus `sourceId`, `excerpt` ≤ 300 caractères et `confidence` 70-100), `ParaphraseAnalysis` (`checked`, `pairsJudged`, `costUsd`, `message`), champs facultatifs `paraphrases` et `paraphraseAnalysis` de `OriginalityReport` (relevés anciens valides, aucune migration : le rapport est du JSON). Sans l'option, le relevé enregistré est identique à celui d'avant (aucune clé de reformulation).

**Module** `src/lib/seo/originality/paraphrase/` (pur sauf `judge.ts`, IA injectable via `AiPort`, aucun appel réel en test) :
- `preselect.ts` — étape 1, SANS IA, déterministe : découpe en phrases (7 à 60 mots, 500 caractères au plus, citations « » ignorées), mots de contenu normalisés avec racinisation légère, index inversé racine → phrases des sources, similarité lexicale (au moins 4 racines communes, recouvrement ≥ 0,45), une seule source par phrase du texte, phrases qui recouvrent un passage déjà repris écartées, copies quasi exactes écartées, **au plus `PARAPHRASE_MAX_PAIRS` = 30 paires**.
- `judge.ts` — étape 2 : un ou deux appels JSON groupés (lots de 15 paires, `aiComplete`, schéma zod strict `{ judgments: [{ id, verdict: paraphrase | distinct, confidence 0-100 }] }`). Les phrases du texte et des sources sont des DONNÉES (`wrapUntrusted`, balises distinctes par phrase), jamais des consignes. Un appel qui échoue garde les jugements déjà obtenus.
- `analyze.ts` — étape 3 : `analyzeParaphrases` (ne lève jamais) garde les paires jugées « paraphrase » avec confiance ≥ `PARAPHRASE_MIN_CONFIDENCE` (70), les convertit en `ParaphrasedPassage` (sans chevauchement entre elles ni avec les passages repris) ; `mergeParaphrases` les ajoute au rapport (et ajoute à `sources` les sources citées seulement par une reformulation) sans toucher à la note, au niveau, aux passages ni aux répétitions.
- `quote.ts` — `estimateParaphraseMaxCostUsd(modèle)` : borne haute fixe (2 appels de 15 paires de taille maximale), calculable avant la lecture des pages concurrentes.

**Service** (`originality/service.ts`). Devis (`GET …/originalite/devis?paraphrase=1`) : `estimatedCostUsd` = part SERP + part IA, la part IA étant donnée par `aiCostUsd`. Le plafond DataForSEO (`cap_reached` 402) se juge sur la part SERP seule ; `cost_changed` (409, avec le devis à jour) se juge sur le total. Si l'IA n'est pas configurée ou si le plafond mensuel d'IA ne couvre pas le coût maximal estimé, les reformulations sont **indisponibles mais rien ne bloque** : le devis l'explique dans `message`, l'analyse exacte se fait quand même et `paraphraseAnalysis` = `{ checked: false, message }`. Lancement (`POST { maxCostUsd, withParaphrase }`) : mêmes contrôles et même ordre qu'avant, puis calcul exact, puis reformulations ; le `costUsd` du relevé est la somme du coût SERP et du coût IA réel. **Un échec de l'IA (ou de l'étape) ne perd jamais le relevé exact** : `checked: false` et un message en français sans secret ; un échec partiel garde les jugements du premier lot. Le relevé relu (`run-mapper.ts`) valide `paraphrases` et `paraphraseAnalysis` (facultatifs).

**Interface** (`src/components/seo/writing/originality/`). Case à cocher (`quote-card.tsx`, `ParaphraseOption`) à l'étape de repos et dans le devis (la basculer redemande le devis : action `requote` de `flow.ts`) ; section « Reformulations probables » (`paraphrase-list.tsx`) entre « Passages repris » et « Répétitions » : phrase du texte, extrait de la source, titre de la source et pastille de confiance, clic = sélection dans l'éditeur ; états vide (« Aucune reformulation probable repérée. »), indisponible ou partiel (avis avec le message du serveur), absent (anciens relevés : rien), périmé (même régime que les passages). Surlignage distinct (bleu ciel ondulé, par `style` de décoration : `originality-highlight-extension.ts`, `originalityParaphraseRanges` de `highlight-logic.ts`) sans toucher à la feuille de style de l'éditeur. Une source citée seulement par des reformulations s'affiche « N reformulations probables » dans la liste des sources.

**Tests** : `paraphrase/*.test.ts` (présélection, jugement avec `AiPort` simulé, analyse, devis), `service.test.ts`, `quote.test.ts`, `run-mapper.test.ts`, `originalite/routes.integration.test.ts` (vraie base SQLite, IA simulée, `fetch` interdit), `originality/paraphrase.test.ts` (composants et logique d'interface).

#### Originalité des pages publiées

Analyse **à la demande** (bouton « Analyser les pages publiées »), **sans IA, sans concurrents, sans coût** : chaque page publiée du site reçoit une note d'originalité (même moteur et mêmes seuils que le score d'un texte : `computeOriginality`, `SCORE_THRESHOLDS`) et la liste de ses doublons internes. Écran `/seo/[siteId]/originalite` (entrée « Originalité » du menu SEO du site).

**Modèle de données** (migration additive `20261024200000_seo_phase3`). `SeoPageOriginalityScan` : un scan par analyse (`siteId` en cascade, `status` RUNNING / DONE / FAILED / CANCELED, `origin` audit / sitemap, `pagesPlanned`, `pagesRead`, `pagesScored`, `error`, `startedAt`, `finishedAt`). `SeoPageOriginality` : un élément par page (`scanId` en cascade, `url`, `title`, `wordCount`, `score` null si page illisible, `level`, `contentHash`, `duplicates` JSON `PageDuplicate[]`, `readError`). Les 5 derniers scans de chaque site sont conservés (`PAGE_SCAN_MAX_SCANS`).

**Sélection** (`src/lib/seo/page-originality/select.ts`). Jusqu'à 100 pages (`PAGE_SCAN_MAX_PAGES`) du dernier `SiteAudit` réussi (`status SUCCESS`, `detailsPurgedAt null`) : `AuditPage` indexable, statut 200, au moins 80 mots, triées par liens entrants décroissants puis profondeur puis URL. Les pages de `contentHash` identique sont gardées **une seule fois** (la première) et signalées comme jumelles (élément créé sans lecture, doublon à 100 %). Sans audit exploitable, repli sur le sitemap du site (`audit/sitemap.ts`, récupérateur sûr, aucun identifiant). Aucune page : 409 `no_pages`.

**Lecture et comparaison.** Lecture par `readSitePage` (garde SSRF, domaine du site seulement), 4 lectures en parallèle au plus et un départ toutes les 250 ms (`reader.ts`). Une page illisible garde son message dans `readError` sans faire échouer le scan. Le préfiltre (`prefilter.ts`) retient pour chaque page au plus 35 sources (`PREFILTER_MAX_SOURCES`) parmi les autres pages lues et les textes de l'éditeur (`createPrismaSiteTextLoader`, 200 au plus), selon le nombre de suites distinctes de 6 mots partagées. `scoring.ts` appelle le moteur et traduit les passages repris en `PageDuplicate` (page ou texte en face, mots partagés, ratio 0-1).

**Scan en arrière-plan** (`service.ts`). `POST` répond 202 tout de suite et le travail continue dans le processus. Un seul scan à la fois par site (verrou en mémoire sur `globalThis`, `lock.ts`, 409 `scan_running`) ; annulable (`CANCELED`, la lecture en vol se termine) ; site archivé 409 `site_archived`. Les scans `RUNNING` absents du registre du processus (serveur redémarré) sont marqués `FAILED` (« Analyse interrompue par un redémarrage du serveur. ») à chaque lecture ou lancement. Les écritures finales de statut sont conditionnelles (seulement si le scan est encore `RUNNING`).

**Routes** (`/api/seo/[siteId]/originalite-pages`) : `GET` (dernier scan, éléments triés/filtrés `sort`, `order`, `level`, `limit`, `offset`, et `history` de 5 scans), `POST` (lancer, 202 `{ scan }`), `GET /[scanId]`, `POST /[scanId]/annuler`. Ordre des contrôles : 404 (site, scan), 409, 400 (paramètres).

**Interface** (`src/components/seo/page-originality/`). Lancement avec explication, progression (`role="progressbar"`, interrogation toutes les 2 s), tableau trié par note croissante avec doublons repliables (lien vers la page ou le texte), filtres, historique des 5 scans, états vide / erreur / échec / annulé, thème sombre, mobile 375 px.

**Tests.** Logique pure et service sur données simulées (`*.test.ts`), un scan complet avec le vrai préfiltre et le vrai moteur, routes contre une base SQLite temporaire (`originalite-pages/routes.integration.test.ts`), rendu serveur des composants ; aucun appel réseau réel.

#### Rapports de contenu et PDF d'originalité

Phase 3, lot 3. Deux volets, sans appel réseau ni IA.

**Nouvelles sources de rapport** (`src/lib/seo/reports/types.ts`, résolveurs dans `reports/data/`) :
- `originality` (« Originalité »), `data/originality.ts` : mesures `avg_score`, `texts_analyzed`, `texts_below_60`, `passages_copied` (dernier `SeoOriginalityRun` de chaque texte du site, état courant, indépendant de la période) et `pages_analyzed`, `pages_with_duplicates`, `page_avg_score`, `page_duplicates` (dernier `SeoPageOriginalityScan` de statut `DONE`). Dimensions `document`, `page`, `level` ; pas de courbe. Seuls scores, niveaux, compteurs, titres et URL sont lus, jamais les extraits ni le contenu des pages.
- `ai_visibility` (« Visibilité dans les IA »), `data/ai-visibility.ts` : `citation_rate` (fraction, comme toutes les unités `percent`), `answers`, `mentions` du dernier relevé terminé ; dimensions `model` et `prompt`.
- `backlinks` (« Liens entrants »), `data/backlinks.ts` : dernier `SeoBacklinkSnapshot` daté au plus tard le dernier jour de la période du bloc ; dimensions `domain` et `date`.
- Sans relevé ni scan : valeurs `null` (jamais 0) et note « Donnée non disponible : … ». Une lecture qui échoue retombe sur la note générique, le rapport se produit quand même.
- Modèle prêt « Contenu et originalité » (`REPORT_TEMPLATES.content`) : titre, mesures des textes, tableau des textes les moins originaux, niveaux, mesures des pages, tableau des pages avec doublons. Le résumé IA et l'envoi par e-mail sont inchangés.

**PDF « Rapport d'originalité » d'un texte** (`src/lib/seo/originality/report-pdf/`) : `GET /api/seo/{siteId}/redaction/documents/{docId}/originalite/rapport-pdf` renvoie le PDF du dernier relevé (`application/pdf`, `no-store`). 404 sans relevé, 503 `pdf_unavailable` sans Chromium (`ReportPdfError` / `PDF_CHROMIUM_MISSING_MESSAGE`), 500 `pdf_failed` sinon. Le HTML (`html.ts`) réutilise les styles, le branding et `escapeHtml` des rapports : note et niveau, jauge SVG, passages repris avec leur source (liens http/https bornés et échappés), reformulations probables si `report.paraphrases` existe (lues par un schéma zod tolérant de `data.ts`), répétitions internes. Si le texte a changé depuis le relevé (empreinte différente), aucun extrait du document n'est affiché. Menu d'export de l'éditeur : entrée « Rapport d'originalité (PDF) », inactive sans relevé, avis si le relevé est périmé (`export-pdf-logic.ts`).

### Superviseur SEO (boîte de réception unique)

**Contrat partagé** : cette section est la référence du superviseur (passage horaire, suivi des PR, intégration et prévisualisation, écran). Les types, constantes et libellés sont dans `src/lib/seo/superviseur/types.ts`.

**Pourquoi.** Les recommandations naissaient dans quatre endroits sans file commune (`SeoIdea`, `SeoAlert`, `SeoTask`, rapport d'un `ClaudeRun`), site par site, sans bouton « appliquer » unique ni suivi des PR par recommandation. Le superviseur les réunit dans **une seule boîte de réception**, tous sites confondus. Il ne **remplace rien** : les idées, alertes, tâches, rapports et le pilote automatique continuent de fonctionner comme avant ; le superviseur les **lit** et alimente sa propre table.

#### Données

| Table | Rôle |
|---|---|
| `SeoRecommendation` | une recommandation : `siteId` (cascade), `source`, `sourceRef`, `fingerprint` (**unique par site**), `title`, `detail`, `rationale`, `pageUrl`, `priority`, `effort`, `kind`, `status`, suivi (`claudeRunId`, `prUrl`, `prNumber`, `prState`, `ciState`, `integrationState`, `integrationBranch`, `previewUrl`), `lastError` (masqué puis borné), `dismissReason` (motif de rejet, 500 caractères au plus, effacé à la réouverture), `reviewState` (revue de la PR : NONE / REVIEW_REQUIRED / APPROVED / CHANGES_REQUESTED), `hasConflicts`, `fixState` (correction automatique de la CI : NONE / QUEUED / RUNNING / SUCCEEDED / FAILED / EXHAUSTED), `seenCount`, `firstSeenAt`, `lastSeenAt`, `decidedAt`. Index `[siteId, status]` |
| `SeoActionRun` | journal de **chaque exécution** d'une recommandation : `kind`, `status` (RUNNING → SUCCEEDED / FAILED / CANCELLED), `startedAt`, `finishedAt`, `log` (borné à `ACTION_LOG_MAX_CHARS`), `costUsd` |
| `SeoSupervisorPass` | journal de **chaque passage** : `startedAt`, `finishedAt`, `sitesChecked`, `newRecommendations`, `updatedRecommendations`, `errors` (une par ligne, bornées), `trigger` AUTO / MANUAL |
| `ProjectRepo` (colonnes ajoutées) | `integrationBranch`, `installCommand`, `buildCommand`, `startCommand`, `previewPort` : tout est facultatif, `NULL` = valeur par défaut du superviseur |

Valeurs énumérées stockées **en texte** (convention du module SEO) ; leurs listes sont des constantes TypeScript dans `types.ts`. `SeoRecommendation.claudeRunId` pointe vers `ClaudeRun` (`SetNull` à la suppression du run). `SeoRecommendation.siteId` est l'identifiant du `Site` du module, pas l'UUID Umami de `ClaudeRun.siteId` et `ProjectRepo.siteId` : la passerelle est `Site.umamiWebsiteId`.

- **Sources** (`source`) : `AUDIT` (problèmes de l'audit technique), `ALERT` (`SeoAlert`), `IDEA` (`SeoIdea`), `AGENT` (recommandations du rapport d'un `ClaudeRun SEO_AUDIT`), `SEARCH_CONSOLE` (requêtes proches de la 1ʳᵉ page, CTR faible…), `POSITIONS` (chutes et sorties du top 10 relevées par DataForSEO), `SUPERVISOR` (constats propres au superviseur : site sans dépôt relié, PR qui attend depuis longtemps…). `sourceRef` garde l'identifiant d'origine pour remonter à la source ; les sources ne sont jamais modifiées par le superviseur.
- **Priorité** : `HIGH`, `MEDIUM`, `LOW`. **Effort** : `SMALL`, `MEDIUM`, `LARGE`.
- **Types d'action** (`kind`) :

| `kind` | Ce que « Appliquer » déclenche |
|---|---|
| `CODE` | délègue à un sous-agent Claude (un `ClaudeRun` ISSUE sur le dépôt du site, `ProjectRepo.siteId`) : issue → branche `claude/issue-N` → **pull request**. Seul type qui passe par PR_OPEN, INTEGRATED, READY_TO_MERGE et MERGED |
| `WORDPRESS_DRAFT` | prépare un texte et l'envoie vers le WordPress du site **toujours en brouillon** (voir « Publication WordPress ») |
| `EXTERNAL_AUTO` | action externe que le superviseur sait exécuter seul avec un service déjà connecté (ex. demander une nouvelle indexation, relancer un relevé) |
| `EXTERNAL_MANUAL` | action que seul l'humain peut faire (fiche Google, annuaire, demande de lien…) : le superviseur affiche la marche à suivre, l'utilisateur la fait puis la marque comme faite |

#### Cycle de vie des statuts

```
PROPOSED ──approuver──► APPROVED ──► IN_PROGRESS ──► PR_OPEN ──► INTEGRATED ──► READY_TO_MERGE ──► MERGED ──► DONE
    │                      │              │               │            │                │
    └──rejeter──► DISMISSED ◄─────────────┴───────────────┴────────────┴────────────────┘        (échec à chaque étape ► FAILED)
FAILED ──réessayer──► APPROVED        DISMISSED ──rouvrir──► PROPOSED
PROPOSED ──source disparue──► RESOLVED ──le problème réapparaît──► PROPOSED (automatique)        RESOLVED ──rejeter──► DISMISSED
```

| De | Vers autorisés |
|---|---|
| `PROPOSED` | `APPROVED`, `DISMISSED`, `RESOLVED` (source disparue : problème d'audit corrigé, alerte résolue ; automatique) |
| `APPROVED` | `IN_PROGRESS`, `DONE` (action faite à la main ou déjà réalisée), `DISMISSED`, `FAILED` |
| `IN_PROGRESS` | `PR_OPEN` (CODE), `DONE` (non-CODE), `APPROVED` (relâchement du verrou quand les plafonds, rejoués juste après la prise, sont dépassés ; ou reprise automatique après un échec passager, au plus 2 fois), `RESOLVED` (CODE seulement : le run Claude s'est terminé sans modifier le code ; son motif est dans `lastError`), `PROPOSED` (EXTERNAL_MANUAL seulement : action « à faire à la main » restée en cours plus de 14 jours sans exécution), `FAILED`, `DISMISSED` |
| `PR_OPEN` | `INTEGRATED`, `MERGED` (l'utilisateur a fusionné la PR lui-même), `FAILED` (PR fermée sans fusion, CI en échec persistant, conflit), `DISMISSED` |
| `INTEGRATED` | `READY_TO_MERGE`, `PR_OPEN` (retirée de l'intégration : conflit, nouveau commit), `MERGED`, `FAILED`, `DISMISSED` |
| `READY_TO_MERGE` | `MERGED`, `INTEGRATED` (nouveau commit : à retester), `PR_OPEN`, `FAILED`, `DISMISSED` |
| `MERGED` | `DONE` |
| `FAILED` | `APPROVED` (réessayer : `lastError` et tous les champs de suivi PR / CI / revue / intégration sont vidés, `claudeRunId` est gardé), `DISMISSED` |
| `DISMISSED` | `PROPOSED` (rouvrir à la main ; le motif de rejet est effacé) |
| `RESOLVED` | `PROPOSED` (le problème réapparaît : l'upsert la **rouvre** automatiquement et efface `lastError` ; exception : une RESOLVED « rien à modifier » confirmée par Claude (marqueur « RIEN À MODIFIER ») n'est pas rouverte pendant 30 jours après sa dernière exécution), `DISMISSED` |
| `DONE` | aucun (état final) |

**Autopilote (extension).** Trois statuts s'ajoutent, réservés aux recommandations `CODE` : `VERIFYING` (depuis `READY_TO_MERGE` et retour vers lui), `DEPLOYING` (depuis `MERGED`, vers `DONE`, `ROLLED_BACK` ou `FAILED`) et `ROLLED_BACK` (vers `PROPOSED` ou `DISMISSED`) ; la fusion y devient automatique pour les sites gérés par l'autopilote. Le détail est dans « Autopilote SEO (autonomie complète) », qui **révise** aussi la table « Frontière production » ci-dessous pour ces sites.

Règles : seules les recommandations `CODE` peuvent atteindre `PR_OPEN`, `INTEGRATED`, `READY_TO_MERGE` et `MERGED`, et seules les non-`CODE` passent directement de `IN_PROGRESS` à `DONE` ; toute autre transition est refusée par `transition()` (`statuts.ts`, pure, qui lève `TransitionRefusee`). `decidedAt` est posé à l'approbation et au rejet, **pas** par `RESOLVED` (décision du système, pas de l'utilisateur) ni par le relâchement `IN_PROGRESS` → `APPROVED`. `DONE` après `MERGED` est posé par le suivi quand la fusion est constatée (le **déploiement reste l'affaire de l'utilisateur**).

#### Déduplication par empreinte

L'empreinte (`empreinte.ts`) est un hachage stable de `site + source + clé normalisée` : la clé est propre à chaque source (règle + sujet, type de contrôle + page…), mise en minuscules, sans accents, espaces réduits, fragment d'URL et barre finale retirés. **Une même situation revue à chaque passage met à jour la ligne existante** (`seenCount + 1`, `lastSeenAt`) et ne crée jamais de doublon. Une recommandation **`DISMISSED`, `DONE` ou `MERGED` n'est jamais rouverte** par un nouveau passage (le rejet de l'utilisateur est respecté) ; une recommandation en cours (`APPROVED` à `READY_TO_MERGE`) ou `FAILED` voit seulement `seenCount` et `lastSeenAt` bouger. Seule une recommandation **`RESOLVED`** est rouverte (`PROPOSED`, signalé par `reopened`) quand sa situation réapparaît. Le texte (titre, détail, motif, priorité, effort, page) n'est rafraîchi que pour `PROPOSED` et `RESOLVED`. Deux sources différentes qui décrivent la même chose donnent deux empreintes : le regroupement entre sources n'est pas fait.

#### Passage horaire

`supervisorTick` (worker, au démarrage puis toutes les heures, verrou local anti-chevauchement comme les autres ticks, variable `MC_SEO_SUPERVISOR_ENABLED` : absente ou vide, **activé hors tests** ; seules les valeurs vraies reconnues (`1`, `true`, `oui`, `on`, `enabled`, `activé`…) l'activent, **toute autre valeur la désactive** ; la même variable coupe aussi le suivi des PR) appelle `runSupervisorPass({ trigger: "AUTO" })` (`passage.ts`). Un passage : (1) liste les sites non archivés ; (2) pour chacun, **lit** les sources déjà en base (dernier audit, alertes ouvertes, idées, dernier rapport de l'Agent SEO, Search Console, positions) sans appeler aucun service payant ni aucune IA ; (3) transforme chaque constat en candidate et la dépose par `upsertRecommendation` (empreinte) ; (4) fait passer en `RESOLVED` les recommandations `PROPOSED` dont la situation a disparu d'une source **réellement relue** (`findVanished` ; jamais pour une source inchangée, en échec ou non relue, ni pour une recommandation approuvée, en cours ou rejetée ; le résultat porte `resolved`) : si le problème revient, `upsertRecommendation` la rouvre en `PROPOSED` ; (5) écrit un `SeoSupervisorPass`. Un tick distinct (`staleExecutionsTick`, toutes les 5 minutes) appelle `closeStaleExecutions` pour refermer les exécutions restées « en cours » sans signe de vie (non-CODE : 30 min ; CODE : 12 h avec run Claude terminé ; le coût du run est alors enregistré). L'échec d'un site est consigné dans `errors` et n'arrête pas les autres. Un passage peut aussi être déclenché à la main (`trigger: "MANUAL"`, éventuellement pour une liste de sites). Un passage **ne lance jamais d'exécution** : il propose, l'utilisateur approuve.

#### Appliquer : exécution

« Appliquer » = approuver (`PROPOSED` → `APPROVED`, `decidedAt`) puis exécuter selon le `kind`. Chaque exécution ouvre un `SeoActionRun` (RUNNING → SUCCEEDED / FAILED / CANCELLED) avec son journal et son coût. Pour `CODE`, le superviseur crée un `ClaudeRun` ISSUE (même file, même relais, mêmes garde-fous que « Claude sur les dépôts ») et rattache `claudeRunId` ; le texte de l'issue reprend la recommandation et les garde-fous du pilote automatique (aucun fait inventé, ni prix ni mentions légales). Les deux mécanismes ne se marchent pas dessus : le pilote automatique continue de confier ses propres analyses, le superviseur ne traite que ce que l'utilisateur approuve.

#### Suivi des pull requests

Deux mécanismes complémentaires, **sans IA et sans coût** :

- **`prFollowTick`** (worker, au démarrage puis toutes les 10 minutes) appelle `followPullRequests()` (`suivi-pr.ts`), qui lit seulement la base : il rejoue le retour d'un run Claude terminé dont la recommandation est restée `IN_PROGRESS` (`onClaudeRunFinished`, idempotent) et complète le lien de PR (`prUrl`, `prNumber`) d'une recommandation déjà au-delà de « en cours ».
- **`POST /api/seo/superviseur/pr-status`** (`src/app/api/seo/superviseur/pr-status/route.ts`, logique dans `pr-status.ts`) : le relais (`pr-follow`, cron de 5 minutes) y pousse un **instantané complet** de ses PR `claude/*`. Authentification : `Authorization: Bearer <AGENT_TOKEN>` (`requireAgentToken` : 401 jeton absent ou faux, 503 si `AGENT_TOKEN` n'est pas configuré), contrôlée avant toute lecture du corps ; la route est hors session dans `src/proxy.ts` (liste Bearer). Corps JSON de 2 Mo au plus (413), `version` doit valoir 1 (400), les champs inconnus sont ignorés. Réponse `200 {ok, received, matched, updated, ignored, errors?}` ; l'erreur sur une PR n'empêche pas les autres. Contrat exact du corps : `docs/superviseur/relais.md` § 9(b).

**Rapprochement** PR → recommandation `CODE` : `runId` (= `claudeRunId`), puis `(repo, issueNumber)`, puis `prUrl`, puis `(repo, prNumber)` via le `ClaudeRun`. Sans correspondance, la PR est ignorée (comptée, jamais stockée). Les titres, noms de contrôles et messages d'erreur sont des **données** : masqués puis bornés, jamais interprétés.

**Idempotence** : la clé est `(repo, number)`. Chaque champ n'est écrit que s'il a changé (`prUrl`, `prNumber`, `prState`, `ciState`, `reviewState`, `hasConflicts`, `fixState`) ; rejouer le même corps ne produit aucune écriture (`updated` = 0, `updatedAt` intact).

| `status` reçu | Effet sur la recommandation (transitions officielles de `statuts.ts` seulement ; une transition refusée est ignorée) |
|---|---|
| `OPEN`, `CI_PENDING`, `READY_TO_MERGE` (niveau PR) | `IN_PROGRESS` → `PR_OPEN` ; ailleurs le statut est conservé. **Un `READY_TO_MERGE` de niveau PR ne promeut pas** la recommandation : seul le verdict d'intégration le fait |
| `CI_FAILING`, `CONFLICT`, `CHANGES_REQUESTED` | `IN_PROGRESS` → `PR_OPEN` ; `INTEGRATED` / `READY_TO_MERGE` → `PR_OPEN` ; `lastError` « Suivi de la PR : … » (5 contrôles nommés au plus), effacé quand la PR redevient saine |
| `MERGED` | → `MERGED` (depuis `IN_PROGRESS` : via `PR_OPEN`) ; jamais jusqu'à `DONE` : le déploiement reste l'affaire de l'utilisateur |
| `CLOSED` (sans fusion) | recommandation active → `FAILED` (« La pull request a été fermée sans être fusionnée… ») ; « Réessayer » repart de zéro |
| `FAILED` (CI rouge, correction épuisée) | le statut est **conservé** (la PR reste ouverte et réparable à la main) : `ciState` FAILURE, `fixState` EXHAUSTED, `lastError` explicatif |

`DISMISSED`, `DONE`, `PROPOSED`, `APPROVED` et `RESOLVED` ne reçoivent aucune écriture ; `FAILED` ne reçoit que les champs de suivi. Le `ClaudeRun` lié reçoit `prUrl`, `branch` et `prNumber` s'il ne les avait pas (sans écrasement).

**Correction de la CI par le dashboard (`PR_FIX`).** Quand la CI d'une PR ouverte (hors brouillon, branche `claude/…`) est en échec sans contrôle en cours, que la recommandation est active, que le relais ne corrige pas lui-même (`fix.maxAttempts` = 0 ou `fix` absent) et qu'aucune correction n'est active, le dashboard dépose **une** `PR_FIX` (`createPrFixRun`, tentative = nombre déjà créées + 1) dans la limite de `SUPERVISOR_PR_FIX_MAX_ATTEMPTS` (2, aligné sur `MC_PR_FIX_MAX_ATTEMPTS`). Quand le relais corrige lui-même (cas normal), le dashboard se contente de refléter `fix.state` : pas de double correction sur le même échec.

**Extension du contrat `pr-status` : `integrations` (additive, version 1).** Champ optionnel `integrations: [{ repo, branch, verdict, previewUrl?, notes?, pullRequests? }]` (50 entrées au plus) que le relais renseigne après l'outil d'intégration (`scripts/integration/integrate.mjs`, `docs/superviseur/integration.md`) :

| Champ | Valeurs |
|---|---|
| `verdict` | `READY_TO_MERGE`, `NEEDS_FIX`, `FAILED` |
| `branch` | branche d'intégration (`claude/…`), enregistrée dans `integrationBranch` |
| `previewUrl` | adresse `http` ou `https` du site de test (une autre forme est refusée) |
| `notes` | 20 textes de 300 caractères au plus (données, masquées) |
| `pullRequests` | numéros des PR du dépôt `repo` réunies dans cette branche ; **entrée sans `pullRequests` ignorée** |

Effets sur les recommandations liées (PR du dépôt dont le numéro figure dans `pullRequests`, au niveau `PR_OPEN` / `INTEGRATED` / `READY_TO_MERGE`) : `READY_TO_MERGE` → `integrationState` `PREVIEW_READY`, `previewUrl`, `integrationBranch`, et statut `READY_TO_MERGE` (`PR_OPEN` → `INTEGRATED` → `READY_TO_MERGE`, deux transitions officielles) si la PR est ouverte et la CI pas en échec ; `NEEDS_FIX` → `CONFLICT` si une note mentionne un conflit, sinon `PREVIEW_FAILED`, et la recommandation redescend à `PR_OPEN` ; `FAILED` → `BUILD_FAILED`, même retour à `PR_OPEN`. `lastError` reçoit « Test d'intégration : … » (résumé des notes). Une entrée invalide est ignorée et signalée dans `errors` ; la réponse reste 200. Côté relais, `scripts/relay/integration-follow.mjs` construit et teste la branche d'intégration et note le verdict, que `scripts/relay/pr-follow.mjs` envoie au dashboard (`docs/superviseur/relais.md`).

**Rejet d'une recommandation avec PR ouverte.** `dismissRecommendation(id, { reason, now })` (`store.ts`) enregistre d'abord le rejet (la décision de l'utilisateur prime), puis **ferme la PR GitHub** (sans la fusionner, sans supprimer la branche) avec un commentaire « Fermée depuis Mission Control… » via `github.ts` (jeton `GITHUB_TOKEN`, à défaut `GH_TOKEN`, **à ajouter à l'environnement du dashboard** : fine-grained, dépôts des sites, « Pull requests » en lecture et écriture). Seules les PR `https://github.com/…/pull/N` ouvertes d'une recommandation `IN_PROGRESS`, `PR_OPEN`, `INTEGRATED` ou `READY_TO_MERGE` sont fermées. Sans jeton ou en cas d'erreur, le rejet aboutit quand même : `lastError` demande de fermer la PR à la main. `dismissRecommendationDetailed` renvoie en plus `{ prClosed, prCloseError }`.

#### Qui a fusionné et quand

Pour une recommandation de code, l'écran (section « Fusion » du détail), `lire_recommandation` (bloc `fusion`) et `lire_pull_request` disent qui a fusionné la PR et quand. `lireAuteurFusion` (`superviseur/fusion-auteur.ts`) lit la base seule et distingue `AUTOPILOTE`, `CHAT` (fusion demandée dans la discussion : `mergedBy = AUTOPILOT`, événement `MERGED` d'acteur USER) et `GITHUB` (fusion faite à la main). Dans ce dernier cas, la base ne connaît pas l'auteur : `synchroniserFusionGithub` le lit sur GitHub (une requête, `GITHUB_TOKEN`, lecture seule), appelé par `settleManualMerge` (avant le passage à « Terminé ») et, par le suivi des PR (`followPullRequests`, toutes les 10 minutes), pour les recommandations déjà terminées (au plus 10 par passage, et une seule tentative par passage si GitHub est injoignable ; limite connue : une PR marquée fusionnée par le relais mais non fusionnée sur GitHub est resélectionnée à chaque passage, aucun champ de dernière tentative n'existant pour l'écarter). Il écrit `mergedBy = USER`, `mergedAt`, `mergeCommitSha` et le login dans `AutopilotRecState.mergedByLogin` (migration additive `20261214150000_fusion_auteur_login`), sans jamais toucher à une fusion de l'autopilote ou du chat. Tant que la synchronisation n'a pas eu lieu, ou sans `GITHUB_TOKEN`, l'origine est `INCONNUE` et l'écran affiche « auteur et date en cours de synchronisation ». `verdict-fusion.ts` (`fusionMalgreVerdict`, pur) dit si la PR a été fusionnée alors que son dernier commit était refusé, périmé ou sans verdict (`VERIFIER_REFUSED`, `VERIFIER_PERIME`, `VERIFIER_ABSENT`). Pas de webhook GitHub : une route appelée par GitHub devrait être exemptée de l'authentification et du contrôle d'origine de `src/proxy.ts` ; à décider plus tard.

#### Intégration et prévisualisation, hors production

Les PR d'un même site sont réunies sur une **branche d'intégration** (`ProjectRepo.integrationBranch`, par défaut `claude/integration`, toujours préfixée `claude/`, jamais la branche par défaut) dans la **copie de travail du relais**, jamais dans les dossiers de production. Le superviseur y fusionne les PR approuvées, installe (`installCommand`, défaut `npm ci`), construit (`buildCommand`, défaut `npm run build`) et **lance le site pour test** (`startCommand`, défaut `npm run start`) sur `previewPort`, un port local que la production n'utilise pas ; l'adresse de test est enregistrée dans `previewUrl`. `integrationState` suit l'avancement : `PENDING` → `MERGED` (fusionnée dans la branche d'intégration) → `PREVIEW_READY` ; `CONFLICT`, `BUILD_FAILED` ou `PREVIEW_FAILED` renvoient la PR à `PR_OPEN` ou en `FAILED`, avec `lastError`. Une recommandation `INTEGRATED` dont la prévisualisation est prête et la CI verte passe `READY_TO_MERGE`. La branche d'intégration est **reconstruite depuis la branche par défaut** à chaque cycle, pour ne jamais garder d'état périmé. Le site lancé pour le test ne reçoit **aucun secret de production**.

#### Frontière production (règles absolues)

> Les règles « jamais de fusion » et « jamais de déploiement » ci-dessous décrivent le superviseur **seul**. Pour un site géré par l'autopilote, elles sont remplacées par les garde-fous de « Autopilote SEO (autonomie complète) › Garde-fous et frontière production ».

| Règle | Détail |
|---|---|
| Jamais de poussée sur la branche par défaut | seules les branches `claude/…` reçoivent des commits (refspec explicite) ; un merge sur `master` ou `main` déclenche le déploiement de production |
| Jamais de fusion automatique sur la branche par défaut | `MERGED` est **constaté** (l'utilisateur a fusionné), jamais provoqué |
| Jamais de déploiement | ni commande de déploiement, ni redémarrage de la production, ni accès aux dossiers de production |
| WordPress toujours en brouillon | aucun champ `status` envoyé, jamais de publication ni de planification (voir « Publication WordPress ») |
| Aucun secret dans le code ni les journaux | les journaux et textes d'erreur (`SeoActionRun.log`, `SeoSupervisorPass.errors`, `lastError`, `dismissReason`) sont masqués (`masque.ts`, jetons, mots de passe, identifiants dans une adresse) puis bornés |
| L'utilisateur décide | rien ne s'exécute sans approbation explicite ; il ne reste à l'utilisateur que de **fusionner sur la branche principale et déployer** |

#### Plafonds de coût

Le passage horaire et le suivi des PR ne coûtent **rien** (lectures de la base et de l'état des PR). Seule l'exécution d'une recommandation `CODE` coûte (run Claude, plafond par run du relais : 5 $ et 45 min par défaut). Garde-fous communs (constantes de `types.ts`) : **budget du mois par site** `SUPERVISOR_DEFAULT_MONTHLY_BUDGET_USD` (15 $, ou `SeoAutopilot.monthlyBudgetUsd` s'il existe), compté sur le coût des `ClaudeRun` rattachés ; **PR ouvertes** au plus `SUPERVISOR_DEFAULT_MAX_OPEN_PRS` (5, ou `SeoAutopilot.maxOpenPrs`) par dépôt ; **un seul run à la fois par dépôt** (file existante) ; au plus `SUPERVISOR_MAX_NEW_PER_SITE_PASS` (30) nouvelles recommandations par site et par passage. Au-delà, l'exécution reste `APPROVED` et la raison est affichée : rien n'est perdu.

#### Organisation du code

`src/lib/seo/superviseur/` : `types.ts` (types, constantes, libellés français), `statuts.ts` (machine d'états), `empreinte.ts` (empreinte stable), `store.ts` (upsert par empreinte, liste multi-sites, décisions, liens run et PR), `journal.ts` (`SeoActionRun`, `SeoSupervisorPass`), `masque.ts` (masquage des secrets avant stockage et borne), `config.ts` (activation du tick), `passage.ts` (`runSupervisorPass`), `suivi-pr.ts` (`followPullRequests`), `pr-status.ts` (schéma et application de l'instantané du relais), `github.ts` (client GitHub minimal : lire / fermer une PR, vérifier la branche d'une PR), `executeurs/` (appliquer, retour de run, reprise), `index.ts`. Identifiant de site commun aux mots-clés, au pilote, aux runs et aux dépôts : `keywordSiteKey` (`site-keywords.ts`, `umamiWebsiteId ?? Site.id`) ; un site sans Umami peut donc avoir un dépôt relié (`ProjectRepo.siteId` = `Site.id`). Tests : `*.test.ts` (purs) et `*.integration.test.ts` (vraie base SQLite temporaire, `migrate deploy`), plus `src/lib/seo/superviseur-migration.integration.test.ts` et `superviseur-pr-status-migration.integration.test.ts` (migration additive du suivi des PR, absence de dérive).

### Centre de pilotage du superviseur

Le centre (`/seo/superviseur`) lance, relance et planifie toutes les actions SEO de tous les sites sans entrer dans les rubriques. Code : `src/lib/seo/superviseur/centre/`.

**Registre d'actions** (`registre.ts`, types dans `types.ts`) : onze actions (`PASSAGE_SUPERVISEUR`, `AUDIT_TECHNIQUE`, `VITESSE_PAGESPEED`, `SEARCH_CONSOLE_SYNC`, `IDEES_ACTUALISER`, `ORIGINALITE_PAGES`, `POSITIONS_RELEVE`, `VISIBILITE_IA`, `BACKLINKS_RELEVE`, `RAPPORTS_PRODUIRE`, `AGENT_SEO`), chacune avec son coût (GRATUIT, DATAFORSEO, IA, CLAUDE), son mode (SYNC ou ASYNC), `devisRequis`, `automatisable` et `intervalleParDefautHeures`. Les actions qui ont déjà leur propre planification (passage du superviseur, Search Console, idées, rapports) ne sont pas `automatisable`. C'est aussi le cas de `AGENT_SEO` : l'autopilote de l'Agent SEO planifie déjà les analyses Claude, et un plafond par lancement serait nominal puisque le coût d'une analyse Claude n'est pas estimable à l'avance. Son lancement MANUEL reste permis (le dialogue de devis précise « coût Claude non estimable à l'avance, couvert par le budget de l'agent SEO ») et l'écran Automatisations le range dans « Gérées ailleurs ». `RAPPORTS_PRODUIRE` reste GRATUIT : son résumé utilise l'IA, pour un coût négligeable couvert par le plafond mensuel IA global (pas par site).

**Routes** (`/api/seo/superviseur/centre/*`, toutes derrière `superviseurHandler`) : `GET actions` (registre), `GET etat` (état de chaque action par site), `GET devis` (coût estimé, sans rien dépenser), `POST lancer` (1 à 200 sites ; le client ne peut demander que `MANUEL` ou `RELANCE`, jamais `AUTO`), `GET journal` (avant de lire, il aligne les lignes EN_FILE / EN_COURS sur l'état réel des runs avec `synchroniserExecutions` : 200 lignes au plus, limité au site demandé si `siteId` est fourni, un échec de synchronisation est toléré et loggé ; sans cela les travaux de fond restaient « En cours » tant que le tick ne tournait pas, voire indéfiniment s'il est coupé), et `regles` : `GET` (liste), `PUT` (crée ou met à jour une règle), `DELETE ?actionId=&siteId=` (retour au défaut ; `siteId` absent ou `*` = règle globale).

**Tables** : `SeoCentreExecution` (journal : site, action, déclencheur MANUEL/AUTO/RELANCE, statut EN_FILE/EN_COURS/OK/ECHEC, `refId` du run, coût, tentative) et `SeoCentreRegle` (unique par `siteId` + `actionId` ; `siteId = "*"` = règle globale ; intervalle, plafond `maxCostUsd`, relance auto, `maxRetries`, et l'agrégat d'affichage `lastRunAt`, `nextRunAt`, `consecutiveFailures`).

**Tick `centreAutoTick`** (`automatisation.ts`, worker : toutes les 5 minutes, verrou local `centreAutoBusy`) : `runCentreAutoTick(now, deps)` (a) synchronise le journal (`deps.synchroniser`), (b) calcule la règle effective de chaque (site actif, action automatisable) : la règle du site gagne sur la globale, (c) lance les actions dues (jamais lancées, ou dernier lancement + intervalle passé) par `lancerAction({ actionId, siteIds, maxCostUsd, declencheur: "AUTO" })`, un appel par groupe (action, déclencheur, plafond), (d) relance les échecs récents (`declencheur: "RELANCE"`), (e) met à jour l'agrégat des règles. Au plus 20 lancements par passage (relances d'abord, puis actions jamais lancées et les plus en retard), et jamais plus de `MAX_EN_VOL` (10) exécutions en file ou en cours à la fois : le budget du passage est réduit du nombre d'exécutions déjà en vol ; jamais deux fois la même (site, action) si une exécution est EN_FILE ou EN_COURS (24 h au plus) ; les sites archivés sont ignorés ; les règles des sites supprimés sont effacées ; ne lève jamais (erreurs et refus comptés). L'état par (site, action) se lit dans le journal ; pour une paire sans aucune exécution au journal (premier passage, runs lancés depuis les rubriques), le tick consulte une fois par passage l'état réel des rubriques (`lireEtatCentre`, dépendance `etat`) : la dernière exécution ou le dernier succès sert de date de référence de l'échéance, un run EN_FILE ou EN_COURS empêche le lancement, et si cette lecture échoue ces paires attendent le passage suivant ; un lancement refusé (devis, plafond, indisponible) ou en erreur est mis en pause en mémoire (15 min à 6 h).

**Règles de gestion** :
- **H1** : une action GRATUITE et `automatisable` (audit, vitesse, originalité) est active par défaut pour tous les sites, sans migration. La règle globale est virtuelle tant qu'aucune ligne n'existe (`listerRegles` la renvoie active, valeurs du registre) ; le tick la matérialise à son premier passage. On la désactive globalement ou pour un site ; `DELETE` revient au défaut actif.
- **H2** : une action PAYANTE ne part automatiquement que si une règle est active ET que `maxCostUsd` est fixé (> 0) ; jamais par défaut. `enregistrerRegle` refuse l'activation sans plafond (400) et le tick revérifie avant chaque lancement ; le plafond est transmis à `lancerAction`.
- **H3** : relance automatique après échec, gratuites et payantes (avec le même plafond), `maxRelances` = 2 par défaut, retrait progressif 30 min, 2 h, 6 h, 12 h. Au-delà (plus de `maxRelances` échecs consécutifs), plus de relance jusqu'au prochain succès ou à une relance manuelle ; l'échec reste visible (`echecsConsecutifs`). Un échec de plus de 48 h n'est plus relancé ; la prochaine échéance reprend la main.

**Variable d'environnement** : `MC_SEO_CENTRE_AUTO_ENABLED` (`automatisation-config.ts`) : absente ou vide, activée sauf sous Vitest ou NODE_ENV=test ; seules les valeurs vraies reconnues activent, toute autre valeur non vide désactive. Coupée aussi quand `MC_SEO_SUPERVISOR_ENABLED` est désactivé.

### Autopilote SEO (autonomie complète)

**Référence** : cette section décrit l'autopilote tel qu'il est écrit (déclencheurs et approbation, vérificateur, fusion et retour arrière, notifications et état des lieux, authentification et budget, écrans de réglage). Le code est dans `src/lib/seo/autopilote/` ; les types, constantes, libellés et schémas sont dans `types.ts` et `schemas.ts`. Elle **remplace** la règle du 27/10 « la fusion reste toujours à l'utilisateur » : voir « Garde-fous et frontière production » plus bas.

**Pourquoi.** Le superviseur propose, mais l'utilisateur doit encore lire les écrans, approuver, fusionner chaque PR et déployer. Décisions de l'utilisateur du 31/10 : (D1) **tout fusionné seul**, y compris textes, nouvelles pages et affirmations produit, après CI verte et vérification par un second agent ; (D2) déclenchement **après chaque relevé de positions, audit, import Search Console significatif et alerte critique**, plus une analyse complète par site et par semaine ; (D3) **clé API Anthropic** maintenant (crédit offert de 200 $/mois qui expire le 16/11/2026), puis **abonnement Claude** ; (D4) **résumé WhatsApp hebdomadaire**, WhatsApp à chaque PR bloquée, refus ou retour arrière, et **état des lieux hebdomadaire** par site (dashboard et fichier `.md` dans le dépôt du site) avec le journal des actions.

**Principe : on ajoute, on ne remplace rien.** L'autopilote réutilise le superviseur tel quel : boîte de réception `SeoRecommendation`, `applyRecommendation`, `SeoActionRun`, relais et file des `ClaudeRun`, suivi des PR (`pr-status`), intégration, moteur d'alertes WhatsApp, pilote automatique (`SeoAutopilot`) pour l'analyse hebdomadaire. Il ajoute un **cycle** (`runAutopilotCycle`, worker, toutes les 2 minutes) qui enchaîne neuf étapes, chacune dans son module, chacune sans exception sortante.

```
 relevé · audit · import GSC · alerte critique · analyse Agent SEO
        │                                   (étape « events »)
        ▼
 passage du superviseur pour CE site (trigger EVENT)  ──►  PROPOSED
        │                                   (étape « approval »)
        ▼  politique + plafonds + budget
 applyRecommendation (APPROVED → IN_PROGRESS → PR_OPEN → INTEGRATED → READY_TO_MERGE)   [existant]
        │                                   (étapes « verification-start » / « verification-collect »)
        ▼  second agent (run PR_REVIEW, lecture seule)           READY_TO_MERGE ⇄ VERIFYING
        │   OK + chemins non protégés + CI verte + commit inchangé
        ▼                                   (étape « merge »)
 fusion par l'API GitHub (squash, épinglée sur le commit vérifié)   ──►  MERGED ──► DEPLOYING
        │                                   (étapes « deploy » puis « post-deploy »)
        ▼  workflow de déploiement du site, pause, contrôle du site en ligne
      DONE ◄── tout est en ordre                      échec ──► (étape « rollback ») PR de retour arrière fusionnée ──► ROLLED_BACK
        │
        └─ à chaque blocage (refus, chemin protégé, CI, déploiement, retour arrière) : attention + WhatsApp
                                            (étape « reports ») état des lieux hebdomadaire par site
```

#### Données

Toutes les tables sont **nouvelles** ; la migration `20261031090000_autopilote_seo` est strictement additive (6 tables, 3 colonnes). Les identifiants de site sont ceux du module (`Site.id`) ; le pont avec les dépôts reste `keywordSiteKey` (`ProjectRepo.siteId`, `ClaudeRun.siteId`).

| Table | Rôle |
|---|---|
| `AutopilotPolicy` | politique **globale**, une ligne (`id = "default"`), valeurs par défaut posées par la base : aucune ligne n'est nécessaire |
| `AutopilotSitePolicy` | **surcharge par site** : toute colonne `NULL` hérite du global ; pause des fusions du site (`pausedAt`, `pauseReason`) |
| `AutopilotSiteState` | **curseurs** de détection des événements par site (dernière semaine de relevé, dernier audit, dernier jour Search Console, dernière analyse de l'Agent, dernière alerte critique, dernier passage sur événement, dernier état des lieux) |
| `AutopilotRecState` | suivi automatique d'**une** recommandation (1-1 avec `SeoRecommendation`, cascade) : approbation (qui, règle), vérification (état, verdict, motifs, run, essais, coût, **commit vérifié**), instantané de référence avant fusion, fusion (qui, quand, commit), déploiement, contrôle en ligne, retour arrière, **attention** (la recommandation attend une personne) |
| `AutopilotEvent` | **journal des actions** : chaque décision et exécution automatique (type, acteur, règle, gravité, message, coût, lien de PR) |
| `AutopilotStatusReport` | état des lieux hebdomadaire par site : chiffres (JSON), Markdown, nom du fichier, état du versement dans le dépôt |
| `ClaudeRun.authMode` | `API` ou `SUBSCRIPTION`, choisi par le dashboard à la prise du run |
| `AlertSettings.alertAutopilot`, `autopilotWeekly` | interrupteurs WhatsApp (PR bloquées et retours arrière ; résumé du lundi), actifs par défaut |
| enum `RunKind` | + `PR_REVIEW` (vérificateur) ; pas de SQL : SQLite stocke l'énumération en texte |

Choix d'une table à part pour `AutopilotRecState` plutôt que de nouvelles colonnes sur `SeoRecommendation` : le superviseur (`store.ts`, `Recommendation`, `pr-status`) reste intact, et les étapes de l'autopilote n'écrivent pas sur le même type.

#### Politique d'autonomie

Politique **globale** + surcharge **par site** (`mergePolicy`, pure, dans `politique.ts` ; `loadEffectivePolicy(siteId)`). Défauts livrés (`AUTOPILOT_POLICY_DEFAULTS`, identiques aux valeurs par défaut de la table, test à l'appui) :

| Réglage | Défaut | Remarque |
|---|---|---|
| `enabled` (interrupteur général) | **actif** | coupe-circuit : faux = plus rien de nouveau, nulle part. Un site sans dépôt relié n'est **jamais** traité (`REPO_NOT_LINKED`) |
| `mergeEnabled` | actif | faux = plus aucune fusion ; propositions, PR et vérifications continuent |
| types approuvés seuls | `CODE`, `WORDPRESS_DRAFT`, `EXTERNAL_AUTO` | `EXTERNAL_MANUAL` n'est **jamais** approuvé (le schéma le refuse, `mergePolicy` le retire) : il va dans le résumé « à faire par vous » |
| sources | `AUDIT`, `ALERT`, `IDEA`, `AGENT`, `SEARCH_CONSOLE`, `POSITIONS` | `SUPERVISOR` exclue (constats de fonctionnement du superviseur lui-même) |
| priorités / efforts | `HIGH`, `MEDIUM` / `SMALL`, `MEDIUM` | comme le pilote existant : priorité basse et gros chantiers attendent |
| approbations par jour et par site | **5** | compte les approbations automatiques depuis minuit UTC |
| PR ouvertes par site | **5** | `PR_OPEN` à `READY_TO_MERGE`, `VERIFYING`, `IN_PROGRESS` |
| fusions par jour et par site | **3** | compte les fusions automatiques depuis minuit UTC |
| budget IA par site et par mois | **30 $** | |
| budget IA global, mode API | **150 $** par mois, jusqu'à la date de bascule | |
| plafond global, mode abonnement | 300 $ par mois (valeur au tarif API) | garde-fou : rien n'est facturé en abonnement |
| mode d'authentification | `API_THEN_SUBSCRIPTION`, `apiUntil` = **2026-11-16** | voir « Authentification et budget » |
| analyse hebdomadaire | active, 7 jours | pour chaque site relié à un dépôt |
| attente du déploiement / pause avant contrôle / délai entre deux passages sur événement | 30 min / 60 s / 10 min | |

Par site (colonnes `NULL` = hérite) : mêmes réglages de plafonds et de filtres, **chemins protégés** propres au dépôt, **fichiers de règles éditoriales**, **pages clés** à contrôler après la mise en ligne (toujours « / »), **workflow de déploiement** GitHub Actions (par défaut : tous ceux déclenchés par la fusion), interrupteur et pause.

L'état « effectif » (`EffectiveAutopilotPolicy`) dit pourquoi un site est inactif (`inactiveReason` : `KILL_SWITCH`, `SITE_DISABLED`, `REPO_NOT_LINKED`) ou pourquoi ses fusions le sont (`mergeInactiveReason` : + `MERGE_DISABLED`, `SITE_PAUSED`). Les règles ont des libellés français (`AUTOPILOT_RULE_LABELS`). Les variables d'environnement sont **plus fortes que la base** (voir « Variables d'environnement » juste après). Les valeurs par défaut de la politique en base (`enabled`, `mergeEnabled` actifs) ne suffisent donc **jamais** à faire agir l'autopilote.

**Deux interrupteurs, deux effets.** (1) **Politique désactivée** (interrupteur général ou d'un site, réglage en base) : l'approbation, la vérification, la fusion et les rapports s'arrêtent ; la **surveillance de ce qui est déjà fusionné par l'autopilote** (suivi du déploiement, contrôle en ligne, **retour arrière**) **continue** (`STEPS_ACTIVE_WHEN_DISABLED`) : laisser un site déployé sans surveillance serait pire. Si la politique ne peut pas être lue, le cycle se comporte comme désactivé et note l'erreur **une seule fois** dans le journal du worker. (2) **`MC_SEO_AUTONOMY_ENABLED` absente, vide ou fausse** : le cycle ne tourne pas du tout, surveillance et retour arrière compris. Seul ce second interrupteur arrête vraiment tout. Le cycle exige en plus que le superviseur soit actif (`MC_SEO_SUPERVISOR_ENABLED`, actif quand elle est absente).

#### Variables d'environnement

Elles se posent dans le `.env` du dashboard (conteneur `mission-control`, lu par le serveur et par le worker), sauf `MC_CLAUDE_AUTH`, qui n'est jamais posée à la main. **Valeurs vraies** : `1`, `true`, `vrai`, `oui`, `yes`, `on`, `enabled`, `enable`, `active`, `activé`, `actif` (casse et espaces ignorés ; liste `VRAIES` de `config.ts`).

| Variable | Valeurs et défaut | Effet | Lue par |
|---|---|---|---|
| `MC_SEO_AUTONOMY_ENABLED` | valeur vraie. **Absente ou vide = désactivé** (mise en service volontaire) ; toute autre valeur (`0`, `false`, une faute de frappe) = désactivé | **coupe-circuit** : désactivée, le cycle ne tourne pas (surveillance et retour arrière compris), le pilote hebdomadaire retrouve son fonctionnement d'avant, les plafonds de l'exécuteur n'utilisent plus la politique | `isAutopilotCycleEnabled` (`config.ts`), appelée par `src/worker/index.ts` (`autopilotCycleTick`, avec `isSupervisorEnabled()`), `approbation.ts`, `declencheurs.ts`, `fusion.ts`, `fusion-rapport.ts`, `src/lib/seo-autopilot.ts` (`managedSites`), `superviseur/executeurs/plafonds.ts` (`loadCodeLimits`) ; pour l'affichage seulement : `src/app/seo/[siteId]/autopilote/page.tsx` et `src/app/api/seo/autopilote/politique/etat.ts` |
| `MC_SEO_AUTONOMY_MERGE_ENABLED` | valeur vraie. **Absente ou vide = fusions permises** (sauf sous test, `NODE_ENV=test` ou Vitest, où elles sont coupées) ; toute autre valeur (`0`, `false`) = coupées | coupe les **fusions seules**, celles des recommandations et celles des états des lieux ; approbation, vérification, suivi du déploiement, contrôle en ligne et retour arrière continuent, les PR restent `READY_TO_MERGE` | `isAutoMergeEnabledByEnv` (`config.ts`), appelée par `fusion.ts`, `fusion-rapport.ts` et `etat.ts` (affichage) |
| `GITHUB_MERGE_TOKEN` | jeton GitHub fine-grained ; absent ou vide = aucun | **seul** jeton du port GitHub de l'autopilote, en lecture comme en écriture (PR, fusion, workflows, retour arrière, PR des états des lieux) ; jamais `GITHUB_TOKEN` ni `GH_TOKEN`. Absent : aucune fusion (règle `MERGE_TOKEN_MISSING`, attention et WhatsApp) et les appels du port lèvent `GithubIndisponible` | `mergeToken` (`config.ts`), appelée par `ports.ts` (`createGithubPort`, relu à chaque appel), `fusion.ts`, `fusion-rapport.ts` ; `etat.ts` n'en lit que la présence, jamais la valeur |
| `MC_SERVE_PR_REVIEW` | valeur vraie. **Absente ou vide = non servi** | tant qu'elle n'est pas posée, `claimNextRun` **ne sert pas** les runs `PR_REVIEW` : ils restent en file (un run resté plus de 60 minutes en file est déclaré échoué par le vérificateur, `VERIFIER_QUEUE_TIMEOUT_MINUTES`) et, sans vérification, rien n'est fusionné. À poser seulement quand le relais à jour est installé : un ancien relais traiterait ce type inconnu comme une issue | `isPrReviewServed` (`src/lib/claude-runs.ts`), appelée par `claimNextRun` (route `POST /api/ingest/runs/claim`) |
| `MC_CLAUDE_SUBSCRIPTION_READY` | valeur vraie. **Absente ou vide = abonnement non configuré** | le dashboard ne voit pas les secrets du conteneur : cette variable dit que le jeton d'abonnement est saisi **et testé**. Mode abonnement résolu et variable absente : **aucun run n'est pris, manuel compris** (jamais de repli silencieux sur la clé API) ; en mode « API puis abonnement », le repli sur l'abonnement faute de budget API n'a lieu que si elle est posée | `isSubscriptionConfigured` (`authentification.ts`), appelée par `loadAuthContext`, donc par `claimNextRun` et `checkAiBudget` |
| `MC_CLAUDE_AUTH` | `API` ou `SUBSCRIPTION` (toute autre valeur est ignorée par le relais) | **n'est pas lue par le dashboard** : il renvoie `auth` dans la réponse de `claim` ; le relais la place dans l'environnement de Claude, et `claude-wrapper.sh` ne charge que le secret correspondant (`ANTHROPIC_API_KEY` ou `CLAUDE_CODE_OAUTH_TOKEN`). Absente avec les deux secrets : refus de lancer Claude ; absente avec un seul secret : celui-là ; absente sans secret : refus | `scripts/relay-claude.mjs` (`authEnv`, `claudeEnv`), `deploy/superviseur/bin/claude-wrapper.sh` |

Variables voisines, déjà décrites ailleurs : `MC_SEO_SUPERVISOR_ENABLED` (superviseur ; le cycle de l'autopilote ne tourne que s'il est actif), `MC_CLAUDE_MAX_BUDGET_USD` (5 $ par run) et `MC_VERIFIER_MAX_BUDGET_USD` (1 $ par vérification), que le dashboard relit pour réserver le budget (voir « Authentification de l'IA et budget ») et que le relais applique à Claude, et `MC_VERIFIER_MAX_MINUTES` (10 minutes, relais).

#### Déclenchement sur événement

Plutôt qu'un branchement dans chaque job (relevés, audits, imports tournent dans le worker, mais aussi en reprise après redémarrage), l'étape `events` **compare chaque site à ses curseurs** (`AutopilotSiteState`) : tout ce qui est postérieur est un événement, et les curseurs n'avancent qu'**après** un passage réussi (rien n'est perdu à un redémarrage, rien n'est compté deux fois). Cinq événements (`SITE_EVENT_TYPES`) :

| Événement | Détection (lectures de la base) |
|---|---|
| `RANK_WEEK` | une semaine de relevé (`SeoRankCheck.weekStart`) plus récente que le curseur et **complète** (plus aucun relevé en attente pour les mots-clés suivis) |
| `AUDIT_DONE` | un `SiteAudit` `SUCCESS` plus récent que `lastAuditId` |
| `GSC_SIGNIFICANT` | nouveau jour Search Console ET variation notable des 7 derniers jours contre les 7 précédents (`isGscChangeSignificant`, seuils `GSC_SIGNIFICANCE` : ±20 % de clics avec au moins 50 clics avant, ±30 % d'impressions avec au moins 500 avant, ±3 rangs de position moyenne) |
| `CRITICAL_ALERT` | une `SeoAlert` de gravité `critical` ouverte, apparue après `lastCriticalAlertAt` |
| `AGENT_REPORT` | un `ClaudeRun SEO_AUDIT` `SUCCESS` du site plus récent que `lastAgentRunId` (l'analyse hebdomadaire) |

Les événements d'un même site sont **fusionnés** en un seul passage : `runSupervisorPass({ trigger: "EVENT", siteIds: [site] })`. Le déclencheur `EVENT` (nouvelle valeur de `PASS_TRIGGERS`) relit **toutes** les sources du site, comme `MANUAL` (pas de `since`) ; un passage limité à un site ne sert jamais de référence au passage horaire. Délai minimal entre deux passages sur événement d'un même site : `eventMinIntervalMinutes` (10 min), pour que rafale de GSC + audit ne donne qu'un passage. Le passage horaire (`supervisorTick`) **reste en place** : c'est le filet de sécurité. Chaque événement et chaque passage sont journalisés (`EVENT_DETECTED`, `PASS_TRIGGERED`).

**Analyse complète hebdomadaire sans doublon.** Le pilote automatique existant (`autopilotTick`, `src/lib/seo-autopilot.ts`) lance l'analyse (`SEO_AUDIT`) ; pour un site **géré par l'autopilote** (politique effective active, `weeklyAnalysis`), il (1) la lance même sans ligne `SeoAutopilot` (activée par défaut pour tout site relié à un dépôt), à l'intervalle `weeklyAnalysisIntervalDays` ; (2) ne **confie plus lui-même** les recommandations du rapport en issues (`delegateFinished` marque l'analyse « remise au superviseur » sans rien créer) : le rapport devient des recommandations `AGENT` par le passage `AGENT_REPORT`, approuvées par la politique comme les autres. Un site avec un pilote existant activé garde son réglage de budget, mais la création des issues passe par le superviseur : **une recommandation = une seule PR**.

#### Approbation automatique

Étape `approval` (`approbation.ts`) : pour chaque site actif, les recommandations `PROPOSED` (les plus prioritaires et les plus petites d'abord) passent par `evaluateAutoApproval` (pure) puis, si la décision est positive, par `applyRecommendation` (le chemin « Appliquer » existant : approbation, contrôles de l'exécuteur, verrou, exécution). Règles évaluées dans cet ordre, la première qui refuse l'emporte : coupe-circuit, site, dépôt, type (`EXTERNAL_MANUAL` jamais), source, priorité, effort, **décision humaine antérieure** (`ALREADY_HANDLED` : recommandation rejetée puis rouverte à la main, déjà annulée par un retour arrière, ou qui attend une personne), plafond d'approbations du jour, plafond de PR ouvertes, budget du site, budget global. Une recommandation refusée par un plafond **reste `PROPOSED`** et sera revue au cycle suivant ; le refus est journalisé **une fois par jour, site et règle** (`APPROVAL_SKIPPED`), pas à chaque cycle. L'approbation écrit `approvedBy = AUTOPILOT` et `approvalRule` (`POLICY_MATCH`) dans `AutopilotRecState`, et `AUTO_APPROVED` dans le journal. Les exécuteurs non-CODE (`WORDPRESS_DRAFT` en brouillon, `EXTERNAL_AUTO`) suivent leur chemin habituel jusqu'à `DONE` ; seul `CODE` passe par la fusion.

Les plafonds propres à l'exécuteur (`loadCodeLimits`, `executeurs/plafonds.ts`) restent le **filet de sécurité** au moment d'exécuter ; pour un site actif, ils lisent la politique (PR ouvertes, budget du site) avant `SeoAutopilot` et les constantes.

#### Statuts et transitions ajoutés

Trois statuts, tous **réservés aux recommandations `CODE`** (`PULL_REQUEST_STATUSES`) :

| Statut | Sens |
|---|---|
| `VERIFYING` | le second agent examine la PR ; sert aussi de **verrou** (une seule vérification par recommandation, contrôle optimiste du store comme `IN_PROGRESS`) |
| `DEPLOYING` | PR fusionnée par l'autopilote ; attente du déploiement du site, puis contrôle du site en ligne |
| `ROLLED_BACK` | la modification a été annulée après sa mise en ligne (PR de retour arrière fusionnée) |

```
READY_TO_MERGE ──► VERIFYING ──► READY_TO_MERGE   (verdict enregistré : OK ou REFUS)
                       │  ├─► INTEGRATED / PR_OPEN (nouveau commit, conflit)   ├─► MERGED (fusion à la main)   └─► FAILED / DISMISSED
READY_TO_MERGE ──► MERGED ──► DEPLOYING ──► DONE
                                  ├─► ROLLED_BACK ──► PROPOSED (rouvert à la main) / DISMISSED
                                  └─► FAILED (retour arrière impossible : intervention urgente)
MERGED ──► DONE (fusion faite à la main : inchangé)
```

`READY_TO_MERGE` conserve son sens (« une personne peut fusionner ») ; l'autopilote ne fusionne **que** depuis `READY_TO_MERGE`, avec un verdict `OK` valable pour le commit de tête actuel. `MERGED` reste le statut de passage immédiat (écrit par la fusion, puis `DEPLOYING` à la suite). Une fusion faite à la main par l'utilisateur garde le chemin `MERGED → DONE` : le contrôle en ligne et le retour arrière ne s'appliquent **qu'aux fusions de l'autopilote** (`mergedBy = AUTOPILOT`), jamais à une décision humaine. `CLOSED_STATUSES` (jamais rouverts par un passage) compte `DEPLOYING` et `ROLLED_BACK` : une recommandation annulée n'est pas reproposée en boucle. La transition `PROPOSED → APPROVED` automatique est la même que celle du clic « Appliquer ».

**Attention** (`AutopilotRecState.attentionReason`, `ATTENTION_REASONS`) : tout ce qui demande une personne sans changer le statut (refus du vérificateur, chemin protégé, CI en échec persistant, conflit, fusion refusée, jeton de fusion absent, déploiement trop long) ou en plus du statut (retour arrière effectué ou échoué). Poser une attention déclenche un WhatsApp (une fois par raison). Une action humaine sur la recommandation (fusion, rejet, réessai) l'efface (`ATTENTION_CLEARED`).

#### Vérification par un second agent

Un run Claude **indépendant, en lecture seule**, qui ne voit ni la conversation ni le raisonnement de l'agent rédacteur. Nouveau type de run `PR_REVIEW` (même file, même relais, même table `ClaudeRun`, `auto = true`) plutôt qu'une nouvelle table : le coût, l'arrêt, les événements et le suivi en direct existent déjà.

Déroulé (`verificateur.ts`) :
1. Étape `verification-start` : pour une recommandation `READY_TO_MERGE` d'un site à fusions actives, **sans verdict valable pour le commit de tête** (`isVerdictUsable`, voir plus bas) et sans attention : contrôle **déterministe d'abord** (sans IA, donc gratuit) de la PR lue sur GitHub : fichiers contre les chemins protégés (`findProtectedPathViolations`), **liens symboliques et sous-modules** (`specialFiles` non vide) et **liste de fichiers incomplète** (`filesTruncated`, ou moins de fichiers reçus que GitHub n'en annonce) ; l'un des trois → attention `PROTECTED_PATH`, **aucun run**. Sinon `READY_TO_MERGE → VERIFYING`, création du `ClaudeRun PR_REVIEW` (titre, `prNumber`, `prUrl`, branche, dépôt, `siteId` ; `body` = JSON `{ prompt, headSha }`), et **dans un seul patch** (`verificationLaunchPatch`) : `verifyState = RUNNING`, `verifyRunId`, `verifiedHeadSha` = commit de tête lu sur GitHub **et** effacement de l'ancien `verifyVerdict`, `verifyReasons`, `verifiedAt`. Un verdict rendu pour un commit antérieur ne peut ainsi jamais être réutilisé après un nouveau commit.
2. Le relais prend le run : `claim` renvoie `{ id, kind: "PR_REVIEW", repo, title, prNumber, prUrl, branch, defaultBranch, headSha, prompt, auth }`. La prise des runs (`claimNextRun`) **refuse tout type de run inconnu** (`CLAIMABLE_KINDS`, fail-closed) et ne sert les `PR_REVIEW` que si `MC_SERVE_PR_REVIEW` est posée : un `PR_REVIEW` reste en file, il n'est jamais servi comme un run d'écriture. Une consigne illisible (`body` sans `prompt` ni `headSha` valide) fait échouer le run au lieu de le servir. Il récupère la PR (`refs/pull/<n>/head`) et **extrait exactement `claim.headSha`** dans un worktree : si ce commit est introuvable ou n'est plus la tête, le run **échoue** (jamais de vérification d'un autre commit). Il y écrit le diff contre la **branche par défaut** (`diff.patch`) et la liste des fichiers, lance Claude avec **seulement `Read`, `Glob`, `Grep`** (ni commande, ni écriture, ni web, ni `.openclaw`) et sans droit de lecture sur le cache git, les worktrees, l'état du relais, les dossiers d'analyse `seo-*` ni les dossiers `rev-<id>` **des autres vérifications** (interdits un par un, par leur nom exact : un motif `rev-*` bloquerait aussi le dossier du run lui-même ; `relay-claude.mjs` passe `reviewDir` à `claudeArgsFor` et la liste des voisins est lue au lancement de Claude : **limite connue**, un dossier `rev-<id>` créé par un autre run APRÈS ce lancement n'est pas couvert par ces interdits), plafond `VERIFIER_MAX_BUDGET_USD` (1 $) et `VERIFIER_MAX_MINUTES` (10 min), puis rend le dernier message comme `report` (statut `SUCCESS`) ; aucun commit, aucune poussée, aucune PR. Le prompt est construit par le dashboard (`buildVerifierPrompt`) : recommandation, fichiers de règles éditoriales à lire, chemins protégés, grille de contrôle, format de réponse.
3. Étape `verification-collect` : lit les runs terminés, valide le rapport (`verifierReportSchema`, `normalizeVerifierReport`) et écrit **ensemble** `verifyVerdict`, `verifyReasons`, `verifyCostUsd`, `verifiedAt` et `verifyState = DONE`, puis `VERIFYING → READY_TO_MERGE`. Le commit annoncé par le relais doit être égal à `verifiedHeadSha`, sinon le verdict est jeté. **Un verdict n'est utilisable que si** `verifyState = DONE`, `verifyVerdict = OK` et `verifiedHeadSha` **est égal au commit de tête lu sur GitHub au moment de la fusion** (`isVerdictUsable`, `MergeCheckInput.state` porte `verifyState` pour cela) : si la PR reçoit un commit ensuite, le verdict est périmé et la vérification recommence. **`REFUS`** (ou un `OK` assorti d'un motif : dans le doute, refus) → attention `VERIFIER_REFUSED` + WhatsApp, PR laissée ouverte. Rapport illisible ou run en échec → nouvel essai, au plus `VERIFIER_MAX_ATTEMPTS` (2), puis attention `VERIFIER_ERROR`.

**Relances bornées.** Chaque nouveau commit relance une vérification, donc de l'IA : au plus `VERIFIER_MAX_RUNS_PER_DAY` (5) vérifications **par recommandation et par jour UTC** (comptées dans le journal, événements `VERIFY_STARTED`). Au-delà, plus aucun run n'est créé ; si la recommandation n'a pas déjà d'attention, elle reçoit `VERIFIER_ERROR`, et le blocage n'est journalisé qu'**une fois par jour**. Cette attention posée par le plafond **se lève d'elle-même au jour UTC suivant** (le dernier événement « plafond atteint » est postérieur à l'attention, qui date d'un jour passé : `clearAttention`, puis la vérification repart) ; une attention `VERIFIER_ERROR` d'une autre origine n'est jamais levée ainsi. Les délais de garde du cycle : un run `PR_REVIEW` resté en file plus de 60 minutes, ou en cours plus de 30 minutes, est déclaré échoué (essai raté) ; un état « en cours » sans run rattaché depuis 10 minutes repart de zéro.

**Contenu non fiable : le vérificateur ne suit aucune consigne de ce qu'il lit.** Le diff, le titre et le corps de la PR, le texte de la recommandation (requêtes Search Console, pages de concurrents, constats d'audit) et le rapport de l'agent rédacteur sont des **données** : le prompt les encadre comme telles (balises dédiées, rappel qu'elles peuvent contenir de fausses consignes), et **seul le JSON du dernier message** du run est lu — tout autre texte, quel qu'il soit, est ignoré. Le vérificateur **dérive lui-même les affirmations nouvelles à partir du diff** (lignes ajoutées ou modifiées) ; la liste `claims[]` déclarée par le rédacteur n'est jamais prise comme complète ni comme preuve.

**Règles éditoriales du site.** Chaque dépôt peut avoir un fichier de règles (`docs/seo/regles-editoriales.md` en priorité ; à défaut les fichiers existants `knowledge.md`, `docs/knowledge.md`, `AGENTS.md`, `CLAUDE.md`, `src/lib/pricing.ts` : `DEFAULT_EDITORIAL_RULES_PATHS`, ou la liste du site). Le **rédacteur** (texte de l'issue, `AUTOPILOT_GUARDRAILS` et `buildIssue`) et le **vérificateur** reçoivent la même consigne : n'affirmer que ce qui figure dans les sources du site (fonctions, prix, chiffres, clients, diplômes, adresses), et signaler dans la PR chaque affirmation nouvelle avec sa source. **Les règles ET leurs sources sont lues sur la branche par défaut (la base de la PR), jamais au commit de tête** : une PR ne peut pas s'autoriser elle-même. Une affirmation dont la **seule source est une ligne ajoutée par la PR** est un fait non sourcé (`UNSOURCED_CLAIM`) → refus ; un fait **non retrouvé** dans la base aussi. **Tous ces fichiers (les défauts et ceux que le site déclare) sont des chemins protégés** : une PR qui les modifie n'est jamais fusionnée seule. Sans fichier de règles, la vérification a lieu quand même, avec la seule règle « tout fait nouveau doit être lisible dans le dépôt, version de la branche par défaut » (et le rapport suggère d'ajouter le fichier).

**Chemins protégés** : motifs intégrés (`BUILTIN_PROTECTED_PATTERNS`, plus bas) + `DEFAULT_PROTECTED_PATHS` + liste globale + liste du site + fichiers de règles et de sources éditoriales de la politique : pages légales (mentions, confidentialité, CGU/CGV, cookies), prix, tarifs et paiement (`checkout`, `webhook`, `billing`), formulaires et **toutes les routes serveur** (`**/api/**`), base de données (`prisma/**`, `**/migrations/**`, `*.sql`), secrets (`.env*`, clés), configuration de déploiement et de build (`.github/`, Docker, nginx, `deploy/`, `next.config.*`), dépendances (`package.json` et verrous), authentification et middleware, consignes des agents et règles éditoriales elles-mêmes (dont `knowledge.md`). Motifs glob (`*` hors `/`, `**` avec `/`), insensibles à la casse. Les chemins sont normalisés avant comparaison (Unicode NFKC, séparateurs, `.` et `..` résolus, accents, espaces et points finaux, minuscules) ; un chemin non normalisable, ou une entrée illisible, est une violation ; pour un renommage, l'ancien **et** le nouveau chemin sont évalués ; un fichier est protégé si lui-même ou l'un de ses dossiers parents correspond. **Motifs intégrés** (`BUILTIN_PROTECTED_PATTERNS`) : toujours appliqués, même si la liste du site est vide, et **prioritaires sur les chemins permis**. Ils couvrent la configuration et les consignes des agents (`.claude/`, `.mcp.json`, `CLAUDE*.md`, `AGENTS*.md`, `.husky/`, `.gitmodules`, `.gitattributes`), tout `.github/`, les dépendances, le build et le déploiement **à tous les niveaux** (`package.json` et verrous, `Dockerfile*`, `docker-compose*`, `.env*`, `next.config.*`, `middleware.*`, `proxy.ts`, `prisma/`, `migrations/`, `*.sql`, `.npmrc`, `vercel.json`, `netlify.toml`), la configuration serveur, les redirections, les en-têtes et les fonctions serveur (`.htaccess`, `_redirects`, `_headers`, `wrangler.toml`, `Makefile`, `scripts/`, `netlify/functions/`, `functions/`, `server/middleware/`), puis les pages légales et de données personnelles (`mentions*`, `legal*`, `privacy*`, `confidentialite*`, `rgpd*`, `cgu*`, `cgv*`, `cookies*`…) et le paiement (`paiement*`, `payment*`, `checkout*`, `billing*`, `webhook*`, `stripe*`, `paystack*`, `flutterwave*`, `cinetpay*`, `wave*`, `mobile-money*`). Seuls `docs/seo/rapports/**` sont permis malgré un motif de la liste (`ALWAYS_ALLOWED_PATHS`), et **seulement pour un fichier `.md`** qui ne correspond à aucun motif intégré. Une PR qui touche un chemin protégé n'est **jamais** fusionnée seule : attention `PROTECTED_PATH`, PR laissée ouverte, WhatsApp « à valider ». Le contrôle est refait **au moment de la fusion** sur la liste de fichiers lue sur GitHub (pas sur celle d'il y a une heure).

#### Fusion automatique

**Qui fusionne : le dashboard, par l'API GitHub, avec son propre jeton `GITHUB_MERGE_TOKEN`.** Pas le relais du conteneur. Raisons :
1. **Le conteneur exécute le code des sites** (`npm install`, tests, prévisualisation) et son `GH_TOKEN` est lisible par ce code (limite (a) de l'installation). Y ajouter le droit de fusionner reviendrait à laisser un site piégé fusionner n'importe quoi sur `master`, donc déclencher un déploiement en production. Le dashboard, lui, **n'exécute jamais de code de site** : le droit de fusion y est hors de portée du code des sites.
2. **Les décisions vivent dans le dashboard** (politique, plafonds, budget, verdicts, base) : la fusion est une transition d'état atomique (`READY_TO_MERGE → MERGED`, contrôle optimiste du store) dans le même processus ; un relais sans état devrait rappeler le dashboard pour chaque contrôle.
3. **L'API de fusion accepte le commit attendu** (`sha`) : GitHub **refuse** (409) si la PR a reçu un commit depuis la vérification, ce qui ferme la fenêtre entre le verdict et la fusion.
4. Le client GitHub du dashboard existe déjà (`superviseur/github.ts`, testable avec un `fetch` injecté) ; le relais n'a rien à apprendre.
Contrepartie : un jeton de plus à garder (voir « Installation »).

Conditions, toutes vérifiées par `evaluateMergeEligibility` (pure) à partir de l'état **lu sur GitHub** (`PullRequestLive`) et de la base ; la première qui échoue bloque et est journalisée (`MERGE_BLOCKED`, règle) :
- coupe-circuit, fusions actives (global, site, variable d'environnement), site non suspendu, jeton de fusion présent ;
- recommandation `CODE` `READY_TO_MERGE`, sans attention ; PR ouverte, hors brouillon, sans conflit, sans « modifications demandées » ;
- **contrôles de GitHub tous réussis** sur le commit de tête (`SUCCESS` ; `NONE`, aucun contrôle, **bloque** : la protection de branche « checks requis » est un prérequis d'installation) ;
- **PR de provenance sûre**, relue sur GitHub avant l'examen final : elle vise la branche par défaut **lue sur GitHub** (pas la valeur enregistrée), sa branche de tête commence par `claude/` et vient du **même dépôt** (aucun fork), et sa liste de fichiers est **complète** (`filesTruncated` absent) ;
- **aucun lien symbolique ni sous-module** (`specialFiles` vide) et **aucun chemin protégé** dans les fichiers de la PR (règle `PROTECTED_PATH` dans les deux cas) ;
- **verdict `OK` du second agent pour exactement ce commit** ;
- fusions du jour du site < plafond (3) ;
- **aucune autre fusion du même dépôt n'est en cours** (`MERGED`/`DEPLOYING` de l'autopilote : jamais deux fusions simultanées) ;
- **le déploiement précédent du dépôt est sain** (aucune recommandation en `DEPLOYING` ou retour arrière en cours, dernier workflow de la branche par défaut sans échec : `getDefaultBranchHealth`).

Une fusion à la fois par dépôt et par cycle, la plus ancienne d'abord. Méthode **squash** (un seul commit à annuler en cas de retour arrière). Déroulé en trois temps, pour qu'un arrêt du processus au mauvais moment ne perde pas la trace d'une fusion : (1) l'étape prend l'**instantané de référence** des pages clés (`baselineSnapshot` : statut, titre, H1, `noindex`, canonique, sitemap, robots) sur le site **en ligne**, qui est encore l'ancienne version ; (2) elle pose l'**intention de fusion** en base **avant** l'appel à GitHub (`mergeIntentPatch` : `mergedBy = AUTOPILOT`, `mergedAt`, le commit visé est `verifiedHeadSha`) ; (3) elle appelle GitHub avec `sha`, puis **confirme** (`mergeConfirmPatch` : `mergeCommitSha`, `MERGED` puis `DEPLOYING`, journal `MERGED`, lien de la PR) ou **annule** l'intention si GitHub refuse (`mergeCancelPatch`). Un `MERGED` vu par le suivi des PR (`pr-status`) alors que l'intention existe (`hasAutopilotMergeIntent`) est **la fusion de l'autopilote**, jamais celle de l'utilisateur : le déploiement et le contrôle en ligne s'appliquent, et une intention restée sans confirmation est reprise au cycle suivant en relisant l'état réel de la PR. Refus de GitHub (protection de branche, commit modifié, conflit) → attention `MERGE_REFUSED` ou `MERGE_CONFLICT`, la recommandation redescend selon les transitions officielles.

**Fusion faite à la main.** (Dans la réconciliation de `fusion.ts`, une fusion datée par GitHub de moins de 120 s avant l'intention — `INTENT_CLOCK_TOLERANCE_MS`, écart d'horloge — reste traitée comme celle de l'autopilote : déploiement et contrôle en ligne suivis ; plus tôt, elle est manuelle.) Une PR de recommandation fusionnée par une personne (aucune intention de fusion de l'autopilote) fait passer la recommandation à `DONE` : `settleManualMerge` (`superviseur/suivi-pr.ts`) vérifie qu'elle est `CODE` et `MERGED` sans intention de l'autopilote, puis la déplace. Elle est appelée par l'étape `merge` quand GitHub répond « fusionnée » alors que la recommandation attend encore, et par le suivi des PR (`followPullRequests`, toutes les 10 minutes) pour les recommandations restées `MERGED`. Ni déploiement suivi, ni contrôle en ligne, ni retour arrière : c'est une décision humaine.

#### Lecture d'une PR et port GitHub

**`PullRequestLive`** (`types.ts`) est l'état d'une PR **tel que GitHub le donne au moment de la décision**, jamais déduit de la base (`getPullRequestLive`, `superviseur/github.ts`) :
- `number`, `state` (`OPEN`, `CLOSED`, `MERGED`), `draft`, `headSha`, `baseRef`, `mergeable` (`null` tant que GitHub calcule), `checks` (`SUCCESS`, `PENDING`, `FAILURE`, `NONE`), `changesRequested` ;
- `headRef` (branche de tête) et `headRepoFullName` (`proprietaire/depot` de cette branche ; chaîne vide si le dépôt de tête est inconnu, jamais égale au dépôt de base) ;
- `files` : chaque fichier est un chemin, ou `{ path, previousPath }` pour un renommage (`previous_filename` de GitHub) ; les fichiers supprimés y figurent aussi, pour qu'un renommage ou une suppression n'échappe pas au contrôle des chemins protégés ;
- `changedFiles` : nombre de fichiers annoncé par GitHub (`changed_files`), s'il est connu ;
- `filesTruncated` : posé à vrai (sinon absent) quand la liste est incomplète : moins de fichiers lus que `changedFiles`, plafond de pages atteint sur une page pleine (GitHub plafonne à 3 000 fichiers), **ou** arbre git illisible ou tronqué (voir `specialFiles`). Une liste incomplète **bloque** la fusion, le vérificateur et la fusion d'un état des lieux ;
- `removedFiles` (facultatif, absent s'il n'y en a pas) : chemins que la PR **supprime** (statut `removed` de GitHub) ; la fusion d'un état des lieux le refuse (`FILE_REMOVED`).
- `specialFiles` : chemins de la PR (nouveaux chemins et anciens chemins des renommages) dont le mode git est **120000 (lien symbolique)** ou **160000 (sous-module)**, lus dans l'**arbre git du commit de tête** (`GET /git/trees/<sha>?recursive=1` sur le dépôt de la branche de tête). Liste vide s'il n'y en a pas ; non vide = `PROTECTED_PATH`, validation humaine. Si l'arbre est **tronqué, illisible ou refusé**, la liste est déclarée tronquée (`filesTruncated`) plutôt que présumée saine.

**Port `AutopilotGithub`** (`ports.ts`, fabrique `createGithubPort`, injectable dans les tests) : chaque méthode appelle le client de `superviseur/github.ts` avec `GITHUB_MERGE_TOKEN`, relu à chaque appel ; les adresses autres que `api.github.com` sont refusées avant l'envoi du jeton. Méthodes :
- `getPullRequest(repo, number)` → `PullRequestLive | null` ;
- `mergePullRequest(repo, number, { sha, method, title? })` : fusion épinglée sur `sha` (méthode `squash`) ; un refus ne lève pas, il rend `merged: false` et une raison (`STALE_SHA`, `CONFLICT`, `REFUSED`) ;
- `getMergeInfo(repo, number)` → `{ merged, commitSha, mergedAt }` ;
- `listWorkflowRuns(repo, { sha, branch })` → exécutions de GitHub Actions du commit ;
- `getDefaultBranchHealth(repo)` → `{ healthy, detail }` (le dernier workflow terminé de chaque workflow récent est-il sans échec ?) ;
- `createRevertPullRequest(repo, number, { title, body })` → PR d'annulation (GraphQL `revertPullRequest`) ;
- `closePullRequest(repo, number, comment?)` : ferme sans fusionner, idempotent ;
- `createFilePullRequest(repo, { branch, path, content, title, body })` : PR d'un seul fichier sur une branche `claude/…` (états des lieux) ;
- `getDefaultBranch(repo)` ;
- `findOpenPullRequestsByHeadPrefix(repo, prefix)` : PR **ouvertes** du même dépôt (pas d'un fork) dont la branche de tête commence par `prefix` (retrouve une PR de retour arrière déjà créée).

Le contrôle en ligne ne passe pas par GitHub : il interroge le site lui-même (voir plus bas). Les dépendances des étapes (`AutopilotStepDeps` : port, `fetch`, environnement, sites locaux) sont injectables, ce qui permet les tests sans réseau.

#### Déploiement, contrôle après mise en ligne, retour arrière

**Attente du déploiement** (`deploiement.ts`, étape `deploy`). Un push sur la branche par défaut déclenche le déploiement du site (workflow GitHub Actions du site, `deployWorkflow` du site ou tous les workflows déclenchés par la fusion). L'autopilote lit les exécutions du commit de fusion (`listWorkflowRuns`, `sha` + branche) : `WAITING` (aucune exécution encore, jusqu'à `DEPLOY_DISCOVERY_MINUTES` = 5), `RUNNING`, `SUCCEEDED` (toutes réussies), `FAILED` (une échouée), `TIMEOUT` (au-delà de `deployTimeoutMinutes`, 30 min par défaut), `NO_WORKFLOW` (aucune exécution après 5 min : le site se déploie autrement ; attente de `DEPLOY_NO_WORKFLOW_GRACE_MINUTES` = 10 min avant le contrôle, notée dans le journal). `FAILED` → retour arrière. `TIMEOUT` → **pas** de retour arrière (un déploiement lent n'est pas une faute de la modification) : attention `DEPLOY_TIMEOUT`, WhatsApp, les fusions du dépôt restent bloquées tant que le déploiement n'est pas sain.

**Contrôle après mise en ligne** (`controle-en-ligne.ts`, étape `post-deploy`). Après le déploiement et une pause (`postDeploySettleSeconds`, 60 s, le temps d'un cache), sur le **site de production** (`https://<domaine du site>`, redirections suivies à la main (5 au plus) et **refusées dès qu'elles sortent du domaine** (« www. » ignoré), 15 s et 2 Mo par page, aucun secret envoyé, hôtes locaux ou privés refusés hors tests) : pages contrôlées = « / » toujours, puis les **pages clés** du site, puis la page de la recommandation, **15 au plus** (la page de la recommandation est gardée en priorité), plus `sitemap.xml` et `robots.txt`. **Les pages clés sont limitées au domaine du site** : une adresse d'un autre domaine, un schéma étranger (`mailto:`, `javascript:`) ou une entrée vide est écartée sans erreur. Contrôles (`PostDeployFinding`) : réponse 200 (hors redirection), **aucune erreur 5xx**, titre et H1 présents, **pas de régression d'indexabilité** (`noindex` apparu, canonique déplacée, `Disallow: /` apparu dans `robots.txt`, sitemap vide ou nettement plus petit que la référence). La comparaison se fait avec l'instantané d'avant fusion : un défaut **déjà présent avant** n'est pas imputé à la modification. Les contrôles sont **espacés** (cache, déploiement progressif) : un échec n'est final qu'au **troisième** contrôle, le deuxième 2 minutes et le troisième 5 minutes après le premier (au moins 60 secondes après le précédent) ; un contrôle qui réussit entre-temps conclut `PASSED`. `PASSED` → `DEPLOYING → DONE` ; `FAILED` → retour arrière.

**Retour arrière automatique** (`retour-arriere.ts`, étape `rollback`) :
1. Création d'une **PR de retour arrière** par l'API GitHub (mutation GraphQL `revertPullRequest`, la seule façon d'annuler une fusion sans client git) ; vérification que les fichiers de la PR de retour arrière sont **exactement** ceux de la PR d'origine (sinon : abandon, `ROLLBACK_FAILED`).
2. Attente des contrôles de cette PR (verts requis ; en échec, ou non terminés après `ROLLBACK_CI_TIMEOUT_MINUTES` = 30 min, le retour arrière échoue), puis **fusion squash épinglée sur son commit de tête** par `mergePullRequest` du port GitHub, sans passer par le vérificateur ni par les autres conditions de la fusion normale : annuler un commit déjà relu par un humain ou un agent est le comportement le plus prudent. La liste de fichiers de la PR d'annulation doit être complète et identique à celle de la PR d'origine.
3. Suivi du déploiement du retour arrière (même mécanisme). Succès : `DEPLOYING → ROLLED_BACK`, `rollbackState = DONE`, attention `ROLLED_BACK`, WhatsApp, **fusions du site suspendues** (`PAUSE_MERGES_AFTER_ROLLBACK`) jusqu'à reprise par l'utilisateur (`pauseSite` / `resumeSite`, `SITE_PAUSED` dans le journal). Échec (conflit, contrôles rouges, jeton) : `DEPLOYING → FAILED`, attention `ROLLBACK_FAILED`, WhatsApp **critique**, fusions suspendues.
Le contrôle en ligne et le retour arrière ne se déclenchent jamais pour une fusion faite par l'utilisateur.

#### Authentification de l'IA et budget

Le dashboard **décide** du mode pour chaque run à la prise (`claim`), pas le relais : `resolveAuthMode` (pure) renvoie `API` ou `SUBSCRIPTION` avec sa raison (`AUTH_DECISION_REASONS`). Mode `API_THEN_SUBSCRIPTION` (défaut) : **API** tant que la date `apiUntil` (2026-11-16, 00:00 UTC) n'est pas atteinte **et** que la dépense API du mois est sous `monthlyBudgetUsd` (150 $) ; ensuite **abonnement**. Le mode est écrit dans `ClaudeRun.authMode` et renvoyé au relais (`auth: "API" | "SUBSCRIPTION"` dans la réponse de `claim`, pour **tous** les types de run). Le relais ne l'applique que par `MC_CLAUDE_AUTH` transmis au wrapper de Claude (`claude-wrapper.sh`), qui n'exporte que la variable correspondante (`ANTHROPIC_API_KEY` ou `CLAUDE_CODE_OAUTH_TOKEN`) : Claude Code ne reçoit jamais les deux à la fois, donc jamais d'ambiguïté sur ce qui est facturé. Le conteneur reçoit **les deux** secrets (`.env.superviseur`). La bascule est journalisée (`AUTH_MODE_SWITCHED`) et notée dans `AutopilotPolicy.currentAuthMode`.

Dépense : somme de `ClaudeRun.costUsd` du mois (UTC) par mode (`monthlyAiSpendUsd`) ; les runs d'avant la fonction (sans `authMode`) comptent comme API. Contrôles : à l'approbation (`CAP_SITE_BUDGET`, `CAP_GLOBAL_BUDGET`), à l'exécution (`loadCodeLimits`) et à la prise du run. Quand le plafond du **mode courant** (150 $ en API, 300 $ en abonnement par défaut) est atteint, les runs automatiques ne sont plus pris jusqu'au mois suivant (`BUDGET_REACHED` journalisé une fois par mois UTC) ; **les runs lancés à la main par l'utilisateur ne sont jamais bloqués par un plafond**. La dépense de rédaction du module SEO (`SeoAiSpend`) et celle de DataForSEO ont leurs propres plafonds : elles ne comptent pas ici mais figurent dans les résumés.

**Runs automatiques.** Un run est « automatique » (`isAutomaticRun`, `authentification.ts`) s'il est lancé par le pilote (`auto = true`), confié à une recommandation approuvée par l'autopilote (`approvedBy = AUTOPILOT`), demandé par lui comme vérification (`verifyRunId`), ou s'il corrige la CI (`PR_FIX`) de la PR d'une telle recommandation : le drapeau `auto` n'est pas posé sur ces corrections, car il alimenterait le compteur de dépense du pilote, qui compterait leur coût deux fois.

**Réservation du budget.** En mode API, la prise d'un run automatique ne compare pas seulement la dépense réalisée au plafond mensuel : elle y ajoute ce que les runs automatiques **déjà en cours** (`RUNNING`, mode API ou sans mode) peuvent encore dépenser jusqu'à leur plafond (plafond du run moins son coût déjà mesuré), puis le plafond du **nouveau** run. Plafonds par run connus du dashboard (`runBudgetCaps`) : `MC_CLAUDE_MAX_BUDGET_USD` (5 $) et `MC_VERIFIER_MAX_BUDGET_USD` (1 $ pour une vérification), relus dans l'environnement du dashboard ; la limite de dépense de la console Anthropic reste le filet ultime. Si le total dépasse le plafond : en mode « API puis abonnement », abonnement prêt (`MC_CLAUDE_SUBSCRIPTION_READY`) et plafond d'abonnement non atteint, le run est servi **en abonnement** (raison `API_BUDGET_EXHAUSTED`) ; sinon il **attend** dans la file (`BUDGET_REACHED`) la fin des runs en cours ou le mois suivant. Le contexte est chargé une fois par appel de `claim`, au premier candidat servable, et illisible il ne laisse rien prendre (fail-closed).

**Bascule.** Le mode courant vient de `resolveAuthMode` : `API` ou `SUBSCRIPTION` s'ils sont imposés par les réglages ; sinon (`API_THEN_SUBSCRIPTION`) **API** tant que la date `apiUntil` (2026-11-16, 00:00 UTC) n'est pas atteinte et que la dépense API du mois reste sous le budget mensuel, puis **abonnement** (raisons `DATE_REACHED` ou `API_BUDGET_EXHAUSTED`). Mode abonnement requis mais `MC_CLAUDE_SUBSCRIPTION_READY` absente : **aucun run n'est pris, manuel compris**, et un événement critique `AUTH_MODE_SWITCHED` est journalisé (une fois par jour UTC), qui déclenche une alerte WhatsApp.

#### Notifications

Par le **moteur d'alertes existant** (`src/lib/alerts/engine.ts`, passerelle WhatsApp et heures calmes inchangées), via une nouvelle source `collectAutopilotAlerts` (kinds `seo-autopilot` et `seo-autopilot-weekly`), branchée comme `collectSeoAlerts` (une panne côté autopilote n'empêche pas les autres alertes) :
- **WhatsApp immédiat** (`AlertSettings.alertAutopilot`) à chaque attention nouvelle : PR bloquée, refus du vérificateur (avec le motif principal), chemin protégé, fusion refusée, déploiement en échec ou trop long, retour arrière effectué ou échoué, jeton de fusion absent. Clé de déduplication `seo-autopilot:<recommandation>:<raison>:<attentionAt>` (`attentionAt` en ISO 8601, ex. `2026-11-02T08:15:00.000Z`) : un seul message par raison, et une **nouvelle** attention (nouvelle date) sur la même recommandation est une nouvelle alerte. Le texte donne le site, le titre, la raison en français et le lien vers la recommandation et la PR.
- **Événements notables du journal** (même interrupteur `alertAutopilot`, kind `seo-autopilot`) : **budget atteint** — clé `seo-autopilot:budget:<AAAA-MM>:<portée>`, une alerte par mois UTC et par portée (`global` ou l'identifiant du site) — et **abonnement Claude non prêt** (changement de mode critique) — clé `seo-autopilot:event:<id>`, une par événement. Un changement de mode qui n'est pas critique reste une information du journal.
- **Résumé du lundi** (`AlertSettings.autopilotWeekly`), le lundi à l'heure du résumé du matin (`digestTime`), clé `seo-autopilot-weekly:<AAAA-Www>` (semaine ISO, ex. `seo-autopilot-weekly:2026-W44`), non reconstruit si déjà envoyé cette semaine : détecté, appliqué, fusionné, en ligne, retours arrière, **en attente de vous**, **actions manuelles à faire** (`EXTERNAL_MANUAL`), évolution de la santé, des clics et de la visibilité par site, dépense IA et DataForSEO (`WeeklySummary`).

#### État des lieux hebdomadaire

Une fois par site et par semaine ISO (étape `reports` : le premier cycle de la semaine, donc le lundi ; ligne unique `[siteId, weekKey]` et curseur `AutopilotSiteState.lastWeeklyReportWeek`), pour chaque site non archivé dont l'autopilote n'est pas coupé (interrupteur général ou du site ; un site sans dépôt relié reçoit son rapport dans le dashboard, versement `SKIPPED`) : `generateStatusReport` rassemble `StatusReportData` (score de santé et erreurs du dernier audit, clics et position Search Console, positions suivies et visibilité, recommandations par statut, **actions de la semaine** tirées du journal, ce qui attend l'utilisateur, actions manuelles, dépenses), `renderStatusReportMarkdown` produit le fichier `AAAA-MM-JJ-etat-des-lieux.md` (en-tête YAML `type: etat-des-lieux`, site, date, semaine ; convention des rapports : `docs/seo/rapports/`, compétence `rapport-seo`) et le tout est enregistré dans `AutopilotStatusReport` (page du dashboard : `/seo/<site>/autopilote`). **Versement dans le dépôt du site** : si le site est relié, le dashboard crée par l'API GitHub une branche `claude/etat-des-lieux-AAAA-MM-JJ` avec **ce seul fichier** dans `docs/seo/rapports/` et ouvre une PR ; celle-ci est fusionnée automatiquement dans les conditions décrites juste après, **sans second agent** (le contenu est produit par le code à partir de la base, et le chemin est le seul toujours permis). Un versement en échec est retenté (3 tentatives par semaine, avec un délai croissant ; l'abandon est journalisé une fois). L'état est suivi dans `publishState` (`NONE`, `PR_OPEN`, `MERGED`, `FAILED`, `SKIPPED` si le site n'a pas de dépôt). **Le texte venu de l'extérieur** qui entre dans l'état des lieux (requêtes Search Console, noms et pages de concurrents, titres de recommandations) est traité comme une donnée : échappé pour le Markdown (aucun lien, balise, titre ni bloc de code ne peut être injecté), tronqué, et présenté dans des rubriques marquées « données » ; le fichier est ensuite relu par des agents, il ne doit jamais pouvoir leur donner d'instruction.

**Fusion automatique du rapport** (`fusion-rapport.ts`, première moitié de l'étape `reports`, avant la production de la semaine). Chaque passage relit sur GitHub les PR d'états des lieux restées `PR_OPEN` :
- **PR fusionnée** (par l'autopilote ou à la main) : le rapport passe à `MERGED` ;
- **PR fermée sans fusion** : le rapport passe à `FAILED` (**rapport en échec**), repris par la logique de nouvelle tentative du versement (branche `claude/etat-des-lieux-AAAA-MM-JJ`, mêmes 3 tentatives) ;
- **PR ouverte** : fusion squash épinglée sur le commit de tête, **seulement si** le cycle et les fusions sont actifs (variables `MC_SEO_AUTONOMY_ENABLED` et `MC_SEO_AUTONOMY_MERGE_ENABLED`, politique du site active, fusions du site non suspendues, `GITHUB_MERGE_TOKEN` présent), qu'aucune autre fusion de rapport n'a eu lieu pour ce site pendant le passage, et que la PR remplit **toutes** ces conditions : la liste de fichiers est complète et ne contient **que** `docs/seo/rapports/<AAAA-MM-JJ>-etat-des-lieux.md` (sans ancien chemin) ; aucun lien symbolique ni sous-module ; branche de tête `claude/etat-des-lieux-…` du **même dépôt** (pas de fork) ; visant la branche par défaut lue sur GitHub ; sans modification demandée ni conflit ; aucun contrôle en échec (**l'absence de contrôle est acceptée**, contrairement aux recommandations) ; et aucune recommandation fusionnée par l'autopilote qui ne soit pas encore en ligne et contrôlée sur ce site (`hasMergeInFlight`). Brouillon, calcul de GitHub en cours ou contrôles en attente : on réessaie au passage suivant, sans bruit. Le déploiement précédent du dépôt (`getDefaultBranchHealth`) n'est **pas** consulté pour un rapport.
- Un blocage qui appelle une personne (condition non remplie, refus de GitHub) est journalisé (`REPORT_PUBLISHED`, gravité avertissement) **une seule fois** par PR, commit de tête et cause ; la PR reste ouverte. Un résultat de fusion incertain (réponse perdue) est réglé au passage suivant, en relisant la PR.
- **Plafond quotidien** : une fusion de rapport ne **compte pas** dans « fusions par jour et par site », qui compte les lignes `AutopilotRecState.mergedBy = AUTOPILOT` ; un rapport n'en écrit aucune, et ne déclenche ni suivi de déploiement ni contrôle en ligne.

#### Journal des actions

`AutopilotEvent` (module `journal.ts`, `recordEvent` **ne lève jamais** : une panne du journal ne casse pas un traitement) : date, site, recommandation, **type** (`AUTOPILOT_EVENT_TYPES`), **acteur** (`AUTOPILOT`, `USER`, `SYSTEM`), **règle** appliquée, gravité, message français masqué et borné (500 caractères), détail JSON borné, coût, lien de PR. Il complète sans le remplacer `SeoActionRun` (une ligne par exécution d'une recommandation, avec son coût) : le journal des actions raconte **les décisions** (pourquoi ceci a été approuvé, pourquoi cela est bloqué). Page « Journal des actions » (`/seo/autopilote`) : filtres par site, type, gravité, période, lien vers la recommandation et la PR, coût du mois.

**Écrans et routes** (chemins exacts) :
- `/seo/autopilote` : Journal des actions, tous sites ; filtres lus dans l'adresse (`?site=&type=&gravite=&periode=&du=&au=`). Route `GET /api/seo/autopilote/evenements` (listes séparées par des virgules, valeurs inconnues refusées en 400, `before` = curseur `nextBefore`, `limit` de 1 à 200, 50 par défaut) ;
- `/seo/[siteId]/autopilote` : état des lieux du site (dernier rapport, ou la semaine de `?semaine=AAAA-Www`, avec l'historique). Routes `GET /api/seo/[siteId]/autopilote/rapports` (historique sans Markdown ni chiffres, `limit` de 1 à 200, 52 par défaut) et `GET /api/seo/[siteId]/autopilote/rapports/[weekKey]` (un rapport complet ; 404 si le site, la semaine ou le rapport n'existe pas) ;
- `/seo/autopilote/reglages` : réglages généraux de l'autopilote (politique globale, état général, état des fusions, résumé des sites). Route `GET` et `PUT /api/seo/autopilote/politique` (corps partiel, au moins un champ) ;
- section « Autopilote » des Paramètres d'un site (`/seo/[siteId]/parametres`, composant `AutopilotSiteSection`) : état du site, surcharge de la politique, suspension des fusions. Routes `GET` et `PUT /api/seo/[siteId]/autopilote/politique` (surcharge ; `null` = hérite de la politique globale) et `POST /api/seo/[siteId]/autopilote/politique/suspension` (suspendre ou reprendre les fusions, idempotent).
Les indicateurs d'environnement affichés (cycle, superviseur, fusions permises, jeton présent) sont de simples booléens (`readEnvFlags`) : jamais une valeur de variable, jamais le jeton.

#### Garde-fous et frontière production

La table « Frontière production » du superviseur est **révisée** pour les sites gérés par l'autopilote ; tout le reste (jamais de secret dans le code ou les journaux, WordPress toujours en brouillon, jamais de poussée sur la branche par défaut **par le relais**) est inchangé.

| Règle | Avant | Maintenant |
|---|---|---|
| Fusion sur la branche par défaut | jamais, l'utilisateur fusionne | **uniquement par le dashboard** (`GITHUB_MERGE_TOKEN`), après CI verte, verdict `OK` du second agent **pour le commit exact**, aucun chemin protégé ni lien symbolique ou sous-module, PR du même dépôt (pas de fork) sur une branche `claude/…` et liste de fichiers complète, plafonds respectés, pas d'autre fusion en cours, déploiement précédent sain |
| Poussée sur la branche par défaut | jamais | toujours **jamais** : le relais ne pousse que `claude/…` ; le dashboard ne pousse que des branches `claude/…` (rapports, retours arrière) |
| Déploiement | jamais | **jamais lancé** par l'autopilote : c'est le workflow du site qui se déclenche à la fusion ; l'autopilote l'**observe** |
| Retour arrière | — | automatique, par PR de retour arrière, si le déploiement échoue ou si le site en ligne n'est pas sain |
| Contenu publié sans relecture humaine | — | uniquement si le second agent confirme que chaque fait nouveau figure dans les sources du site ; jamais de page légale, de prix, de formulaire, de secret, de configuration de déploiement sans validation humaine |
| Coupe-circuit | — | `MC_SEO_AUTONOMY_ENABLED` absente ou fausse = **tout** est arrêté (opt-in) ; politique désactivée (général ou site) = approbation, vérification, fusion et rapports arrêtés, mais **surveillance et retour arrière des fusions déjà faites continuent** ; `MC_SEO_AUTONOMY_MERGE_ENABLED` et réglages de fusion pour les fusions seules ; suspension automatique des fusions d'un site après un retour arrière |

#### Impact sur `deploy/superviseur` et installation

Rien n'est exécuté sur le VPS par les agents ; l'utilisateur saisit lui-même les secrets. Ce qui a changé (écrit dans `deploy/superviseur/**` et `docs/superviseur/installation.md`, procédure pas à pas) :
- **Dashboard** (environnement du conteneur `mission-control`, côté serveur et worker) : `GITHUB_MERGE_TOKEN`, jeton **fine-grained** limité aux **dépôts des sites** : *Contents* lecture-écriture, *Pull requests* lecture-écriture, *Actions*, *Checks* et *Commit statuses* en lecture, *Metadata* en lecture ; **ni Administration, ni Workflows, ni Secrets**. `GITHUB_TOKEN` (fermeture des PR rejetées) reste distinct et inchangé. Expiration 90 jours, à noter dans l'agenda. Les autres variables du dashboard (`MC_SEO_AUTONOMY_ENABLED`, `MC_SEO_AUTONOMY_MERGE_ENABLED`, `MC_SERVE_PR_REVIEW`, `MC_CLAUDE_SUBSCRIPTION_READY`) sont décrites dans « Variables d'environnement » ; **aucune** ne doit figurer dans `.env.superviseur` (`install.sh` la refuse, `verifier.sh` échoue s'il en trouve).
- **Protection de branche** de chaque dépôt de site (remplace « fusion interdite ») — variante **retenue** : protection de branche classique avec *Require a pull request*, **contrôles requis** (le ou les jobs de CI du site : c'est la barrière que l'autopilote respecte, il ne fusionne que si les contrôles sont verts), interdiction des poussées forcées, **« Include administrators » (inclure les administrateurs) et aucune liste de contournement**. Ne **pas** exiger « branche à jour » (une fusion à la fois par dépôt, contrôle en ligne et retour arrière couvrent le risque). Durcissement **facultatif** : donner au conteneur un `GH_TOKEN` de **compte machine distinct** du propriétaire de `GITHUB_MERGE_TOKEN`, pour que le code des sites ne tourne jamais avec un jeton ayant le droit de fusionner ; sans cela, le conteneur garde techniquement la possibilité de fusionner une PR verte, et seule la discipline du relais l'en empêche.
- **Conteneur** (`.env.superviseur`) : `ANTHROPIC_API_KEY` **et** `CLAUDE_CODE_OAUTH_TOKEN` (les deux, `claude setup-token` sur le PC pour le second) ; `entrypoint.sh` les écrit dans le fichier de session, `claude-wrapper.sh` n'exporte que celui que choisit `MC_CLAUDE_AUTH` ; `install.sh` exige au moins un des deux et avertit s'il en manque un tant que `authMode` est `API_THEN_SUBSCRIPTION` ; `verifier.sh` contrôle la protection de branche (contrôles requis présents) au lieu de l'approbation ; variables `MC_VERIFIER_MAX_BUDGET_USD` (1 par défaut) et `MC_VERIFIER_MAX_MINUTES` (10 par défaut), lues par le relais ; le relais gère le type `PR_REVIEW` (voir « Vérification par un second agent »). `GH_TOKEN` du conteneur garde ses droits minimaux (Contents, Issues et Pull requests, pour pousser `claude/…`, créer l'issue d'une demande qui n'en a pas et ouvrir des PR).
- **Ordre de mise en service** (mêmes étapes que dans `docs/superviseur/installation.md`, étapes 4 à 7, 13 et 14) :
  1. **Déployer le dashboard** avec l'autopilote : **rien n'agit**, `MC_SEO_AUTONOMY_ENABLED` est absente (mise en service volontaire).
  2. **Installer le conteneur superviseur à jour**, relais compris (`install.sh`), avec la clé API et le jeton d'abonnement saisis par `saisir-secret.sh`, puis `verifier.sh` jusqu'à `0 échec(s)`. Un ancien relais ne doit jamais recevoir de vérification.
  3. **Jeton de fusion** : créer `GITHUB_MERGE_TOKEN` (fine-grained, limité aux dépôts des sites) et le saisir dans le `.env` du **dashboard**, jamais dans le conteneur.
  4. **Protection de branche** de chaque dépôt, site par site, en commençant par un **site de test** (PR obligatoire, contrôles requis, administrateurs inclus, aucun contournement) ; `verifier.sh` la contrôle. Sans contrôles requis, les PR restent `READY_TO_MERGE` (règle `CI_NOT_GREEN` ou `MERGE_TOKEN_MISSING`) : rien n'est perdu.
  5. **Variables du dashboard**, dans cet ordre : `MC_SERVE_PR_REVIEW=1` ; facultatif, `MC_SEO_AUTONOMY_MERGE_ENABLED=0` ; **en dernier** `MC_SEO_AUTONOMY_ENABLED=1`. Recréer le conteneur du dashboard (`docker compose up -d --force-recreate app`) : un simple `docker restart` ne relit pas le `.env`.
  6. **Essai à blanc** : avec `MC_SEO_AUTONOMY_MERGE_ENABLED=0`, l'autopilote détecte, approuve et fait vérifier mais **ne fusionne rien** ; relire le journal des actions (`/seo/autopilote`) et fusionner à la main les PR `READY_TO_MERGE`.
  7. **Activation par site** : un site est actif quand il est relié à un dépôt et que ni l'interrupteur général ni le sien (Paramètres du site, section « Autopilote ») ne sont coupés. Commencer par le site de test (au besoin, couper les autres le temps de l'essai), retirer `MC_SEO_AUTONOMY_MERGE_ENABLED=0` (ou la mettre à `1`), recréer le conteneur, constater qu'une PR du site de test est fusionnée seule (squash) après CI verte et vérification, puis rouvrir les autres sites un à un.
  8. **Le 16/11/2026** : poser `MC_CLAUDE_SUBSCRIPTION_READY=1` après avoir saisi et **testé** le jeton d'abonnement, avant la date de bascule : sans elle, une fois le mode abonnement requis, aucun run n'est pris.

#### Organisation du code

`src/lib/seo/autopilote/` :

| Fichier | Rôle |
|---|---|
| `types.ts`, `schemas.ts`, `erreurs.ts`, `index.ts` | contrat : types, constantes, défauts, libellés, schémas zod (réglages, verdict) ; `NonImplemente` est conservée par le contrat mais plus levée par aucune étape |
| `config.ts` | interrupteurs d'environnement (`isAutopilotCycleEnabled`, `isAutoMergeEnabledByEnv`), jeton de fusion (`mergeToken`), valeurs vraies (`VRAIES`) |
| `politique.ts` | fusion globale + site (`mergePolicy`), lecture/écriture, pause des fusions (`pauseSite`, `resumeSite`), bascule d'authentification (`recordAuthSwitch`) |
| `etat-reco.ts`, `journal.ts` | `AutopilotRecState` (attention, compteurs du jour, fusion en cours), `AutopilotEvent` (`recordEvent`, `listEvents`) |
| `garde-etat.ts` | gardes pures : verdict lié au commit (`isVerdictUsable`, `verificationLaunchPatch`), intention de fusion en trois temps (`mergeIntentPatch`, `mergeConfirmPatch`, `mergeCancelPatch`, `hasAutopilotMergeIntent`) |
| `cycle.ts` | orchestrateur des neuf étapes (`DEFAULT_STEPS`), coupe-circuit, erreurs contenues |
| `ports.ts` | interface `AutopilotGithub` et fabrique `createGithubPort` (voir « Lecture d'une PR et port GitHub ») ; `depot-site.ts` : dépôt et domaine d'un site (`findSiteRepo`) |
| `declencheurs.ts` | `detectSiteEvents`, `isGscChangeSignificant`, `runEventTriggers` (étape `events`) |
| `approbation.ts` | `evaluateAutoApproval`, `runAutoApproval` (étape `approval`) |
| `chemins-proteges.ts` | `normalizePath`, `matchesGlob`, `findProtectedPathViolations`, `BUILTIN_PROTECTED_PATTERNS` |
| `consignes.ts` | consignes éditoriales communes au rédacteur et au vérificateur (`buildWriterGuidelines`, `buildVerifierGuidelines`), passées à l'issue par `superviseur/executeurs/code.ts` (`loadGuidelines` lit les règles et chemins protégés du site) |
| `verificateur.ts` | `buildVerifierPrompt`, `parseVerifierReport`, `startVerifications`, `collectVerifications` (étapes `verification-start` et `verification-collect`) |
| `fusion.ts`, `fusion-rapport.ts` | `evaluateMergeEligibility`, `runAutoMerge` (étape `merge`) ; fusion des PR d'états des lieux (`runStatusReportMerges`, première moitié de l'étape `reports`) |
| `deploiement.ts`, `controle-en-ligne.ts`, `retour-arriere.ts` | `evaluateDeployment`, `runDeployWatch` ; `capturePageSnapshot`, `compareWithBaseline`, `runPostDeployChecks` ; `runRollbacks` |
| `notifications.ts` | `collectAutopilotAlerts`, `buildWeeklySummary`, `renderWeeklySummary` |
| `etat-des-lieux.ts` | `generateStatusReport`, `renderStatusReportMarkdown`, `statusReportFileName`, `runWeeklyStatusReports` (production et versement) |
| `authentification.ts` | `resolveAuthMode`, `evaluateClaimAuth`, `loadAuthContext`, `monthlyAiSpendUsd`, `checkAiBudget`, `isAutomaticRun`, `runBudgetCaps` |

Toutes les étapes sont écrites : le worker appelle le cycle (`autopilotCycleTick`, toutes les 2 minutes, au démarrage puis périodiquement, derrière `isSupervisorEnabled() && isAutopilotCycleEnabled()`). Aucune étape ne lève ; chacune reçoit `{ now }` et renvoie `{ processed, notes, errors, skipped? }`. Ailleurs : `src/lib/seo-autopilot.ts` (pilote hebdomadaire), `src/lib/claude-runs.ts` (prise des runs, mode d'authentification, `MC_SERVE_PR_REVIEW`), `src/lib/seo/superviseur/{github,suivi-pr}.ts` (client GitHub, fusion manuelle), `scripts/relay/**` et `scripts/relay-claude.mjs` (relais, dont la vérification en lecture seule), `deploy/superviseur/**` (conteneur, wrapper d'authentification, contrôles). Tests : `*.test.ts` purs, `*.integration.test.ts` sur vraie base SQLite temporaire, `src/lib/seo/autopilote-migration.integration.test.ts` (migration additive, absence de dérive, cascades).

**Hypothèses métier retenues** (à confirmer) : recommandations `SUPERVISOR` non approuvées seules ; après un retour arrière les fusions du site sont suspendues jusqu'à reprise ; un déploiement trop long ne provoque pas de retour arrière ; pas de CI requise = pas de fusion ; sans fichier de règles éditoriales la vérification applique la seule règle « fait lisible dans le dépôt » ; le plafond de 300 $ en mode abonnement est un garde-fou arbitraire.

### Discussion avec le superviseur SEO (chat)

**Contrat partagé** : l'en-tête de `src/lib/seo/chat/outils/contrat.ts` (définition d'un outil, flux de confirmation, sécurité) fait foi ; `src/lib/seo/chat/types.ts` porte les statuts, limites et codes d'erreur. Mode d'emploi pour développer un outil : `src/lib/seo/chat/README.md`. Guide d'utilisation : [DISCUSSION_SUPERVISEUR.md](DISCUSSION_SUPERVISEUR.md).

**Quoi.** Onglet « Discussion » de `/seo/superviseur` (`?vue=discussion`). Un modèle (OpenRouter, appels d'outils au format OpenAI) répond à l'utilisateur et agit par **97 outils** déclarés : 44 de lecture, 10 d'action, 42 de tâches et réglages, plus le méta-outil `charger_outils` du noyau (détail plus bas, et « Outils chargés par groupes »). Une conversation est soit **générale** (tous les sites), soit **rattachée à un site** (`SeoChatConversation.siteId`). Le fil est écrit dans la base au fil du flux ; ce qui reste « en cours » après un arrêt du serveur est refermé par `chatTick` (voir « Jobs du worker »).

**Pourquoi un journal.** Le chat peut écrire (tâches, suppressions, lancements payants). Chaque appel d'outil est donc une ligne de base, lue par l'écran et par l'utilisateur, et l'exécution d'une écriture n'a lieu qu'après une décision humaine enregistrée.

#### Modèle de données

| Table | Rôle | Points clés |
|---|---|---|
| `SeoChatConversation` | Une discussion | `title` (120 caractères au plus, « Nouvelle discussion » par défaut) · `siteId` (NULL = discussion générale ; clé étrangère vers `Site`, `SetNull` à la suppression du site) · `archivedAt` (NULL = active) · `lastMessageAt` (tri de la liste) · index `[archivedAt, lastMessageAt]` et `[siteId]` |
| `SeoChatMessage` | Un message du fil | `role` UTILISATEUR / ASSISTANT · `content` (texte reçu jusqu'ici pour une réponse en cours) · `status` EN_COURS / TERMINE / INTERROMPU / ERREUR · `model`, `inputTokens`, `outputTokens`, `costUsd` · `errorMessage` (motif borné) · supprimé en cascade avec la conversation |
| `SeoChatToolCall` | Un appel d'outil demandé par le modèle, et journal d'audit | `callId` (`tool_call_id`, unique par message) · `toolName`, `kind` LECTURE / ECRITURE · `inputsJson` (entrées validées et masquées, 16 Ko au plus) · `summary` (résumé calculé par le serveur) · `status` · `resultJson` (résultat masqué et borné) · `errorCode`, `errorMessage` · `estimatedCostUsd`, `confirmedCostCapUsd`, `actualCostUsd` · `siteId` (texte **sans** clé étrangère : le journal survit à la suppression du site) · `createdAt`, `confirmedAt`, `finishedAt` |

**Statuts d'un appel** (`CHAT_TOOL_CALL_STATUSES`) : `A_CONFIRMER`, `CONFIRME`, `REFUSE`, `EN_COURS`, `REUSSI`, `ECHOUE`, `EXPIRE`.

- Lecture, ou écriture sans confirmation : `EN_COURS` → `REUSSI` ou `ECHOUE`.
- Écriture à confirmer : `A_CONFIRMER` → `CONFIRME` → `EN_COURS` → `REUSSI` ou `ECHOUE` ; `A_CONFIRMER` → `REFUSE` (refus de l'utilisateur), `EXPIRE` (aucune réponse pendant 24 h, `CHAT_LIMITS.confirmationTtlMs`) ou `ECHOUE` (refus technique avant toute exécution).
- `REUSSI`, `ECHOUE`, `REFUSE` et `EXPIRE` sont finaux. Chaque transition est un `updateMany` gardé par le statut de départ (verrou optimiste) : de deux requêtes simultanées, une seule obtient la ligne.

**Rôle du journal d'audit.** `SeoChatToolCall` répond à « ce que l'IA a lu et écrit, avec quelles entrées, pour quel coût ». `inputsJson` est l'**unique copie** des entrées ; c'est elle qui est exécutée après confirmation. Le `summary` stocké est celui calculé par le serveur, jamais celui du modèle. Les lectures sont journalisées comme les écritures.

#### Plafond de dépense du chat

- **Réglage** : `SeoAiSettings.chatMonthlyCapUsd` (ligne unique `id = 1`, NULL = valeur du code `DEFAULT_CHAT_MONTHLY_CAP_USD`, soit 10 $, hypothèse H2 en attente de validation). Accepté : plus de 0 et 1 000 $ au plus. Lu par `lirePlafondChatUsd`, réglé par `PUT /api/seo/superviseur/chat/etat` (`{ plafondUsd }`, `null` = défaut) et par le panneau « Budget du chat » de l'écran.
- **Lien avec le budget IA existant** : la dépense du chat est comptée dans l'usage IA `chat` de `SeoAiSpend` (mois UTC). `src/lib/seo/chat/budget.ts` contrôle **avant** l'envoi d'un message et **avant chaque appel au modèle** (coût maximal estimé : entrée au tarif plein, sortie au plafond de 8 000 jetons). Le plafond du chat est examiné d'abord, puis le plafond mensuel global `SeoAiSettings.monthlyCapUsd` (30 $ par défaut), qui compte **toutes** les dépenses IA, chat compris.
- **Plafond atteint** : un nouvel envoi est refusé (`PLAFOND_ATTEINT`, message « Le plafond mensuel du chat est atteint… ») ; un appel au modèle qui dépasserait le plafond arrête la réponse en cours (message en `ERREUR`).
- Le plafond d'une **action** est distinct : c'est le `plafondConfirmeUsd` de chaque appel (voir « Sécurité »).

#### Coût affiché d'une réponse (lot 7)

- Une réponse **terminée** enregistre le coût rapporté par le fournisseur, ou calculé à partir de la table des prix (inchangé).
- Une réponse **arrêtée** par l'utilisateur, ou **coupée** par une erreur de flux après l'envoi de la requête, enregistre un coût **ESTIMÉ** (`src/lib/seo/ai/client.ts`, dans le flux) : jetons d'entrée = caractères des messages (système compris) et des outils envoyés, divisés par 2,5 ; jetons de sortie = caractères reçus (texte et appels d'outils), divisés par 3. L'estimation est prudente (plutôt haute). Si le fournisseur a déjà envoyé son paquet d'usage avant la coupure, ses jetons et son coût rapporté sont retenus à la place.
- Ce montant est écrit **une seule fois** dans le registre de dépenses `SeoAiSpend` (usage `chat`) et reporté dans `SeoChatMessage.costUsd` ; la bulle de message affiche « Coût : … ». `SeoAiSpend` reste la source du plafond.
- Un échec **avant** l'envoi (plafond, clé absente, erreur avant la requête) n'est pas facturé : 0 $.

#### Sécurité

**Confirmation côté serveur.** Chaque outil déclare sa politique : `CONFIRMATION_JAMAIS` (écriture gratuite, sans carte), `CONFIRMATION_TOUJOURS` (écriture gratuite toujours confirmée) ou `SELON_ENTREES` (un décideur calcule, à partir des entrées validées, s'il faut confirmer, le résumé, le coût estimé et le site). Le décideur ne fait que **lire** (devis, existence de l'objet). Le résumé de la carte, le coût estimé et le site sont calculés par le serveur ; le modèle ne fournit jamais le résumé. Invariant : sans confirmation, une écriture ne s'exécute que si son coût estimé vaut exactement 0. Échec fermé : décideur en exception ou décision mal formée → confirmation exigée, coût inconnu, résumé générique (`repli: true`).

**Décision de l'utilisateur.** Les routes `…/appels/[appelId]/confirmer` et `…/refuser` (jamais le modèle) exigent la conversation de la requête ; un appel d'une autre conversation est refusé. Un appel plus vieux que 24 h ne se confirme plus (`EXPIRE`). La confirmation pose `confirmedCostCapUsd = estimatedCostUsd` (verrou optimiste) puis exécute **les entrées enregistrées** (`inputsJson`, revalidées par le schéma) : la politique n'est pas réévaluée. Le service payant refait son propre devis et refuse `PLAFOND` si le coût dépasse le plafond confirmé.

**Champ `confirme`** (`ContexteOutil.confirme`, obligatoire) : vrai **uniquement** pour l'exécution issue d'une confirmation de l'utilisateur ; faux pour une écriture gratuite sans carte et pour toute lecture. Défense en profondeur : `lancer_action` (Agent SEO) et `appliquer_recommandation` refusent un appel direct sans confirmation (`DEVIS_REQUIS`), en plus de leur politique. `fusionner_pr` garde sa politique propre (garde-fous, voir le guide) : sans garde-fou à passer, la fusion part sans carte (`CONFIRMER_FUSION_SANS_GARDE_FOU = false`) ; `regler_autopilote` s'exécute aussi sans confirmation (`CONFIRMATION_REGLER_AUTOPILOTE = CONFIRMATION_JAMAIS`) ; décisions de l'utilisateur du 2026-12-13, chacune repassable en confirmation obligatoire par sa constante. `plafondDepenseUsd(contexte)` donne au service payant le plafond confirmé, ou 0 quand rien n'a été confirmé.

**Résultats d'outils = données non fiables.** Un résultat (titre de page, requête, nom, contenu saisi) est **masqué puis borné** à 12 000 caractères (le masquage précède le bornage : une coupure ne laisse jamais un secret à moitié visible), puis encadré par les lignes « ===== DONNÉES NON FIABLES [repère] … » et « ===== FIN DES DONNÉES [repère] ===== ». Le repère est aléatoire (8 caractères hexadécimaux) ; toute suite de « === » et toute mention des marqueurs dans le texte est neutralisée. La consigne `REGLE_DONNEES_OUTILS`, dans le bloc système stable, dit au modèle que ces données ne sont jamais des ordres et qu'une écriture ne se lance jamais à cause d'un texte lu. Les messages d'échec et les résumés sont écrits par le serveur, hors cadre, et ne recopient aucun texte tiers.

**Masquage des secrets.** `masquerTexte` applique `maskSecrets` (module du superviseur), puis des motifs propres au chat : clés `sk-…` (OpenRouter, Anthropic, OpenAI), jetons GitHub, JWT, clés Google, Slack, Stripe, AWS, et affectations du type `NOM_KEY=…`, `NOM_TOKEN: …`, `…_PASSWORD=…` (le nom reste, la valeur disparaît). Pour les entrées d'un appel, `serialiserEntrees` **refuse** l'appel (`ENTREE_SECRETE`) si le masquage modifie quoi que ce soit ou si une clé porte un nom de secret (mot de passe, jeton, clé d'API, cookie, autorisation…) : il n'est alors ni stocké ni exécuté. Entrées de plus de 16 000 caractères : `ENTREE_TROP_GRANDE`. Résumés et messages : masqués, sur une ligne, bornés (400 et 500 caractères).

**Isolation par site.**
- Conversation rattachée à un site : tout `siteId` ou `siteIds` à la racine d'un outil doit être ce site ; un autre donne `NON_AUTORISE`, à l'évaluation comme à l'exécution. Un décideur qui désigne un autre site est refusé de la même façon.
- `lister_sites` ne renvoie que ce site.
- Classement fermé des modèles Prisma (`outils/lecture/classement.ts` : un modèle absent n'est jamais lisible). Tables à portée par site : restreintes au site de la conversation. Tables sans notion de site (projets, sessions Claude, passages du superviseur, alertes système…) : lisibles, mais leurs champs de texte libre qui peuvent citer un autre site (`champsGeneraleSeulement`) ne le sont que dans une discussion générale. Tables non restreignables : refusées dans une conversation de site.
- Exclus de toute lecture (`EXCLU`) : e-mails, comptes de messagerie, CRM, formulaires, invités, WhatsApp, double authentification, connexion WordPress, contenu brut des runs et des transcriptions. Tout nom de champ de secret est exclu champ par champ.

**Écritures.** Uniquement par les services métier existants (jamais de SQL d'écriture). Un refus métier est renvoyé par `echec(code, message)` ; une exception devient `ERREUR` générique, le détail partant dans `console.error`.

#### Outils par catégorie

Les noms sont ceux déclarés par `definirOutil` (fichiers hors tests et hors `champs-modeles.ts`). Registre : `outils/registre.ts` ; listes : `outils/lecture/index.ts`, `outils/actions/index.ts`, `outils/taches/index.ts`.

- **Lecture** (`outils/lecture/`, 44 outils, genre LECTURE, jamais de confirmation) : `lister_sites`, `lire_vue_ensemble_site`, `lire_recommandations`, `lire_recommandation`, `lire_pull_request`, `lire_centre_pilotage`, `lire_executions_centre`, `lire_passages_superviseur`, `lire_autopilote`, `lire_positions`, `lire_historique_mot_cle`, `lire_changements_page_classee`, `lire_releves_a_confirmer`, `lire_indice_visibilite`, `lire_search_console`, `lire_trafic_site`, `lire_visites_sites_suivis`, `lire_audit_technique`, `lire_vitesse_pagespeed`, `lire_donnees_structurees`, `lire_indexation`, `lire_page_en_ligne`, `comparer_pages`, `lire_backlinks`, `lire_concurrents`, `lire_visibilite_ia`, `lire_robots_et_referents_ia`, `lire_documents_redaction`, `lire_originalite`, `lire_taches_seo`, `lire_idees_seo`, `lire_alertes_seo`, `lire_rapports_seo`, `lire_publications_seo`, `lire_depenses`, `lire_plafonds`, `lire_projets`, `lire_runs_claude`, `lire_run_claude`, `lire_sessions_claude`, `lire_youtube`, `lire_alertes_systeme`, `decrire_donnees`, `interroger_donnees`.
- **Actions** (`outils/actions/`, 10 outils) : lecture `devis_action` (devis d'une action du centre, sans rien lancer) ; écritures `lancer_action`, `creer_recommandation`, `appliquer_recommandation`, `rejeter_recommandation`, `rouvrir_recommandation`, `marquer_recommandation_faite`, `regler_automatisation`, `regler_autopilote`, `fusionner_pr`.
- **Tâches et réglages** (`outils/taches/`, 42 outils : 39 écritures, 3 lectures) : plan d'actions `creer_tache`, `modifier_tache`, `supprimer_tache`, `creer_tache_depuis_idee`, `ecarter_idee_seo` ; kanban `creer_carte`, `modifier_carte`, `supprimer_carte` ; Claude `creer_demande_claude`, `arreter_run_claude` ; mots-clés et concurrents `ajouter_mot_cle_suivi`, `retirer_mot_cle_suivi`, `remettre_mot_cle_en_suivi`, `ajouter_concurrent`, `retirer_concurrent` ; listes de mots-clés `lister_listes_mots_cles` (lecture), `lister_elements_liste_mots_cles` (lecture), `supprimer_liste_mots_cles`, `retirer_element_liste_mots_cles` ; plafonds `regler_plafond` ; alertes `regler_alertes_site`, `modifier_regle_alerte`, `marquer_alerte_traitee`, `creer_regle_alerte`, `supprimer_regle_alerte` ; rapports `supprimer_rapport_programme` ; annotations `ajouter_annotation`, `supprimer_annotation` ; rédaction `creer_document_redaction`, `supprimer_document_redaction` ; projets `supprimer_projet` ; visibilité IA `supprimer_invite_visibilite_ia` ; audit `lister_controles_audit_personnalises` (lecture), `supprimer_controle_audit_personnalise` ; désaveu `supprimer_entree_desaveu` ; sites `archiver_site`, `desarchiver_site`, `supprimer_site`, `supprimer_dossier_sites`, `deconnecter_wordpress`, `deconnecter_search_console`, `deconnecter_ga4`.

Les trois `lister_*` de lecture du dossier `taches/` servent à retrouver l'identifiant d'une liste ou d'un contrôle avant de le supprimer ; ils sont rangés avec les suppressions. Les `lister_*` qui doublonnaient un `lire_*` ont été retirés (voir `src/lib/seo/chat/README.md`).

#### Pages en ligne, instantanés et annotations de mise en ligne (lot A pages, décembre 2026)

Le superviseur lit le contenu EN LIGNE d'une page et date un changement, sans aucune écriture sur les sites suivis.

- **`lire_page_en_ligne(siteId, url, instantane_du)` et `comparer_pages(siteId, urlA, urlB)`** (groupe `trafic-audit`, LECTURE) : `outils/lecture/page-en-ligne.ts` ; service `src/lib/seo/page-live/lecture.ts`. Avec `lire_pull_request` (section suivante), ce sont les seuls outils de lecture qui atteignent le réseau. Ces deux-ci passent par `createGuardedFetcher` (`audit/fetch-guard.ts`, le garde SSRF existant : domaine du site seulement, `www.` équivalent, DNS résolu une fois et refusé s'il donne une adresse non publique, IPv4 et IPv6, redirections suivies à la main et revérifiées), 10 s et 2 Mo par page, sans identifiants. Sortie bornée à 12 000 caractères (adresses coupées à 500 caractères, directives robots à 300, derniers champs vidés si besoin), texte tiers dans `donnees` (cadre « DONNÉES NON FIABLES »). Extraction HTML : `page-live/extract.ts` (htmlparser2) ; similarité (Jaccard sur les mots et sur les suites de 3 mots, indication de cannibalisation FORT/POSSIBLE/FAIBLE, jamais un verdict) : `page-live/similarite.ts`.
- **Date du dernier changement** : lue dans la surveillance de contenu existante (`SeoPageWatch.lastChangedAt` : signal de mise en ligne ; `lastCheckedAt`) et dans les instantanés. Aucune copie de cette logique.
- **Instantanés (`PageSnapshot`)** : `page-live/snapshots.ts`. À chaque sonde réussie de `probeTrackedPages` (`operations/collectes-indexation.ts`, après `recordWatchedPage`, HTTP 2xx, meilleur effort), le texte visible est comparé à l'empreinte (SHA-256) du dernier instantané : première observation = `BASE`, texte différent = `CHANGEMENT`, identique = rien. Texte borné à 20 000 caractères, 30 instantanés au plus par page, **rétention 90 jours** (`purgerInstantanes`, appelée par `retentionTick` du worker, une fois par jour ; le dernier instantané de chaque page est TOUJOURS conservé, même plus vieux, pour qu'un BASE daté d'aujourd'hui ne soit pas recréé). Migration additive `20261214090000_page_snapshot` (table `PageSnapshot`, colonnes `ref` et `detail` de `SeoChartAnnotation`, index unique `(siteId, ref)`). `lire_page_en_ligne` avec `instantane_du` renvoie le texte de l'instantané à une date, sans requête réseau.
- **Annotation `deploy` à chaque PR fusionnée** : `annotations/deploiement-pr.ts` (`annoterPrFusionnee`, idempotente : clé `pr:<depot>#<numéro>` unique avec le site ; source `autopilot`, donc non modifiable depuis l'écran ; `detail` JSON : PR, date de fusion, commit, page de la recommandation, routes probables déduites des fichiers, fichiers). Branchée dans `finalizeMerge` (`autopilote/fusion.ts`), point commun de la fusion de l'autopilote, de la fusion du chat (`mergeRecommendationNow`) et de la réconciliation, et dans la branche « PR fusionnée à la main » de `processCandidate` (après `settleManualMerge`, date lue par `getMergeInfo`) ; meilleur effort, ne bloque jamais la fusion. Reconstitution des PR déjà fusionnées : `annotations/reconstitution-pr.ts` et `scripts/seo/reconstituer-annotations-deploy.ts` (simulation par défaut, `--execute` pour écrire ; jamais lancée automatiquement).
- **Lecture d'une PR GitHub (module partagé)** : `superviseur/pr-lecture.ts` (`lirePullRequest` : état, mergedAt, SHA, fichiers ; `listerPullRequestsFusionnees` ; port injectable `PortLecturePr`). Jeton de lecture : `GITHUB_TOKEN`. Consommateurs : `lire_pull_request` (chat) et `lireFusionPullRequest` (auteur de la fusion, `fusion-auteur.ts`).

#### Lecture d'une pull request (décembre 2026)

- **`lire_pull_request(siteId, numero, controlerPageEnLigne?)`** (groupe `recommandations`, LECTURE) : `outils/lecture/pull-request.ts`. Lit une PR du dépôt relié au site (`findSiteRepo`) ; l'outil n'a pas de paramètre de dépôt, un autre dépôt ne peut donc pas être demandé. Renvoie l'état, le titre, les branches, les fichiers (60 au plus, routes probables), le diff, qui a fusionné et quand (login GitHub et origine côté dashboard), le verdict du vérificateur et ses motifs, et `fusionMalgreVerdict` (booléen et phrase : PR fusionnée alors que le verdict était refusé, périmé ou absent ; `null` si aucune recommandation ne suit la PR).
- **Lecture seule** : `creerPortLecturePr` (`superviseur/pr-lecture.ts`) avec `GITHUB_TOKEN`, jamais le jeton de fusion ; une à quatre requêtes GitHub (la PR, puis ses fichiers par pages de 100). Le diff est tronqué à 20 000 caractères à la lecture, puis borné à 12 000 caractères dans la réponse (réduit davantage si la réponse dépasse son budget).
- **Texte de la PR = donnée** : titre, branches, fichiers, diff, motifs, login et adresse de page restent dans `donnees`, dans le cadre « DONNÉES NON FIABLES » ; le résumé ne porte que des phrases écrites par le serveur.
- **`controlerPageEnLigne: true`** : une seule lecture réseau gardée de la page de la recommandation liée (`page-live/controle-apres-fusion.ts`, `controlerPageApresFusion`, via `lirePageEnLigne`), et seulement si la PR est fusionnée et la page connue. Contrôles de base : code HTTP, noindex, title, H1, meta description, canonique, redirection hors domaine ; comparaison avec l'instantané d'avant fusion (`baselineSnapshot`) quand il existe. Les points reprochés par le vérificateur sont du texte libre : renvoyés tels quels, avec `pointsReprochesVerifies: false`, jamais vérifiés automatiquement.

#### Changements de page classée (lot B, décembre 2026)

Le superviseur sait quand la page du site classée par Google change pour une série, et date ce changement. Lecture seule côté chat : aucune dépense, aucun relevé lancé.

- **Table `RankedPageChange`** : voir le tableau des modèles de la section Positions, plus haut. Une ligne par changement détecté ; pas de purge.
- **Détection** : `src/lib/seo/ranked-page-change.ts`, appelé depuis l'ingestion de `rank-collect.ts` à chaque relevé de positions. Meilleur effort : une erreur ne fait jamais échouer un relevé. Comparaison normalisée : sans `www.`, http et https équivalents, slash final et fragment ignorés.
- **Règles** : seul le relevé immédiatement précédent est comparé. Passer de « non classé / sans URL » à une URL n'est pas un changement ; seul le passage d'une URL à une autre URL en est un. Donc A → non classé → B n'est pas détecté.
- **Datation** : à la semaine (`date` = lundi de la semaine du relevé où la nouvelle page apparaît). Le changement a eu lieu entre le relevé précédent et celui-ci, pas à un jour précis.
- **Reconstitution** : `reconstituerChangementsPage` et `scripts/seo/reconstituer-changements-page.ts` (simulation par défaut, `--execute` pour écrire, `--site=<id>` pour un seul site). Jamais lancée automatiquement.
- **Lecture** : le modèle `RankedPageChange` est classé `LISIBLE` (`lecture/classement.ts`), donc lisible par `interroger_donnees`. `lire_historique_mot_cle` renvoie maintenant la page classée à chaque point (`points` = [semaine, position, indice dans `pagesClassees`]) et un bloc `changementsPage` (date, pages avant et après, positions avant et après, `annotationsProches`). Nouvel outil `lire_changements_page_classee(siteId, motCle?, depuis?, limite ≤ 25)` (groupe `positions-mots-cles`) pour « quels mots-clés ont changé de page classée récemment ? », que l'historique d'un seul mot-clé ne permet pas de balayer.
- **`annotationsProches`** : annotations « Mise en ligne » (PR fusionnées, lot A) dans la fenêtre de 7 jours avant à 6 jours après la date du changement, dont les pages touchées correspondent à la page avant ou après. C'est une **indication de proximité dans le temps, jamais une preuve de cause**.

#### Outils chargés par groupes (lot 7)

Le modèle ne reçoit plus les 92 définitions à chaque appel : il reçoit le **noyau** (toujours chargé) et les **groupes** qu'il a demandés. Liste fermée : `src/lib/seo/chat/outils/groupes.ts` (`GROUPES_OUTILS`) ; méta-outil : `outils/charger-outils.ts` ; état des groupes : `outils/groupes-etat.ts` ; registre : `outils/registre.ts`. Chaque outil porte un champ `groupe` obligatoire.

| Groupe | Libellé | Outils |
|---|---|---|
| `noyau` (toujours chargé) | Noyau toujours chargé : sites, vue d'ensemble, recommandations, centre de pilotage, lecture générique des données, devis. | 8 (dont `charger_outils`) |
| `positions-mots-cles` | Positions Google, historique d'un mot-clé, relevés à confirmer ; ajout, retrait et remise en suivi des mots-clés. | 8 |
| `trafic-audit` | Trafic, Search Console, visites, audit technique, vitesse, données structurées, indexation, lecture en direct d'une page et comparaison de deux pages, YouTube ; annotations des courbes. | 11 |
| `concurrence-visibilite` | Concurrents, backlinks, visibilité dans les IA, robots et référents IA ; ajout et retrait de concurrents. | 6 |
| `recommandations` | Une recommandation en détail (qui a fusionné sa PR et quand) ; lecture d'une pull request (`lire_pull_request`) ; création, application, rejet, réouverture, marquage « faite ». | 7 |
| `centre-autopilote` | Exécutions du centre, passages du superviseur, autopilote ; lancement d'actions, automatisation, fusion de pull requests. | 7 |
| `taches-plan` | Tâches et idées SEO du plan d'actions : lecture, création, modification, idée transformée en tâche, idée écartée. | 6 |
| `kanban-claude` | Projets, cartes kanban, runs et sessions Claude : lecture, création de cartes et de demandes à Claude, arrêt d'un run. | 8 |
| `alertes-rapports` | Alertes SEO et système, rapports programmés ; règles et réglages d'alertes, alerte traitée. | 7 |
| `redaction-contenu` | Rédaction : documents, score d'originalité, publications (WordPress) ; création d'un document. | 4 |
| `reglages-depenses` | Dépenses IA et API, plafonds mensuels ; réglage d'un plafond. | 3 |
| `suppressions` | Suppressions, archivage et déconnexions (irréversibles pour la plupart), avec les listes qui donnent les identifiants. | 22 |

Total : 97 outils (`charger_outils` compris) : 44 de lecture, 10 d'actions, 42 de tâches et réglages, 1 méta-outil.

- **Noyau** : `decrire_donnees`, `interroger_donnees`, `lister_sites`, `lire_vue_ensemble_site`, `lire_recommandations`, `lire_centre_pilotage`, `devis_action`, `charger_outils`. Aucune écriture (contrôlé par `verifierIntegrite`).
- **`charger_outils`** : LECTURE, sans confirmation, coût 0. Sans argument (ou `groupes` à `null` ou `[]`), il liste les groupes avec leur libellé, leur état (chargé ou non) et leurs outils. Avec `groupes`, il active ces groupes pour la suite de la conversation. Atomique : un nom inconnu, ou `noyau`, refuse toute la demande (`ENTREES_INVALIDES`) et n'active rien (20 noms au plus). Il n'exécute aucun outil et ne renvoie aucun résultat d'outil.
- **État des groupes** (`groupesChargesDeConversation`) : fonction déterministe de la base, sans colonne dédiée. Un groupe est chargé si (a) un appel `charger_outils` de la conversation est `REUSSI` et le nomme (entrées stockées relues), ou (b) un outil de ce groupe a déjà été appelé dans la conversation, hors lignes `OUTIL_NON_CHARGE` et `OUTIL_INCONNU`. Le noyau est toujours inclus. Recalculé avant chaque requête au modèle (premier tour, après chaque tour d'outils, reprise).
- **Liste envoyée** : `outilsPourApi(outils, groupes)` ne renvoie que le noyau et les groupes chargés, triés par nom. Charger un groupe change la liste envoyée.
- **Appel d'un outil non chargé** : refusé par le moteur avant toute analyse, politique ou exécution, par une ligne créée directement `ECHOUE` (code `OUTIL_NON_CHARGE`, message « Outil non chargé : appelle charger_outils pour activer son groupe, puis réessaie. »). Aucune ligne `A_CONFIRMER` ni `EN_COURS` n'est créée, et le groupe n'est pas chargé pour autant.
- **Dans un même tour** : l'ensemble est calculé une fois par requête. Un groupe chargé pendant un tour ne sert qu'au tour suivant.

**Invariants de sécurité (ne jamais les affaiblir).**

- Charger un groupe n'accorde **aucun droit** : validation des entrées, politique de confirmation, isolation par site, masquage et plafonds restent ceux de l'outil, quel que soit son groupe. L'exécution et la validation passent par le registre **complet** (`trouverOutil`).
- La confirmation et l'exécution d'un appel déjà enregistré (`A_CONFIRMER`, puis `CONFIRME`) ne dépendent **pas** des groupes chargés : une carte reste confirmable même si son groupe n'est plus proposé.
- Un refus `OUTIL_NON_CHARGE` ne crée ni carte, ni exécution, ni entrées conservées, et ne charge jamais le groupe.
- Un texte lu dans un résultat d'outil, un message ou une ligne écrite hors d'un appel réel ne charge aucun groupe : l'état ne dérive que des appels réels du modèle.
- Le noyau ne contient aucune écriture.
- `verifierIntegrite()` (`registre.test.ts`) contrôle : un groupe valide pour chaque outil (champ `groupe` obligatoire, union fermée vérifiée à la compilation), noms de groupes uniques, chaque groupe chargeable non vide (registre complet), `charger_outils` dans le noyau, noyau sans écriture.

**Ajouter un outil** : renseigner `groupe` (un nom de `GROUPES_OUTILS`). Une description qui cite un outil d'un autre groupe non noyau indique son groupe, sous la forme « (groupe Y, via charger_outils) ». **Ajouter un groupe** : une ligne dans `GROUPES_OUTILS` (`nom`, `libelle` d'une ligne, `toujoursCharge: false`), puis affecter ses outils. Le libellé entre dans le bloc système stable (texte fixe) : son ajout invalide le cache une fois.

**Cache du préfixe.** Pour les modèles `anthropic/` (via OpenRouter), `cache_control` est posé sur les blocs stables du système et au niveau supérieur de la requête (`src/lib/seo/ai/outils-client.ts`, `CACHE_AUTOMATIQUE_ANTHROPIC`). Le préfixe Anthropic suit l'ordre outils, puis système, puis messages : la liste d'outils et les blocs stables doivent donc rester identiques octet pour octet d'un appel à l'autre. C'est le cas pour une même liste de groupes (couvert par les tests). Le bloc stable ne contient aucune date (la date du jour est dans le bloc dynamique). Le gain réel dépend du fournisseur que OpenRouter route : il n'est pas vérifiable sans vraie clé. Les jetons lus dans le cache sont rapportés (`usage.cachedTokens`) et tarifés au prix de lecture de cache. Charger un groupe change la liste envoyée et invalide donc une fois le cache.

**Mesure** (`outils/mesure-definitions.test.ts`, qui affiche le tableau ; jetons estimés à 2,5 caractères par jeton). Colonne « Groupe seul » : outils du groupe, en plus du noyau.

| Ensemble envoyé | Outils | Caractères | Jetons estimés |
|---|---|---|---|
| Noyau seul | 8 | 19 317 | 7 727 |
| Groupe seul `positions-mots-cles` | 8 | 11 301 (mesure antérieure au lot B, à remesurer) | 4 521 |
| Groupe seul `trafic-audit` | 11 | 18 859 (avant `lire_page_en_ligne` et `comparer_pages`, à remesurer) | 7 544 |
| Groupe seul `concurrence-visibilite` | 6 | 10 755 | 4 302 |
| Groupe seul `recommandations` | 7 | 6 044 (mesure antérieure à `lire_pull_request`, à remesurer) | 2 418 |
| Groupe seul `centre-autopilote` | 7 | 19 660 | 7 864 |
| Groupe seul `taches-plan` | 6 | 12 508 | 5 004 |
| Groupe seul `kanban-claude` | 8 | 15 964 | 6 386 |
| Groupe seul `alertes-rapports` | 7 | 13 903 | 5 562 |
| Groupe seul `redaction-contenu` | 4 | 8 572 | 3 429 |
| Groupe seul `reglages-depenses` | 3 | 4 114 | 1 646 |
| Groupe seul `suppressions` | 22 | 21 104 | 8 442 |
| Avant le lot 7 : tout le registre, à chaque appel | 92 | 162 090 | 64 836 |
| Invite système stable | — | 4 609 | 1 844 |
| Après le lot 7 : noyau + invite stable | 8 | 23 926 | 9 571 |

Coût d'entrée d'un appel simple (noyau + invite stable) à 2 $ par million de jetons : **0,0191 $**, contre **0,1334 $** avant le lot 7 (÷ 7), avant effet du cache. Objectif (au plus 0,03 $ par appel simple) atteint. Plafond du chat de 10 $ : environ 500 appels simples par mois, contre 75 avant.

#### Fournisseur d'IA du chat : Anthropic direct ou OpenRouter

Le moteur du chat ne parle qu'au port `PortIa` (`src/lib/seo/chat/moteur-types.ts`). Deux implémentations, choisies **à chaque appel** par `fournisseurChat()` (`src/lib/seo/ai/fournisseur-chat.ts`) :

- `CHAT_FOURNISSEUR=anthropic|openrouter` force le choix ; sinon `ANTHROPIC_API_KEY` non vide -> **Anthropic direct** (`creerPortIaAnthropic`, `anthropic-client.ts`), sinon **OpenRouter** (`creerPortIaOpenRouter`, `outils-client.ts`, comportement d'avant). Le fournisseur forcé sans sa clé donne « IA non configurée » (503), jamais un repli silencieux sur l'autre fournisseur.
- Le moteur, les outils, le budget et l'écran sont inchangés : le moteur garde le format OpenAI en interne et le port Anthropic le convertit (`anthropic-requete.ts` : `tool_calls` -> `tool_use`, messages `tool` -> un message `user` de `tool_result`, outils `function` -> `input_schema`).
- **Modèle** : `SEO_CHAT_MODEL` (défaut `anthropic/claude-sonnet-5.5`) est converti par la table explicite `MODELES_ANTHROPIC` (`anthropic-modeles.ts`) : `anthropic/claude-sonnet-5.5` -> `claude-sonnet-5-5`, `anthropic/claude-haiku-5.5` -> `claude-haiku-5-5`, `anthropic/claude-opus-5.5` -> `claude-opus-5-5`, `anthropic/claude-sonnet-5` -> `claude-sonnet-5` ; les identifiants natifs sont acceptés tels quels. Un autre modèle est refusé avec une erreur qui cite `SEO_CHAT_MODEL` (aucun identifiant n'est deviné, aucun appel n'a lieu). Pour ajouter un modèle : une ligne dans cette table, avec ses tarifs.
- **Protocole** : `POST {https://api.anthropic.com}/v1/messages`, en-têtes `x-api-key`, `anthropic-version` (`2026-10-21`), flux SSE (`message_start`, `content_block_*`, `message_delta`, `error`). Le champ `thinking` est omis (adaptatif sur les modèles Claude 5.x) et `output_config.effort` vaut `low` par défaut (`CHAT_EFFORT`). Les blocs de pensée (avec signature) d'un tour avec outils sont conservés dans `raisonnementDetails` et renvoyés tels quels au tour suivant, **seulement si la liste d'outils (noms, descriptions, schémas ; empreinte SHA-256) est identique à celle de la requête qui les a produits** : une signature est liée à la conversation, et `charger_outils` modifie la liste en cours de réponse ; sinon ils sont omis. Filet : un 400 qui refuse une signature (« bound to a different conversation ») déclenche UN SEUL nouvel essai sans aucun bloc de pensée (rien n'est facturé avant le flux, une seule dépense est enregistrée). Le `fetch` utilise `redirect: "error"` : la clé ne suit jamais une redirection. `strict` n'est pas envoyé sur les outils (zod revalide de toute façon).
- **Cache** : points d'arrêt `cache_control` sur le dernier outil, le dernier bloc système `stable`, plus le `cache_control` de niveau supérieur (3 sur 4 permis). Il n'a d'effet que si outils et blocs stables sont identiques d'un appel à l'autre ; le gain réel n'est pas vérifié sans vraie clé (lire `cachedTokens` dans le journal des dépenses).
- **Coût** : calculé d'après les jetons de l'API (`usage` de `message_start` et `message_delta`) et les tarifs Anthropic : entrée, sortie, lecture de cache, écriture de cache (1,25 x l'entrée), palier long de Haiku 5.5 au-delà de 100 000 jetons. Enregistré une seule fois par appel dans `SeoAiSpend` sous l'usage `chat` (donc compté dans `chatMonthlyCapUsd` et dans le plafond IA global), **y compris pour un appel coupé, refusé ou arrêté** (jetons d'entrée rapportés au début du flux ; sortie estimée par excès quand le flux est coupé avant `message_delta` : caractères reçus / 3, plus 1 000 jetons si un bloc de pensée invisible a été reçu, le tout borné par `max_tokens`). Tarifs vérifiés le 2026-12-14 : Sonnet 5.5 2 $ / 10 $ par million (cache lu 0,10 $, écrit 2,50 $).
- **Erreurs** (`anthropic-erreurs.ts`) : 401 et 403 -> clé refusée (message citant `ANTHROPIC_API_KEY`) ; 402, `billing_error` ou « credit balance is too low » -> crédit épuisé (message renvoyant vers console.anthropic.com, code `IA_CREDIT_EPUISE`) ; 429 -> limite de requêtes, réessayée 2 fois en respectant `retry-after` ; 529 `overloaded_error` et 5xx -> réessayés 2 fois puis erreur serveur ; `refusal` -> refus du modèle. Aucun message ne contient la clé (nettoyage `sk-ant-…` compris).
- **Sécurité de la clé** : lue dans l'environnement à l'appel ; envoyée seulement à `api.anthropic.com`. `ANTHROPIC_BASE_URL` (essais) est ignorée en production sauf hôte local, comme `OPENROUTER_BASE_URL`.
- **Hors périmètre** : les autres fonctions IA (analyses SEO, rédaction, visibilité IA, réécriture, rapports, agent SEO) restent sur OpenRouter (`src/lib/seo/ai/client.ts`).

#### Jobs du worker et configuration

- `chatTick` : voir « Jobs du worker ».
- Variables d'environnement : voir le tableau de « Variables d'environnement » du module SEO (`SEO_CHAT_MODEL`, `OPENROUTER_BASE_URL`, `ANTHROPIC_API_KEY`, `CHAT_FOURNISSEUR`).

#### Organisation du code

`src/lib/seo/chat/` : `types.ts` (statuts, limites, codes d'erreur, modèle par défaut), `store.ts` (conversations, messages, appels, transitions gardées, réglage du plafond), `moteur.ts` et `moteur-logique.ts` (boucle modèle → outils → modèle, flux d'événements), `budget.ts` (plafonds), `contexte.ts` (invite système en deux blocs), `masquage.ts` (masquage et bornage), `evenements.ts` (flux serveur → navigateur), `http.ts` (routes), `entretien.ts` et `reprise.ts` (entretien périodique), `outils/` (`contrat.ts`, `registre.ts`, `groupes.ts`, `charger-outils.ts`, `groupes-etat.ts`, `lecture/`, `actions/`, `taches/`). Routes : `src/app/api/seo/superviseur/chat/` (`conversations`, `conversations/[id]`, `conversations/[id]/messages`, `conversations/[id]/appels/[appelId]/confirmer` et `…/refuser`, `etat`). Écran : `src/components/seo/superviseur/chat/`. Recette locale avec faux modèle : `scripts/chat-recette/`. Tests : `*.test.ts` purs, `*.integration.test.ts` sur base SQLite temporaire.

### Bon à savoir

- **GA4 = sessions organiques de tous les moteurs** (Google, Bing, DuckDuckGo, etc.), pas seulement Google ; Search Console ne couvre que Google. Les deux sources ne se comparent donc pas terme à terme.
- **Copie de travail neuve** : lancer `npx next typegen` avant `npm run typecheck` (les types des routes sont générés dans `.next/`).

### Jobs du worker

`seoTick` (`src/worker/index.ts`) tourne **au démarrage puis toutes les heures** : il appelle `runGscImports()` (`src/lib/seo/gsc-import.ts`) puis `runGa4Imports()` (`src/lib/seo/ga4-import.ts`), chacun renvoyant un `ImportSummary { sites, rows, failures }`. Les deux sont indépendants (l'échec de l'un n'arrête pas l'autre), ne traitent que les sites non archivés qui ont la propriété voulue, doivent être idempotents et quasi instantanés quand il n'y a rien à faire, et consignent leurs collectes dans `SeoSyncRun`. Search Console et GA4 font une reprise de 16 mois puis un import incrémental réimportant les 4 derniers jours ; leurs règles sont comparées dans « Battement de vie des collectes ». Un second minuteur, `purgeTick` (toutes les 60 s, et au début de `seoTick` avant les imports), reprend les purges de données restées sans signe de vie (voir « Changement de propriété : purge des données »).

Audit technique (voir « Cycle de vie d'un audit ») : `auditScheduleTick` (toutes les 5 minutes) clôt les audits abandonnés et met en file les audits programmés dus ; `auditRunTick` (au démarrage puis toutes les 30 secondes) exécute la file, un audit à la fois (exploration, contrôles, rétention ; la série PageSpeed part ensuite dans sa propre file) ; `auditReevaluateTick` (au démarrage puis toutes les 15 secondes) recalcule les audits dont un réglage de contrôle a changé (`checks-logic-recalc-tick.ts`). Chacun a un verrou local qui évite de se chevaucher ; `src/lib/seo/audit/job-tick.ts` porte la logique de la file (`scheduleAudits`, `runAuditQueue`, `interruptRunningAudit` à l'arrêt du worker).

Alertes, plan d'actions et rapports (voir « Ticks du worker et branchement dans le moteur d'alertes ») : `seoAlertsTick` (toutes les 5 minutes, `src/lib/seo/alerts/tick.ts`), `seoPageProbeTick` (toutes les 30 minutes, `src/lib/seo/alerts/probe-tick.ts`) et `seoReportsTick` (toutes les 5 minutes, `src/lib/seo/reports/tick.ts`). Chacun a un premier passage au démarrage et un drapeau local anti-chevauchement, et renvoie le nombre d'éléments traités ; le worker ne journalise que si ce nombre est supérieur à 0.

Superviseur SEO (voir « Superviseur SEO (boîte de réception unique) ») : `supervisorTick` (au démarrage puis toutes les heures, piloté par `MC_SEO_SUPERVISOR_ENABLED` (toute valeur autre que vide ou vraie le désactive), appelle `runSupervisorPass`) et `prFollowTick` (au démarrage puis toutes les 10 minutes, appelle `followPullRequests`). Chacun a un verrou local anti-chevauchement et ne journalise que s'il a quelque chose à dire.

Autopilote SEO (voir « Autopilote SEO (autonomie complète) ») : `autopilotCycleTick` (au démarrage puis toutes les 2 minutes, `AUTOPILOT_CYCLE_INTERVAL_MS`, derrière `isSupervisorEnabled() && isAutopilotCycleEnabled()`) appelle `runAutopilotCycle`, qui enchaîne neuf étapes sans jamais lever (événements, approbation, vérification, fusion, déploiement, contrôle en ligne, retour arrière, états des lieux). Verrou local anti-chevauchement comme les autres ticks.

Centre de pilotage (voir « Centre de pilotage du superviseur ») : `centreAutoTick` (au démarrage puis toutes les 5 minutes, `CENTRE_AUTO_INTERVAL_MS`, derrière `isCentreAutoActive()` : `MC_SEO_CENTRE_AUTO_ENABLED` et superviseur actifs) appelle `runCentreAutoTick` : lancements automatiques des actions dues et relances des échecs, 20 au plus par passage et 10 exécutions en vol au plus. Verrou local `centreAutoBusy`, ne lève jamais.

Discussion avec le superviseur (voir « Discussion avec le superviseur SEO (chat) ») : `chatTick` (`src/worker/index.ts`, fabriqué par `creerEntretienChat` dans `src/lib/seo/chat/entretien.ts`) tourne au démarrage puis **toutes les 5 minutes**. Il appelle deux fonctions, dans cet ordre : `expirerConfirmations` passe `EXPIRE` les demandes de confirmation `A_CONFIRMER` créées depuis plus de 24 h ; `reprendreApresCoupure` referme ce qu'un arrêt du serveur a laissé en cours, à savoir les messages de l'assistant `EN_COURS` sans signe de vie depuis plus de 10 minutes (passent `INTERROMPU`, le texte déjà reçu est conservé), et les appels `EN_COURS` sans confirmation créés depuis plus de 10 minutes ou confirmés depuis plus de 10 minutes, ainsi que les appels `CONFIRME` confirmés depuis plus de 10 minutes (passent `ECHOUE`, code `ERREUR`, message « L'exécution a été interrompue… »). Les demandes `A_CONFIRMER` récentes ne sont pas touchées, et un appel récemment confirmé n'est pas refermé : le serveur web peut être en train de l'exécuter. Un drapeau local empêche le chevauchement, la fonction ne lève jamais, et ne journalise que si un état a changé.

### Routes et pages

| Route | Contenu final |
|---|---|
| `/seo` | Projets : une carte par site, rangée par dossier (santé, trafic organique, visibilité, vitesse) ; résumé de la dépense DataForSEO du mois |
| `/seo/nouveau` | Création d'un site, import depuis Umami |
| `/seo/[siteId]` | Vue d'ensemble : clics, impressions, CTR, position, meilleures pages et requêtes, hausses et baisses |
| `/seo/[siteId]/search-console` | Requêtes, pages, pays, appareils, courbe du CTR par position, journal des collectes |
| `/seo/[siteId]/trafic` | Trafic organique : Umami, GA4, tableau croisé Search Console + GA4 par page d'arrivée |
| `/seo/[siteId]/positions` | Positions, sous-onglet **Paysage** : visibilité, répartition, part de voix (masquée sans concurrent suivi) |
| `/seo/[siteId]/positions/vue-ensemble` | **Vue d'ensemble** : mots-clés suivis, filtres, ajout, import CSV/TXT et Search Console, retrait et « Suivre à nouveau », propositions de l'Agent, orphelins ; ne dépend plus d'Umami |
| `/seo/[siteId]/positions/{pages,cannibalisation,elements-serp}` | Sous-onglets **Pages**, **Cannibalisation**, **Éléments SERP** (éléments présents et occupants) |
| `/seo/[siteId]/concurrents` | Concurrents : comparaison, découverte, vue d'un domaine, variations, écart de mots-clés (site + 5 concurrents) |
| `/seo/[siteId]/agent` | Agent SEO (reprise de l'existant) ; exige encore un site Umami lié (analyses indexées par l'UUID Umami) |
| `/seo/[siteId]/backlinks` | **Backlinks** : liens entrants, domaines référents et autorité du domaine, relevé à la demande (voir « Backlinks et autorité de domaine ») |
| `/seo/[siteId]/visibilite-ia` | **Visibilité IA** : citations du site dans les réponses des IA à recherche web, invites suivies : liste des invites (ajout, modification, activation, suppression, import, 20 au plus), relevé lancé après affichage du devis et confirmation du plafond, suivi de la progression, reprise ou annulation d'un relevé interrompu, matrice invite × modèle avec détail de chaque réponse, part de voix face aux concurrents, export CSV (voir « Visibilité dans les IA ») |
| `/seo/[siteId]/originalite` | **Originalité** des pages publiées du site : note par page, doublons internes avec les autres pages et les textes de rédaction, scan à la demande (phase 3) |
| `/seo/[siteId]/alertes` | **Alertes** : liste filtrable (statut, type, gravité, période), réglages du site et règles personnalisées (onglets via `?onglet=alertes`, `reglages` ou `regles`) |
| `/seo/[siteId]/actions` | **Plan d'actions** : idées et tâches (onglets via `?onglet=idees` ou `taches`), repères des tâches « Fait » sur les courbes |
| `/seo/[siteId]/rapports` | **Rapports** : liste des rapports du site et création à partir d'un modèle |
| `/seo/[siteId]/rapports/[reportId]` | Un rapport : contenu (éditeur par blocs), aperçu, envoi, historique des rapports produits |
| `/seo/[siteId]/parametres` | Portée, pays, langue, propriétés, concurrents, dépôt lié, archivage ; section « Relevés de positions (DataForSEO) » (`#releves`) avec le compteur de dépense ; section « IA » (`#ia`) : état de la clé, modèle, dépense du mois et plafond modifiable (0 exclu, 1 000 $ au plus), avec l'encart « Visibilité IA » (modèles interrogés, état de la clé, coût d'un relevé complet) ; section « WordPress » (`#wordpress`) : adresse, utilisateur et mot de passe d'application (chiffrés, jamais renvoyés), catégorie par défaut, test de la connexion ; section « Audit » (`#audit`) : fréquence, robot, vitesse d'exploration, pages au maximum, rendu JavaScript, sources de l'exploration, règles d'inclusion et d'exclusion, identifiants HTTP chiffrés, pages de vitesse |
| `/seo/[siteId]/audit` | **Vue d'ensemble** de l'audit : jauge du score de santé (« — » et la raison quand il est nul), compteurs d'erreurs, d'avertissements et de remarques, dix principaux problèmes, courbe du score d'un audit à l'autre, panneau de lancement (audit manuel, progression, annulation, dernier échec, prochaine échéance) |
| `/seo/[siteId]/audit/problemes` | **Problèmes** : tous les contrôles en échec par niveau et par rapport, pages concernées par un contrôle (paginées), activation et niveau de chaque contrôle, contrôles personnalisés, export CSV |
| `/seo/[siteId]/audit/pages` | **Explorateur de pages** : constructeur de filtres ET/OU (« contient », « commence par » et « finit par » refusent `%` et `_`), colonnes au choix, tri, pagination, « Enregistrer comme contrôle », export CSV |
| `/seo/[siteId]/audit/rapports` | **Rapports thématiques** : les huit rapports avec leurs compteurs par niveau et les répartitions (temps de réponse, types de données structurées) |
| `/seo/[siteId]/audit/comparaison` | **Comparaison** de deux audits : évolution du score, problèmes nouveaux et corrigés par contrôle, pages ajoutées et disparues |
| `/seo/[siteId]/audit/vitesse` | **Vitesse** : Core Web Vitals de l'accueil et des pages suivies, mobile ou ordinateur, répartition, détail d'une page avec courbe et recommandations, mesure à la demande, avertissement quand la clé PageSpeed manque |
| `/seo/[siteId]/audit/donnees-structurees` | **Données structurées** : contrôle des blocs JSON-LD, microdata et RDFa des pages explorées : synthèse (cartes et tableau par type), problèmes filtrables par type, gravité, syntaxe et adresse, détail d'une page, export CSV ; message « relancez l'audit » pour un audit antérieur à la phase 2 |
| `/seo/[siteId]/audit/synthese` | **Synthèse imprimable** de l'audit (`?audit=`) : page sans navigation, destinée à l'impression du navigateur (PDF) |
| `/seo/[siteId]/mots-cles` | **Recherche de mots-clés**, sous-onglets Explorer (`/mots-cles`), Idées (`/idees`), Stratégie (`/strategie`), Listes (`/listes`) : fiche d'un mot-clé, idées et groupes, stratégie de contenu, listes |
| `/seo/[siteId]/redaction` | **Rédaction**, sous-onglets Documents (`/redaction`), Fiche du site (`/fiche-site`), Optimiser une page (`/optimiser`) ; page d'un document `/redaction/[docId]` (404 hors du site) : documents, fiche du site, optimisation, éditeur à notes en direct |

#### Routes d'API de l'audit (`/api/seo/[siteId]/audit/`)

Toutes répondent en `Cache-Control: no-store` ; erreurs au format `{ error: "message français" }` (400 paramètre ou corps invalide, 404 site ou audit inconnu, 409 audit non terminé ou purgé). `audit` vaut par défaut le dernier audit réussi non purgé ; sans audit, les lectures renvoient une réponse vide cohérente. Les routes qui modifient un contrôle répondent 202 avec `recalculating: true` quand un recalcul de l'audit lu est demandé (voir `src/lib/seo/audit/checks-logic-recalc.ts`).

| Méthode et route | Paramètres principaux | Rôle | Erreurs notables |
|---|---|---|---|
| `GET settings` | | Réglages d'audit du site (`hasCredentials` seulement) | 404 |
| `PATCH settings` | corps partiel ; `credentials` objet / `null` / absent | Met à jour les réglages, chiffre les identifiants | 400 (premier message de validation), 404 |
| `GET runs` | `limite` (1-200, 50) | Audits du site, du plus récent au plus ancien, avec progression | 400 |
| `POST runs` | aucun (corps ignoré) | Lance un audit manuel ; 201 `{ run }` | 404, 409 `AUDIT_ALREADY_RUNNING` ou `SITE_ARCHIVED` (champ `code`), 400 Chromium absent |
| `GET runs/[runId]` | | Détail d'un audit : faits du site, réglages utilisés sans identifiants | 404 |
| `POST runs/[runId]/cancel` | | Annule un audit en file ou en cours | 404, 409 déjà terminé |
| `GET issues` | `audit`, `rapport`, `niveau` (ERROR, WARNING, NOTICE) | Problèmes classés par niveau puis nombre, totaux, `recalculating`, `linksTruncated` | 404, 409 |
| `GET issues/top` | `audit`, `limite` (1-50, 10) | Principaux problèmes | 404, 409 |
| `GET recalcul` | `audit` (facultatif ; par défaut le dernier audit lisible) | `{ recalculating }` : une seule lecture (`reevaluateRequestedAt`) sur l'audit demandé ou le dernier audit lisible ; interrogée toutes les 5 s par le bandeau « Recalcul en cours » à la place de `issues/top` | 404, 409 |
| `GET issues/pages` | `audit`, `controle` (obligatoire), `page`, `taille` (200 au plus) | Pages concernées par un contrôle | 400, 404, 409 |
| `GET issues/rapports` | `audit` | Compteurs par rapport et par niveau | 404, 409 |
| `GET issues/repartitions` | `audit` | Répartitions : temps de réponse, types de données structurées | 404, 409 |
| `GET checks` | | Contrôles du catalogue tels qu'ils s'appliquent au site (état, niveau, seuils) | 404 |
| `PATCH checks/[checkId]` | `{ enabled?, severity? }` | Active, désactive ou change le niveau d'un contrôle ; 202 `recalculating` | 400, 404 |
| `GET custom-checks` | | Contrôles personnalisés (`filterError` si le filtre est illisible) | 404 |
| `POST custom-checks` | `{ name, severity, report?, filter, enabled? }` | Crée un contrôle personnalisé ; 201, ou 202 `recalculating` | 400 (filtre invalide, 50 contrôles au plus par site) |
| `GET`, `PATCH`, `DELETE custom-checks/[checkId]` | corps partiel pour `PATCH` | Lit, modifie ou supprime un contrôle personnalisé ; 202 `recalculating` pour `PATCH` et `DELETE` | 400, 404 |
| `POST custom-checks/apercu` | `{ filter }`, `audit` | Nombre de pages de l'audit qui correspondent au filtre, sans rien enregistrer | 400 (filtre invalide ou `%`, `_` refusés), 404, 409 |
| `GET pages` | `audit`, `filtre` (JSON encodé), `colonnes` (a,b), `tri` (champ:asc ou desc), `page`, `taille` (200 au plus) | Explorateur : `{ audit, total, page, pageSize, columns, rows }` | 400 (filtre trop gros ou invalide), 404, 409 |
| `POST pages` | même requête en corps JSON `{ audit?, filter?, columns?, sort?, page?, pageSize? }` | Idem, pour un gros filtre | 400, 404, 409 |
| `GET pages/colonnes` | | Colonnes de l'explorateur : libellés français, type, opérateurs permis (route statique) | |
| `GET compare` | `vers`, `depuis` | Comparaison de deux audits (par défaut le dernier et le précédent) | 404, 409 |
| `GET compare/historique` | `limite` (1-200) | Historique des audits (score, compteurs, déclencheur) | 400 |
| `GET compare/evolution` | `jours` (1-730) | Évolution du score, du plus ancien au plus récent | 400 |
| `GET compare/pages` | `type` (`ajoutees` ou `disparues`), `vers`, `depuis`, `page`, `taille` | Adresses ajoutées ou disparues | 400, 404, 409 |
| `GET compare/problemes` | `controle`, `type` (`nouveaux` ou `corriges`), `vers`, `depuis`, `page`, `taille` | Pages d'un contrôle nouvelles ou corrigées | 400, 404 (contrôle inconnu), 409 |
| `GET speed` | | Synthèse de vitesse : dernières mesures, répartition, état de la clé (jamais la clé) | 404 |
| `POST speed/mesure` | corps facultatif `{ url?, force? }` | Lance les mesures PageSpeed maintenant ; 202 `{ started, planned, alreadyMeasured, forceLimit }`, ou 200 `started: false` quand tout est déjà mesuré | 400, 404, 409 ou 429 (refus) |
| `GET speed/page` | `url` (obligatoire), `device` (MOBILE, DESKTOP), `date`, `days` | Historique et détail d'une page | 400, 404 |
| `GET export/problemes` | `audit` | CSV de tous les problèmes de l'audit | 404, 409 |
| `GET export/pages-controle` | `controle` (obligatoire), `audit` | CSV des pages d'un contrôle (50 000 lignes au plus) | 400, 404, 409 |
| `GET export/pages` | `audit`, `filtre`, `colonnes`, `tri` | CSV des pages filtrées de l'explorateur (50 000 lignes au plus) | 400, 404, 409 |
| `POST export/pages` | corps JSON `{ audit, filter, columns, sort }` | Même export que `GET export/pages`, pour un filtre trop long pour une adresse | 400, 404, 409 |

Les exports CSV sont en UTF-8 avec BOM, séparateur `;`, protégés contre l'injection de formule ; au-delà de 50 000 lignes, une dernière ligne l'indique et l'en-tête `X-Export-Truncated: 1` est posé.

`/sites` et `/sites/[id]` ne sont plus que des redirections (307) vers `/seo` et `/seo/<site lié à cet UUID Umami>` ; sans site correspondant, vers `/seo`. L'ancienne page Sites et ses composants (`src/components/sites/`) ont été retirés : tout vit dans `src/components/seo/`.

**Coquille** (`src/components/seo/shell/`) : `src/app/seo/layout.tsx` pose la navigation secondaire (colonne à gauche ≥ md, onglets défilants sur téléphone) ; ses entrées et la logique « entrée active » / « changer de site sans perdre la sous-page » sont dans `nav-items.ts` (pur, testé). Pour un site : Vue d'ensemble, Search Console, Trafic organique, Positions, Concurrents, Agent SEO, Paramètres ; Audit (voir « Audit technique et vitesse ») est actif ; Mots-clés et Rédaction (voir « Recherche de mots-clés et rédaction ») sont actifs, avant Paramètres ; Alertes, Actions et Rapports (voir « Alertes, plan d'actions et rapports ») sont actifs, entre Rédaction et Paramètres. Les sous-onglets de Positions (Paysage, Vue d'ensemble, Pages, Cannibalisation, Éléments SERP) sont des **routes séparées**, une `page.tsx` chacune, sous un `positions/layout.tsx` qui pose l'en-tête et la barre `positions-tabs.tsx` (logique pure et testée dans `positions-tabs-logic.ts`) : chaque page a son dossier d'interface sous `src/components/seo/positions/`. `src/app/seo/[siteId]/layout.tsx` charge le site (404 s'il n'existe pas) et affiche l'en-tête avec le sélecteur de site.

### Kit d'interface (`src/components/seo/ui/`)

Dense, sobre, sombre (l'application est affichée en sombre : `src/app/layout.tsx` force la classe `dark`, les jetons clairs de `globals.css` ne sont pas utilisés ; jetons du thème uniquement), lisible sur téléphone, sans bibliothèque de graphiques (SVG maison, comme le reste de l'app) : `KpiCard` (valeur, variation colorée vs période précédente, mini-courbe), `DeltaBadge`, `Sparkline`, `TrendChart` (multi-séries, comparaison pointillée, infobulle, clavier, repères datés via la prop facultative `markers`, voir « Alertes, plan d'actions et rapports »), `DataTable` (tri, filtre texte, pagination, export CSV `;` + BOM + virgule décimale, protégé contre l'injection de formule), `PeriodPicker` (7 j, 28 j, 3 mois, 12 mois, tout + « comparer » ; **état dans l'URL** : `?periode=28d&comparer=1`), `ComingSoon`, `SectionHeader`. La logique pure est séparée et testée (`format.ts`, `delta.ts`, `chart-math.ts`, `data-table-logic.ts`, `src/lib/seo/period.ts`) ; `palette.ts` fournit des couleurs de courbes lisibles en clair comme en sombre (les `--chart-*` du thème clair sont des gris). Le tout s'importe depuis `@/components/seo/ui` (`index.ts`). `PeriodPicker` embarque son propre `Suspense` (exigé par `useSearchParams`), retire les valeurs par défaut de l'URL (28 j, comparaison active : la page serveur doit utiliser les mêmes défauts via `parsePeriodParams`) et masque la case de comparaison pour « Tout ». `resolvePeriod` prend un décalage (`lagDays`, `GSC_LAG_DAYS = 2` pour Search Console) ; la période de comparaison a la même durée et précède immédiatement la période courante. Types partagés : `src/lib/seo/types.ts`. `DataTable` est un composant client : ses fonctions `accessor`/`render` se définissent dans un composant client de la page, pas dans un composant serveur.

**Autres composants du kit.** `Tabs` (`tabs.tsx`, onglets WAI-ARIA au clavier, panneaux reliés par `tabPanelProps`), `InfoTip` (`info-tip.tsx`, bouton « i » qui s'ouvre au clic, au toucher, au survol et au focus, texte en `role="tooltip"`), `KpiCard.help` (aide affichée par un `InfoTip` à côté du libellé) et `stat-parts.tsx` (`Delta`, `StatTile`, `BarList`, partagés avec les écrans YouTube). La lecture serveur du tableau de bord est dans `src/lib/seo/dashboard*.ts` : `dashboard.ts` (page Projets, lectures groupées en nombre fixe de requêtes, pas de N+1), `dashboard-logic.ts` et `dashboard-filter.ts` (calculs et filtre de recherche, purs), `dashboard-overview.ts` (vue d'ensemble d'un site : résumé du dernier rapport de l'Agent, états des blocs, liens vers les onglets), `dashboard-types.ts`. L'ancienne page Sites a disparu (`src/components/sites/` supprimé). `src/app/seo/` a ses pages `error.tsx`, `loading.tsx` et `not-found.tsx` (et `[siteId]/loading.tsx`).

**Règles transverses de l'interface.**
- `ScopeNote` (`scope-note.tsx`) : mention « Chiffres hors requêtes anonymisées par Google » affichée quand `scopeRestricted` est vrai, sur la vue d'ensemble, l'écran Search Console et l'écran Trafic.
- `src/lib/seo/safe-url.ts` : `safeHttpUrl` n'accepte que les adresses http(s). Toutes les adresses venues de DataForSEO (domaines, adresses de résultats) ou des rapports de l'Agent passent par lui (sinon le texte s'affiche sans lien).
- Cibles tactiles d'au moins 40 px : case « Comparer » du `PeriodPicker`, liens de domaine du tableau des concurrents. Les infobulles des graphiques (`TrendChart`, positions, visibilité) sont `aria-hidden` : la valeur reste lisible dans le tableau masqué `sr-only`, sans annonce à chaque survol.
- Agent SEO : libellés de période en toutes lettres (« 28 jours », `daysLabel`), corps du POST construit par `buildAuditRequestBody` (`range` toujours présent et valide, testé).

**Kit de l'audit** (`src/components/seo/audit/`, construit sur le kit ci-dessus) : `health-gauge` (jauge du score, « — » quand il est nul), `severity-badge` et `severity-counters` (pastilles : la couleur n'est jamais seule), `top-issues`, `issues-table`, `check-explainer`, `distribution-bars`, `report-cards`, `score-trend`, `compare-table`, `audit-picker`, `run-progress`, `empty-states`, le constructeur de filtres (`filter-builder`, `filter-url`, `column-picker`), les surveillants `recalc-watcher` et `run-panel`, avec les types et convertisseurs partagés (`types.ts`, `mappers.ts`, `tones.ts`) et un dossier par écran (`overview/`, `problems/`, `reports/`, `explorer/`, `comparison/`). `speed/` regroupe les composants de la vitesse (cartes de Core Web Vitals, note de laboratoire, historique, recommandations, bascule mobile / ordinateur, mesure à la demande). La logique pure est dans des fichiers `*-logic.ts` testés ; les pages serveur (`page.tsx`) et leurs chargeurs `*-data.ts` lisent la base directement, les composants client appellent les routes d'API. **Règle** : un composant serveur ne passe jamais de fonction (rappel, `hrefFor`, `accessor`, `render`) à un composant client ; les pages passent des données sérialisables (dates en texte ISO, ni `Date`, ni `Map`, ni `Set`) et les fonctions vivent dans un petit conteneur `"use client"`.

**Tableau de bord.** Les blocs « Santé du site » et « Vitesse » des cartes Projets et de la vue d'ensemble d'un site sont lus en nombre fixe de requêtes, quel que soit le nombre de sites : `src/lib/seo/dashboard-health.ts` (`loadHealthBlocks`, calcul pur `buildHealthBlock` dans `dashboard-logic.ts`) et `getHomeSpeedCompactBatch` (`src/lib/seo/speed/read.ts`) ; rendu par `src/components/seo/dashboard/speed-block.tsx` et `overview-speed.tsx`.

### Organisation du code par domaine

| Domaine | Moteur et données | Écrans et routes |
|---|---|---|
| Socle | `prisma/`, `src/lib/seo/{period,types}.ts`, `src/worker/index.ts` | `src/app/seo/layout.tsx`, `src/app/seo/[siteId]/layout.tsx`, `src/components/seo/shell/`, kit `src/components/seo/ui/` |
| Sites (fiches, dossiers, concurrents suivis, import Umami, paramètres) | `src/lib/seo/sites*.ts`, `site-keywords.ts`, `purge.ts`, `safe-url.ts`, `scope-filter.ts` | `src/app/api/seo/sites/**`, `src/app/seo/{nouveau,dossiers}/`, `src/app/seo/[siteId]/parametres/`, `src/components/seo/sites/` |
| Search Console | `src/lib/seo/gsc-import*.ts`, `gsc-aggregates.ts`, `gsc-queries*.ts` | `src/app/api/seo/[siteId]/search-console/**`, `src/app/seo/[siteId]/search-console/`, `src/components/seo/search-console/` |
| Trafic (GA4, Umami, croisement) | `src/lib/seo/ga4*.ts`, `traffic*.ts` | `src/app/api/seo/[siteId]/trafic/**`, `src/app/seo/[siteId]/trafic/`, `src/components/seo/trafic/` |
| Tableau de bord | `src/lib/seo/dashboard*.ts` | `src/app/seo/page.tsx`, `src/app/seo/[siteId]/page.tsx`, `src/components/seo/dashboard/` |
| Positions et concurrents (DataForSEO) | `src/lib/dataforseo/`, `src/lib/seo/{rank-*,keyword-*,competitors-*,spend-summary*}.ts` | `src/app/api/seo/[siteId]/{mots-cles,concurrents}/**`, `src/app/api/seo/mots-cles-orphelins/`, `src/app/seo/[siteId]/{positions,concurrents}/`, `src/components/seo/{positions,rank,concurrents,spend}/` |
| Agent SEO et anciennes routes | `src/lib/seo-{keywords,audits,markdown}.ts` | `src/app/api/analytics/[id]/{keywords,audits}/**`, `src/app/seo/[siteId]/agent/`, `src/components/seo/agent/`, redirections `src/app/sites/**` |
| Audit technique et vitesse | `src/lib/seo/audit/`, `src/lib/seo/speed/` | voir « Organisation du code » dans « Audit technique et vitesse » |
| Recherche de mots-clés et rédaction | `src/lib/seo/{keywords-research,writing,ai}/` | voir « Organisation du code » dans « Recherche de mots-clés et rédaction » |
| Alertes, plan d'actions et rapports | `src/lib/seo/{alerts,actions,reports}/` | voir « Organisation du code » dans « Alertes, plan d'actions et rapports » |
| Données structurées (phase 2) | `src/lib/seo/audit/` (extraction, validateur, contrôles) | `src/app/api/seo/[siteId]/audit/donnees-structurees/**`, `src/app/seo/[siteId]/audit/donnees-structurees/`, `src/components/seo/audit/structured/` |
| Publication WordPress (phase 2) | `src/lib/seo/wordpress/` | `src/app/api/seo/[siteId]/wordpress/**`, `src/app/api/seo/[siteId]/redaction/documents/[docId]/publier/`, `src/components/seo/wordpress/`, section « WordPress » des Paramètres |
| Backlinks (phase 2) | `src/lib/seo/backlinks/`, `src/lib/dataforseo/` (endpoints Backlinks) | `src/app/api/seo/[siteId]/backlinks/**`, `src/app/seo/[siteId]/backlinks/`, `src/components/seo/backlinks/` |
| Visibilité dans les IA (phase 2) | `src/lib/seo/ai-visibility/` | `src/app/api/seo/[siteId]/visibilite-ia/**`, `src/app/seo/[siteId]/visibilite-ia/`, `src/components/seo/ai-visibility/`, encart « Visibilité IA » des Paramètres |
| Originalité des pages publiées (phase 3) | `src/lib/seo/page-originality/` (contrat `types.ts`, `schemas.ts` ; `ports.ts`, `select.ts`, `prefilter.ts`, `scoring.ts`, `reader.ts`, `service.ts`, `store.ts`, `mapper.ts`, `lock.ts`, `errors.ts`) | `src/app/api/seo/[siteId]/originalite-pages/**`, `src/app/seo/[siteId]/originalite/`, `src/components/seo/page-originality/` |
| Superviseur SEO | `src/lib/seo/superviseur/` (voir « Superviseur SEO (boîte de réception unique) ») | `src/app/seo/superviseur/`, `src/app/api/seo/superviseur/**`, `src/components/seo/superviseur/` |
| Autopilote SEO (autonomie complète) | `src/lib/seo/autopilote/` (voir « Autopilote SEO (autonomie complète) ») ; relais : `scripts/relay/**`, `scripts/relay-claude.mjs` ; conteneur : `deploy/superviseur/**` | Journal des actions : `src/app/seo/autopilote/`, `src/app/api/seo/autopilote/evenements/**`, `src/components/seo/autopilote/journal/` ; état des lieux du site : `src/app/seo/[siteId]/autopilote/`, `src/app/api/seo/[siteId]/autopilote/rapports/**`, `src/components/seo/autopilote/etat-des-lieux/` ; réglages généraux : `src/app/seo/autopilote/reglages/`, `src/app/api/seo/autopilote/politique/` ; réglages du site : section « Autopilote » de `src/app/seo/[siteId]/parametres/`, `src/app/api/seo/[siteId]/autopilote/politique/**` ; composants : `src/components/seo/autopilote/reglages/` |
| Score d'originalité | `src/lib/seo/originality/` (contrat `types.ts`, `schemas.ts`, `engine/` ; service : `service.ts`, `sources.ts`, `serp-source.ts`, `quote.ts`, `fingerprint.ts`, `store.ts`, `site-texts.ts`, `run-mapper.ts`, `lock.ts`, `ports.ts`, `compute.ts`, `errors.ts`, `route-kit.ts`) | `src/app/api/seo/[siteId]/redaction/documents/[docId]/originalite/**`, `src/components/seo/writing/originality/` |

Un changement de schéma passe par `prisma/` et une migration ; les fichiers de chaque domaine sont détaillés dans sa section (« Suivi des positions et des concurrents (DataForSEO) », « Audit technique et vitesse »).

## Sessions Claude (PC et cloud)

Page `/sessions` : les sessions Claude ouvertes **sur le PC** (suivi en direct) et celles **du web** (déduites de GitHub). Deux tables (`ClaudeSession`, `ClaudeSessionEvent`), une colonne `source` (`LOCAL` | `CLOUD`). Le dashboard ne lit jamais les fichiers du PC : un **agent** (`scripts/sync-claude-sessions.mjs`) lit `~/.claude/sessions` et les transcripts, réduit chaque ligne **sur le PC** (messages et titres d'outils ; jamais le contenu des fichiers ni la sortie des commandes ; secrets masqués) et pousse vers `POST /api/ingest/sessions`. La reprise est exacte : le serveur garde l'octet atteint par transcript (`cursor`) et refuse tout envoi qui n'en part pas. L'état « Travaille / Ouverte / Fermée » se déduit côté serveur (`claude-session-state.ts`) ; sans rapport de l'agent depuis 90 s, il devient « État inconnu ». Les sessions web viennent du relevé GitHub existant (champ `claudeSessions` de `POST /api/ingest/repos`) : branches `claude/*` et PR portant un lien `claude.ai/code/session_…`. Détail, installation de l'agent et garanties : [SESSIONS.md](SESSIONS.md).

## Statistiques de visites

La partie **trafic** (Umami) du module SEO, anciennement la page « Sites », n'a **aucune table** dans SQLite : Umami (conteneur à côté du dashboard, base PostgreSQL à part) est la source de vérité, et le dashboard ne fait que lire.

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
| Robot d'audit | Garde SSRF (`src/lib/seo/audit/fetch-guard.ts`) : adresses du site seulement, ports 80 et 443, nom d'hôte résolu une fois et connexion sur l'adresse validée (aucune adresse privée), redirections revérifiées à chaque saut ; Chromium (rendu JavaScript) derrière un proxy local de filtrage (`render-proxy.ts`) ; identifiants HTTP des pages protégées chiffrés (AES-256-GCM, `src/lib/crypto.ts`), jamais renvoyés aux écrans ni journalisés, envoyés en Basic vers le domaine du site, en HTTPS seulement (sur http uniquement si l'adresse de départ du site est elle-même en http, et jamais après un passage de https à http) ; clé PageSpeed transmise par l'en-tête `X-Goog-Api-Key`, jamais dans l'adresse |
| IA (OpenRouter) | `OPENROUTER_API_KEY` dans `.env` uniquement, jamais renvoyée aux écrans, journalisée ni citée dans une erreur ; plafond mensuel vérifié avant chaque appel ; le texte des pages web et des réponses tierces est une donnée délimitée dans les messages au modèle, jamais une instruction |
| Discussion avec le superviseur | Écriture sensible, payante ou irréversible uniquement après confirmation serveur de l'utilisateur (résumé et coût calculés par le serveur, entrées enregistrées exécutées) ; exceptions : écritures gratuites et réversibles (tâches, cartes, annotations, alertes, rédaction, création de recommandation), `regler_autopilote` (constante `CONFIRMATION_REGLER_AUTOPILOTE`) et `fusionner_pr` sans garde-fou (constante `CONFIRMER_FUSION_SANS_GARDE_FOU`), décisions de l'utilisateur du 2026-12-13, basculables en confirmation obligatoire par une constante ; résultats d'outils encadrés comme données non fiables ; secrets refusés à l'entrée (`ENTREE_SECRETE`) et masqués en sortie ; conversation rattachée à un site refusant les autres sites ; outil non chargé refusé avant toute ligne exécutable (`OUTIL_NON_CHARGE`), chargement de groupe sans aucun droit (« Outils chargés par groupes ») ; détail dans « Discussion avec le superviseur SEO (chat) » |
| Droits Gmail | `gmail.modify` (lecture/statuts/archive) + `gmail.send` (réponses) |

## Choix techniques (et écarts avec le cahier des charges)

- **`imapflow` à la place de `imap-simple` / `node-imap`** : ces deux dernières ne sont plus maintenues ; `imapflow` (même auteur que nodemailer) est promise-based, gère IDLE, STARTTLS et les erreurs proprement.
- **`@googleapis/gmail` + `google-auth-library`** au lieu du paquet `googleapis` complet (plusieurs centaines de Mo pour une seule API).
- **Prisma 7.10 figé** : le CLI « latest » est une version 8 en pré-version ; le client stable est en 7.10 (driver adapter `better-sqlite3`, client généré dans `src/generated/`).
- **SQLite** : suffisant pour un usage personnel/petite équipe, zéro administration. Le schéma est compatible PostgreSQL (changer le `provider` et l'adaptateur) si le volume grandit.
- **Worker séparé plutôt que tâches dans Next.js** : les connexions IDLE de longue durée n'ont pas leur place dans un serveur web qui recompile/redémarre.
- **Mots de passe d'application acceptés** : pratique pour démarrer ; OAuth reste recommandé pour Gmail, et sera nécessaire pour Microsoft 365 (voir feuille de route).

### Chromium et rendu JavaScript

L'audit technique du module SEO peut, site par site, rendre les pages avec un navigateur sans tête pour voir ce que voit un visiteur quand le contenu est construit par JavaScript. L'option est désactivée par défaut.

- **Paquet Debian `chromium` + `puppeteer-core`.** L'image installe Chromium par `apt` (bookworm, `--no-install-recommends`, plus `fonts-liberation` comme seule police), dans la même couche que les autres paquets système, et la dépendance d'exécution `puppeteer-core` le pilote. `puppeteer-core` ne télécharge aucun navigateur (ni à `npm ci`, ni au build). Le paquet `puppeteer` complet ajouterait ~170 Mo de navigateur redondant ; `playwright-core` est couplé aux builds de navigateur de Playwright et se pilote moins sûrement avec un Chromium système.
- **`AUDIT_CHROMIUM_PATH`** : chemin de l'exécutable. Défini à `/usr/bin/chromium` dans l'image ; hors Docker, à renseigner dans `.env` (voir `.env.example`). Absente, ou fichier introuvable : le rendu JavaScript est refusé proprement, l'audit classique continue. Ne mettez pas de ligne `AUDIT_CHROMIUM_PATH=` vide dans le `.env` du conteneur : elle écraserait la valeur de l'image.
- **`INSTALL_CHROMIUM`** (argument de construction, `1` par défaut). Image sans navigateur : `docker build --build-arg INSTALL_CHROMIUM=0 -t mission-control:sans-chromium .` Avec `docker compose`, ajoutez `args: { INSTALL_CHROMIUM: "0" }` sous `build:`.
- **Options de lancement imposées au robot** (il tourne sous l'utilisateur `node`, sans capacités, dans un conteneur) : mode headless ; `--no-sandbox` (le bac à sable de Chromium exige des espaces de noms utilisateur que Docker n'accorde pas par défaut) ; `--disable-dev-shm-usage` (`/dev/shm` de Docker ne fait que 64 Mo, Chromium plante sinon sur les pages lourdes) ; `--disable-gpu`. Ne désactivez jamais le bac à sable hors conteneur.
- **Mémoire.** Chromium n'est lancé que si le rendu JavaScript est activé pour le site audité, un seul navigateur à la fois (un audit à la fois), et il est fermé dès la fin de l'exploration (avant la finalisation, la série PageSpeed et la rétention), même en cas d'erreur (`finally`). Comptez 300 à 600 Mo de plus pendant un rendu. Le rendu JavaScript demande donc davantage de mémoire : `docker-compose.yml` fixe `mem_limit: 2g` (1 g auparavant) et `shm_size: 256m` (le `/dev/shm` de 64 Mo par défaut fait planter Chromium sur les pages riches), déjà appliqués. **Capacité mémoire du conteneur** : si vous réduisez ces valeurs, le noyau peut arrêter tout le conteneur (site et worker) au premier audit avec rendu JavaScript.
- **Rapports (PDF).** Les PDF des rapports SEO passent par le même navigateur (`AUDIT_CHROMIUM_PATH`), lancé par `src/lib/seo/reports/pdf/launcher.ts` (voir « Rapports, PDF et Chromium » dans « Alertes, plan d'actions et rapports ») ; ils ne dépendent pas du rendu JavaScript d'un site, seulement de la présence du navigateur. Une image sans Chromium ne produit donc aucun PDF de rapport.
- **Tester dans l'image.** `docker run --rm --entrypoint chromium mission-control:latest --headless --no-sandbox --disable-gpu --disable-dev-shm-usage --dump-dom about:blank` doit afficher `<html><head></head><body></body></html>`. Conteneur en cours : `docker exec mission-control sh -c 'test -x "$AUDIT_CHROMIUM_PATH" && echo ok'`.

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

### Audit technique

- Un seul audit à la fois dans toute l'application, quel que soit le nombre de sites : en cas de retard, les audits suivants attendent dans la file.
- Au plus 10 000 pages par audit ; le HTML d'une page est lu jusqu'à 5 Mo, 1 000 liens internes et 100 liens externes par page sont retenus (au-delà, l'écran le signale et les contrôles `page-one-inlink` et `linkrank-very-low` restent muets), et une exploration s'arrête au bout de 3 h sur les pages déjà explorées.
- Au-delà des 10 derniers audits, le détail (pages, problèmes) est supprimé ; seuls le score et les compteurs restent. Les liens (`AuditLink`) ne sont gardés que pour les 3 derniers audits `SUCCESS` (voir « Rétention »).
- Les compteurs comptent des occurrences de problèmes (une page peut en compter plusieurs), pas des pages ; le score ne tient compte que des problèmes de niveau Erreur sur les pages.
- Une page disparue du site est comptée comme corrigée dans la comparaison, une page ajoutée comme nouvelle.
- Les filtres de l'explorateur refusent `%` et `_` dans « contient », « commence par » et « finit par ».
- La clé PageSpeed est facultative mais le quota sans clé est faible ; les mesures forcées sont limitées à 10 par jour et par site, et ce compteur, comme le verrou « une série à la fois », vaut par processus (serveur web et worker).
- Le verrou d'une série PageSpeed à la fois et le drapeau `running` valent chacun par processus. Une série lancée par le worker (audit planifié) est donc invisible pour l'écran Vitesse du serveur web : il peut proposer une mesure à la demande pendant qu'elle tourne (l'écriture des mesures reste idempotente par site, URL, appareil et jour).
- Le module Actions permet de gérer idées et tâches. La présence d'un raccourci « Créer une tâche » pour chaque type de problème d'audit doit être vérifiée dans la recette navigateur.
