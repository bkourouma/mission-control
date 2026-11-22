# Tests e2e (Playwright)

Vrai navigateur (Chromium), vrai serveur `next dev`, vraie base SQLite dédiée (`e2e/.data/e2e.db`).

## Lancer

```
npm run test:e2e          # tout
npm run test:e2e:ui       # mode interactif
npx playwright test e2e/00-fumee.spec.ts
```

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
| `E2E_SOURCE_DB` | base SQLite à copier (copie cohérente `.backup()`, WAL inclus) avant `migrate deploy` | base vide |

## Garanties de neutralisation (`e2e/env.cjs`)

Le serveur de test reçoit un environnement explicite qui l'emporte sur tout `.env` du dépôt (une variable déjà
présente dans `process.env` n'est jamais écrasée par `@next/env` ni par dotenv) :

- `DATABASE_URL` = chemin absolu de `e2e/.data/e2e.db` ; `ENCRYPTION_KEY` factice aléatoire ; `AUTH_2FA=off` ;
  `DASHBOARD_PASSWORD` vide (pas d'authentification en dev) ; `APP_URL=http://localhost:<port>` ;
  `MC_SEO_SUPERVISOR_ENABLED=false`.
- Vides (service « non configuré ») : WhatsApp/Twilio, Serper, Google OAuth, GitHub (`GITHUB_TOKEN`, `GH_TOKEN`,
  `GITHUB_MERGE_TOKEN`), OpenRouter, Anthropic, DataForSEO, Search Console, Umami, `INGEST_TOKEN`, `AGENT_TOKEN`, YouTube.
- Le worker (`src/worker`) et les relais ne sont jamais lancés.

## Authentification (`e2e-auth/`, config séparée)

Toutes les specs de `e2e/` tournent SANS mot de passe (mode développement). La connexion par mot de passe et la double
authentification se testent avec une config à part, `playwright.auth.config.ts`, sur un dashboard protégé :

```
npm run test:e2e:auth     # e2e-auth/ seulement
npm run test:e2e:tout     # config principale PUIS config d'authentification (jamais en même temps)
```

- Deux `next dev` ne peuvent pas tourner en même temps dans le même dossier : ne jamais lancer les deux configs ensemble.
- Port `E2E_AUTH_PORT` (défaut `3150`), base dédiée `e2e/.data/e2e-auth.db` recréée à chaque lancement
  (`node e2e/prepare-db.cjs e2e-auth.db`), jamais copiée depuis `E2E_SOURCE_DB` : la double authentification part d'un état vierge.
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
