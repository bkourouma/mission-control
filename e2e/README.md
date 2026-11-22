# Tests e2e (Playwright)

Vrai navigateur (Chromium), vrai serveur `next dev`, vraie base SQLite dédiée (`e2e/.data/e2e.db`).

## Lancer

```
npm run test:e2e          # tout
npm run test:e2e:ui       # mode interactif
npx playwright test e2e/00-fumee.spec.ts
npm run test:e2e:reel     # sur une copie de la vraie base (E2E_SOURCE_DB obligatoire, voir plus bas)
npm run test:e2e:auth     # connexion + double authentification (config séparée, voir « Authentification »)
npm run test:e2e:tout     # config principale puis config d'authentification, l'une après l'autre
```

`node e2e/prepare-db.cjs [<nom>.db] [--exiger-source]` (arguments dans n'importe quel ordre) : `<nom>.db` choisit la base
dans `e2e/.data` (défaut `e2e.db`) ; `--exiger-source` vérifie seulement `E2E_SOURCE_DB` sans rien copier ni effacer.

Premier usage : `npx playwright install chromium`. Rapport HTML : `npx playwright show-report`.

## Fonctionnement

- `playwright.config.ts` lance `node e2e/prepare-db.cjs && next dev --port <port>` : la base est recréée et migrée
  (`prisma migrate deploy`) AVANT le démarrage du serveur (le `webServer` démarre avant `globalSetup`).
- Un seul worker, pas de parallélisme : une seule base partagée. Utiliser `uniq()` pour des noms uniques.
- Les specs importent `test`, `expect` et les helpers de `e2e/support` (jamais `@playwright/test` directement) :
  le `test` étendu fait échouer toute spec qui produit une erreur console, une exception de page ou une réponse
  HTTP >= 500 (exceptions documentées en tête de `e2e/support/index.ts`).
- Helpers : `uniq`, `creerSite`, `attendreToast`, `etape`.

## Variables

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `E2E_PORT` | port du serveur de test | `3100` |
| `E2E_AUTH_PORT` | port du serveur de la config d'authentification (`playwright.auth.config.ts`) | `3150` |
| `E2E_SOURCE_DB` | base SQLite à copier (copie cohérente `.backup()`, WAL inclus) avant `migrate deploy` ; active `e2e/50-donnees-reelles.spec.ts` (voir « Lancer sur une copie de la vraie base ») ; ignorée par la config d'authentification | base vide |

## Garanties de neutralisation (`e2e/env.cjs`)

Le serveur de test reçoit un environnement explicite qui l'emporte sur tout `.env` du dépôt (une variable déjà
présente dans `process.env` n'est jamais écrasée par `@next/env` ni par dotenv) :

- `DATABASE_URL` = chemin absolu de `e2e/.data/e2e.db` ; `ENCRYPTION_KEY` factice aléatoire ; `AUTH_2FA=off` ;
  `DASHBOARD_PASSWORD` vide (pas d'authentification en dev) ; `APP_URL=http://localhost:<port>` ;
  `MC_SEO_SUPERVISOR_ENABLED=false`.
- Vides (service « non configuré ») : WhatsApp/Twilio, Serper, Google OAuth, GitHub (`GITHUB_TOKEN`, `GH_TOKEN`,
  `GITHUB_MERGE_TOKEN`), OpenRouter, Anthropic, DataForSEO, Search Console, Umami, `INGEST_TOKEN`, `AGENT_TOKEN`, YouTube.
- Le worker (`src/worker`) et les relais ne sont jamais lancés.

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
