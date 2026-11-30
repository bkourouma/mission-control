# Tests e2e (Playwright)

Vrai navigateur (Chromium), vrai serveur `next dev`, vraie base SQLite dédiée (`e2e/.data/e2e.db`).

## Lancer

```
npm run test:e2e          # config principale : toutes les specs de e2e/ (la 50 est ignorée sans E2E_SOURCE_DB)
npm run test:e2e:ui       # mode interactif
npx playwright test e2e/00-fumee.spec.ts
npm run test:e2e:reel     # fumée + specs 10, 11 et 50 sur une copie de la vraie base (E2E_SOURCE_DB obligatoire, voir plus bas)
npm run test:e2e:auth     # e2e-auth/ : connexion + double authentification (config séparée, voir « Authentification »)
npm run test:e2e:tout     # test:e2e PUIS test:e2e:auth, l'une après l'autre (jamais en même temps)
```

PowerShell, autre port : `$env:E2E_PORT='3105'; npx playwright test`.

`node e2e/prepare-db.cjs [<nom>.db] [--exiger-source]` (arguments dans n'importe quel ordre) : `<nom>.db` choisit la base
dans `e2e/.data` (défaut `e2e.db`) ; `--exiger-source` vérifie seulement `E2E_SOURCE_DB` sans rien copier ni effacer.

Premier usage : `npx playwright install chromium`. Rapport HTML : `npx playwright show-report`.

## Specs

| Spec | Sujet |
| --- | --- |
| `00-fumee` | fumée : accueil, navigation SEO, création d'un site |
| `10-mots-cles` | mots-clés suivis : ajout, erreurs, fiche, import, explorateur sans DataForSEO |
| `11-concurrents-parametres` | concurrents et paramètres du site (général, sections, validations, persistance) |
| `20-redaction-article` | rédaction : document, écriture, statuts, panneaux, versions, suppression |
| `21-redaction-brief-ia` | rédaction : brief et actions IA sans clé IA (503 « non configuré » expliqué) |
| `22-redaction-export-wp-fiche` | export Word / HTML / PDF, WordPress non relié, fiche du site |
| `30-superviseur-blog` | superviseur SEO : blog par mot-clé avec le faux GitHub local |
| `31-actions-taches` | plan d'actions : idées, tâches, statuts |
| `32-alertes` | alertes SEO : liste, filtres, réglages, règles, cycle vue / résolue / rouverte |
| `33-rapports` | rapports : création, contenu, envoi, production (vrai PDF), modèles |
| `34-autopilote` | autopilote : réglages, journal, état des lieux |
| `40-parcours-pages` | parcours de TOUTES les pages (`src/app/**/page.tsx`, test « garde »), menus, un seul h1 / main, pages introuvables |
| `41-projets-kanban` | projets, kanban (clavier et souris), runs Claude |
| `42-crm-evenements` | CRM (produits, prospects, campagnes), événements, invités, RSVP public |
| `43-seo-autres-ecrans` | autres écrans SEO : vue d'ensemble, positions, audit, backlinks, visibilité IA, originalité, dossiers, opérations |
| `44-boite-reception` | boîte globale : comptes démo, lecture, filtres, lu / non lu, réponse simulée, tâche Kanban |
| `45-comptes-alertes-sessions` | comptes mail, alertes WhatsApp (passerelle non configurée), sessions Claude |
| `46-youtube` | YouTube : tableau de bord démo, Google non configuré, idées de vidéos |
| `50-donnees-reelles` | copie de la vraie base, seulement avec `E2E_SOURCE_DB` (voir plus bas) |
| `e2e-auth/60-connexion-2fa` | config séparée : mot de passe et double authentification |

## Fonctionnement

- `playwright.config.ts` lance d'abord le faux GitHub local (voir « Faux GitHub local »), puis
  `node e2e/prepare-db.cjs && next dev --port <port>` : la base est recréée et migrée (`prisma migrate deploy`) AVANT le
  démarrage du serveur (le `webServer` démarre avant `globalSetup`).
- Un seul worker, pas de parallélisme : une seule base partagée. Utiliser `uniq()` pour des noms uniques.
- Les specs importent `test`, `expect` et les helpers de `e2e/support` (jamais `@playwright/test` directement) :
  le `test` étendu fait échouer toute spec qui produit une erreur console, une exception de page ou une réponse
  HTTP >= 500 (exceptions documentées en tête de `e2e/support/index.ts`).
- Helpers (`e2e/support/index.ts`) : `uniq`, `creerSite`, `attendreToast`, `etape`. Jamais de `waitForTimeout` : on
  attend un état visible, une réponse réseau (`waitForResponse`) ou une valeur (`expect.poll`).
- Données de démonstration (`e2e/support/seed.ts`) : `seedDemo`, `clearDemo`, `seedYoutubeDemo`, `seedClaudeSession`
  lancent les scripts du dépôt (`scripts/seed-*.ts`) dans un processus `tsx` qui reçoit exactement l'environnement du
  serveur de test (`envE2E()`, même base, même clé factice). Comptes mail démo : connecteur inerte, envois simulés.

## Variables

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `E2E_PORT` | port du serveur de test | `3100` |
| `E2E_AUTH_PORT` | port du serveur de la config d'authentification (`playwright.auth.config.ts`) | `3150` |
| (dérivé) `GITHUB_PORT` | port du faux GitHub local de la config principale = `E2E_PORT` + 1000 (`portGithub(port)` de `e2e/env.cjs`) ; aucun faux GitHub pour la config d'authentification | `4100` |
| `E2E_SOURCE_DB` | base SQLite à copier (copie cohérente `.backup()`, WAL inclus) avant `migrate deploy` ; active `e2e/50-donnees-reelles.spec.ts` (voir « Lancer sur une copie de la vraie base ») ; ignorée par la config d'authentification | base vide |
| `E2E_CHROMIUM_PATH` | exécutable Chromium des PDF de rapport (`AUDIT_CHROMIUM_PATH` du serveur de test), à la place de `chromium.executablePath()` ; seulement si l'installation Playwright de la machine est inutilisable (ex. `chrome.dll` manquant : « Failed to load Chrome DLL », PDF en 502 dans la spec 33). Le vrai remède reste `npx playwright install chromium --force` ; en attendant, l'exécutable `chrome-headless-shell.exe` de `ms-playwright\chromium_headless_shell-<n>` convient | Chromium de Playwright |

## Garanties de neutralisation (`e2e/env.cjs`)

Le serveur de test reçoit un environnement explicite qui l'emporte sur tout `.env` du dépôt (une variable déjà
présente dans `process.env` n'est jamais écrasée par `@next/env` ni par dotenv) :

- `DATABASE_URL` = chemin absolu de la base de test (`e2e/.data/e2e.db`, ou `e2e-auth.db` pour l'authentification) ;
  `ENCRYPTION_KEY` factice aléatoire ; `AUTH_2FA=off` ; `DASHBOARD_PASSWORD` vide (pas d'authentification en dev) ;
  `APP_URL=http://localhost:<port>` ; `MC_SEO_SUPERVISOR_ENABLED=false`.
- Vides (service « non configuré ») : WhatsApp/Twilio, Serper, Google OAuth, GitHub (`GITHUB_TOKEN`, `GH_TOKEN`,
  `GITHUB_MERGE_TOKEN`, `GITHUB_API_URL`), OpenRouter, Anthropic, DataForSEO, Search Console, Umami, `INGEST_TOKEN`,
  `AGENT_TOKEN`, YouTube. Seule exception : avec `envE2E({ fauxGithub: true })` (config principale uniquement),
  `GITHUB_API_URL` et un `GITHUB_TOKEN` factice pointent vers le faux GitHub local (voir « Faux GitHub local »).
- **Sorties HTTP(S) vers Internet bloquées techniquement** (`SORTIES_BLOQUEES` de `e2e/env.cjs`, appliqué par `envE2E()`
  aux deux configs, à `prepare-db.cjs` et à `seed.ts`) : `NODE_USE_ENV_PROXY=1` (Node 24) fait passer `fetch`, `http` et
  `https` par `HTTP_PROXY` / `HTTPS_PROXY` = `http://127.0.0.1:9`, un port mort de la boucle locale (refus immédiat,
  `ECONNREFUSED`, aucune résolution DNS). `NO_PROXY=127.0.0.1,localhost,::1,[::1]` : seuls le serveur de test et le
  faux GitHub restent joignables, en direct. Variantes en minuscules posées aussi.
  - Polices `next/font/google` : leur téléchargement échoue lui aussi ; en `next dev`, Next utilise alors la police de
    secours et l'écrit dans le journal du serveur (« Failed to download `Geist` … Using fallback font instead »). Aucun
    effet sur les tests (pas d'erreur côté navigateur).
  - Limite : ce blocage vise HTTP(S). Les connexions TCP brutes (IMAP, SMTP) ne passent pas par un mandataire ; elles
    restent neutralisées par la configuration : comptes démo (connecteur inerte), secrets illisibles avec la clé factice,
    et le seul test de connexion IMAP (spec 45) vise un port fermé de 127.0.0.1.
- Le worker (`src/worker`) et les relais ne sont jamais lancés.
- `AUDIT_CHROMIUM_PATH` = exécutable Chromium de Playwright (`chromium.executablePath()`, ou `E2E_CHROMIUM_PATH` s'il est
  posé, passé par `playwright.config.ts` via `envE2E({ chromiumPath })`) : les rapports SEO produisent un vrai PDF, sans navigateur système ni réseau. Vide sans
  `chromiumPath` (config d'authentification).
- Signature unique : `envE2E({ port, dbFile, fauxGithub, chromiumPath, extra })`, tous facultatifs (défauts : `E2E_PORT`,
  `e2e/.data/e2e.db`, GitHub neutralisé, pas de Chromium, rien) ; `extra` est appliqué en dernier. Appelants :
  `playwright.config.ts` (`fauxGithub: true`, `chromiumPath`), `playwright.auth.config.ts` (`port`, `dbFile`, `extra`),
  `e2e/prepare-db.cjs` (`dbFile`).

## Faux GitHub local (`e2e/support/fake-github.cjs`)

- 2e `webServer` de `playwright.config.ts`, lancé avant `next dev` : `node e2e/support/fake-github.cjs <port>`, à l'écoute
  sur `127.0.0.1` seulement. **Port = port de test + 1000** (`portGithub(port)` / `GITHUB_PORT` de `e2e/env.cjs`, ex.
  3103 → 4103) : plusieurs lots peuvent tourner sur des ports différents sans collision. Prêt quand `GET /__pret` répond 200.
- Il ne sert que les routes du parcours « blog par mot-clé » (dépôt, ref, arbre, contenu de fichier) pour un seul dépôt,
  `bkourouma/immotopia_website_v2` ; tout autre dépôt ou route répond 404 JSON (et est journalisé).
- `GITHUB_API_URL=http://127.0.0.1:<port>` est donnée au serveur de test de la config principale seulement
  (`envE2E({ fauxGithub: true })`). `src/lib/seo/github-api-base.ts` ne l'accepte que pour une **boucle locale littérale**
  (`127.0.0.1` ou `[::1]`, sans identifiants, en http/https ; pas `localhost`, qui dépend de la résolution de noms
  locale) et l'**ignore complètement en production** (`NODE_ENV=production` → toujours `https://api.github.com`). Le serveur e2e tourne sous
  `next dev` (`NODE_ENV=development`).
- `GITHUB_TOKEN` = jeton **factice** (`ghp_e2e_faux_jeton_local_uniquement`) : il ne vaut rien chez GitHub et ne peut
  partir que vers le faux GitHub local. `GH_TOKEN` et `GITHUB_MERGE_TOKEN` restent vides.
- **Config d'authentification** (`playwright.auth.config.ts`) : aucun faux GitHub n'y est démarré, donc `GITHUB_API_URL` ET
  `GITHUB_TOKEN` y restent **vides** (GitHub « non configuré ») : ni jeton, même factice, ni adresse vers un port où rien
  n'écoute. C'est le défaut de `envE2E()` ; seul `fauxGithub: true` les remplit.

## Écritures directes dans la base de test

Quelques prérequis ne sont pas rejouables par l'interface ou l'API sans Internet ni worker. Ils sont écrits en SQL
(`better-sqlite3`) **uniquement dans `DB_FILE`** (`e2e/.data/e2e.db`, recréée à chaque lancement, ou la copie de `E2E_SOURCE_DB`), jamais
dans une autre base :

- `e2e/support/blog.ts` (`preparerSiteBlog`) : prérequis d'un blog par mot-clé. Dépôt relié et fait métier validé passent
  par l'API ; seul l'inventaire du site (un `SiteAudit` réussi et ses `AuditPage`) est écrit en SQL, un vrai audit
  explorant le site sur Internet.
- `e2e/support/alertes.ts` (`amorcerAlertes`) : alertes SEO (`SeoAlert`), créées en production par le seul moteur du
  worker. Mêmes clés de dédoublonnage et même format de détail que le moteur (`src/lib/seo/alerts/types.ts`).
- `e2e/support/seed.ts` : jeux de démonstration du dépôt (mail, Kanban, WhatsApp, YouTube) et session Claude, écrits par
  les scripts `scripts/seed-*.ts` dans la même base (voir « Fonctionnement »).

## Lancer sur une copie de la vraie base

Pour vérifier l'application avec de vraies données (volumes réels, migrations en retard, comptes dont les secrets
sont illisibles) sans jamais toucher à la base de travail :

```
# PowerShell
$env:E2E_SOURCE_DB = 'D:\chemin\vers\data\mission-control.db'
npm run test:e2e:reel                    # fumée + specs 10, 11 et 50 sur la copie
npx playwright test e2e/50-donnees-reelles.spec.ts   # la seule spec « données réelles »

# bash
E2E_SOURCE_DB=/chemin/vers/data/mission-control.db npm run test:e2e:reel
```

`test:e2e:reel` refuse de démarrer si `E2E_SOURCE_DB` n'est pas défini. Sans cette variable, `e2e/50-donnees-reelles.spec.ts`
est ignorée (message explicite dans le rapport) et les autres specs tournent sur une base vide.

Ce que fait `e2e/prepare-db.cjs` dans ce mode :

1. ouvre la source en **lecture seule** (`readonly`, `fileMustExist`) et en fait une copie cohérente avec l'API
   `.backup()` de SQLite (le contenu du WAL non encore reporté est inclus) vers `e2e/.data/e2e.db` ;
2. referme la source, puis applique `prisma migrate deploy` **sur la copie uniquement** (les migrations en retard
   s'appliquent là, jamais sur la source) ; refuse une source qui serait la base cible elle-même (`e2e.db`, ou le nom
   passé en argument, ex. `e2e-auth.db`), comparée après résolution réelle des chemins.

Garanties :

- **Source jamais modifiée** : seule une connexion en lecture seule est ouverte, le temps de la copie ; aucune migration,
  aucune écriture. (En mode WAL, SQLite peut mettre à jour l'index partagé `-shm` à côté de la source, comme n'importe quel
  lecteur ; le fichier `.db` lui-même ne change pas : taille, date et somme de contrôle identiques avant/après.)
- **Secrets illisibles** : le serveur de test reçoit une `ENCRYPTION_KEY` factice aléatoire (`e2e/env.cjs`). Les mots de
  passe IMAP et jetons OAuth chiffrés de la copie ne peuvent pas être déchiffrés : aucune connexion à un serveur mail ou à
  Google n'est possible. Les actions qui exigent le serveur distant (lu / non lu, archivage) sont refusées avec un message
  clair (409) et ne changent rien. Tous les services externes sont « non configurés » (voir plus haut).
- **Pas d'Internet depuis le navigateur** : la spec 50 bloque et compte toute requête qui ne vise pas le serveur de test.
  Elle ne déclenche ni synchronisation, ni test de connexion, ni OAuth (vérifié à chaque test).
- **Données locales et ignorées par git** : la copie (`e2e/.data/`), les rapports (`playwright-report/`) et les traces /
  captures (`test-results/`) restent sur la machine, dans des dossiers ignorés par git. Les traces et captures d'échec
  peuvent contenir de vraies données : ne pas les partager. La spec n'écrit aucune donnée réelle en dur : les valeurs
  attendues sont lues à l'exécution dans la copie.

Ce que vérifie `e2e/50-donnees-reelles.spec.ts` : accueil (chiffres = base), boîte globale (volume complet par défilement,
ordre, filtre par compte, recherche, lecture, refus propre de lu/non lu, « nécessite action » posé puis retiré), projets
et kanban d'un vrai projet (carte de test créée puis supprimée), comptes (statuts, réglages sans déchiffrement), pages
d'ensemble (alertes, sessions, CRM, événements, YouTube, SEO, superviseur, opérations, autopilote) et panneau des
mots-clés hérités (orphelins) sur un site créé pour l'occasion.

Pendant cette spec seulement, deux messages console émis à l'ouverture de vrais emails HTML sont tolérés : images distantes
bloquées par la CSP de l'iframe (`img-src data:`) et scripts refusés par le sandbox (`about:srcdoc`). Ils prouvent que les
protections de `src/components/email/email-body.tsx` fonctionnent ; ils sont retirés de `EXCEPTIONS_CONSOLE` après la spec.

## Authentification (`e2e-auth/`, config séparée)

Toutes les specs de `e2e/` tournent SANS mot de passe (mode développement). La connexion par mot de passe et la double
authentification se testent avec une config à part, `playwright.auth.config.ts`, sur un dashboard protégé :

```
npm run test:e2e:auth     # e2e-auth/ seulement
npm run test:e2e:tout     # config principale PUIS config d'authentification (jamais en même temps)
```

- Deux `next dev` ne peuvent pas tourner en même temps dans le même dossier : ne jamais lancer les deux configs ensemble.
- Port `E2E_AUTH_PORT` (défaut `3150`), base dédiée `e2e/.data/e2e-auth.db` recréée à chaque lancement
  (`node e2e/prepare-db.cjs e2e-auth.db`), jamais copiée depuis `E2E_SOURCE_DB` : la config vide cette variable pour son
  serveur, même si elle est définie dans le terminal ; la double authentification part d'un état vierge.
- Environnement : celui de `e2e/env.cjs` (`envE2E({ port, dbFile, extra })`) + `DASHBOARD_PASSWORD` de test et `AUTH_2FA=on`.
  Pas de `fauxGithub` ni de `chromiumPath` : GitHub neutralisé (jeton et `GITHUB_API_URL` vides), `AUDIT_CHROMIUM_PATH` vide.
- Mot de passe : aléatoire à chaque lancement, transmis aux specs par `process.env.E2E_AUTH_PASSWORD` (hérité par les
  processus de test). Jamais écrit dans un fichier ; les specs le saisissent sans `fill()` (le titre d'étape afficherait la
  valeur dans le rapport) et les traces sont désactivées dans cette config. Rapport : `playwright-report-auth/`.
- Codes à 6 chiffres : calculés par le test (`e2e-auth/totp.ts`, RFC 6238 avec `node:crypto`, vérifié sur le vecteur de la RFC)
  à partir de la clé affichée sur `/setup/2fa`, comme le ferait l'application du téléphone.
- `60-connexion-2fa.spec.ts` : tests en série (l'enrôlement du test 3 sert aux suivants), un contexte de navigateur vierge
  par test. La limitation des essais (5 échecs par adresse IP, compteurs en mémoire) est testée EN DERNIER, avec une adresse
  à part (en-tête `x-real-ip`, celui que pose nginx) : elle ne bloque aucun autre test, et le serveur relancé à chaque
  exécution repart de compteurs vides. Le total des échecs reste sous le seuil global (30 en 15 min).
- Toute navigation vers le domaine « malveillant » des tests de redirection est interceptée (`context.route`) : aucune requête
  ne sort vers Internet.

## Limites connues

- **Un seul `next dev` par dossier** : ne jamais lancer deux configs, ni deux lancements Playwright, en même temps dans
  le même dossier (cache `.next` partagé). Pas de `npm run typecheck` pendant un lancement (il lit les types générés
  dans `.next`).
- **Mémoire** : `next dev` compile chaque route à la première visite et peut manquer de mémoire (« FATAL ERROR: Zone
  Allocation failed - process out of memory », puis `ECONNREFUSED` en cascade) si d'autres gros builds tournent sur la
  machine. Ne pas lancer de builds lourds en parallèle ; en cas de plantage, relancer simplement.
- **Première compilation lente** : la première visite d'une route peut prendre plus de 15 s sous charge. Les délais
  globaux en tiennent compte (`timeout` 120 s, `expect` 20 s, navigation 90 s) ; un délai plus large n'est posé que sur
  la toute première action d'une route encore jamais compilée, avec un commentaire qui le justifie.
- Durée indicative de la suite principale : de 30 à 45 minutes sur cette machine, selon la charge.
- **Ajouter une dépendance** : ne jamais lancer `npm install` sous Windows pour ajouter un paquet sans vérifier ensuite
  le verrou sous Linux (`npm ci --dry-run --ignore-scripts` sous WSL, avec le npm du dernier Node 24 et npm 10). Un bug
  de npm sous Windows retire du `package-lock.json` les paquets optionnels `@emnapi/core` et `@emnapi/runtime`, ce qui
  casse `npm ci` dans la CI et dans l'image Docker. Déjà arrivé deux fois : commit 0feb427, puis lors de l'ajout de
  `@playwright/test` (verrou reconstruit à partir de celui de d1b9706).
- **`npm run typecheck` sur une copie neuve** : lancer `npx next typegen` d'abord (il génère les types `PageProps` /
  `LayoutProps` de Next dans `.next`), comme le fait la CI.
