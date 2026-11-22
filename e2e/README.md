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
