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
- Vides (service « non configuré ») : WhatsApp/Twilio, Serper, Google OAuth, GitHub (`GH_TOKEN`, `GITHUB_MERGE_TOKEN` ;
  `GITHUB_TOKEN` est un jeton factice, voir « Faux GitHub local »), OpenRouter, Anthropic, DataForSEO, Search Console,
  Umami, `INGEST_TOKEN`, `AGENT_TOKEN`, YouTube.
- Le worker (`src/worker`) et les relais ne sont jamais lancés.
- `AUDIT_CHROMIUM_PATH` = exécutable Chromium de Playwright (`chromium.executablePath()`, passé par `playwright.config.ts`) :
  les rapports SEO produisent un vrai PDF, sans navigateur système ni réseau.

## Faux GitHub local (`e2e/support/fake-github.cjs`)

- 2e `webServer` de `playwright.config.ts`, lancé avant `next dev` : `node e2e/support/fake-github.cjs <port>`, à l'écoute
  sur `127.0.0.1` seulement. **Port = port de test + 1000** (`GITHUB_PORT` de `e2e/env.cjs`, ex. 3103 → 4103) : plusieurs
  lots peuvent tourner sur des ports différents sans collision. Prêt quand `GET /__pret` répond 200.
- Il ne sert que les routes du parcours « blog par mot-clé » (dépôt, ref, arbre, contenu de fichier) pour un seul dépôt,
  `bkourouma/immotopia_website_v2` ; tout autre dépôt ou route répond 404 JSON (et est journalisé).
- `GITHUB_API_URL=http://127.0.0.1:<port>` est donnée au serveur de test. `src/lib/seo/github-api-base.ts` ne l'accepte
  que pour une **boucle locale** (`127.0.0.1`, `localhost`, `[::1]`, sans identifiants, en http/https) et l'**ignore
  complètement en production** (`NODE_ENV=production` → toujours `https://api.github.com`). Le serveur e2e tourne sous
  `next dev` (`NODE_ENV=development`).
- `GITHUB_TOKEN` = jeton **factice** (`ghp_e2e_faux_jeton_local_uniquement`) : il ne vaut rien chez GitHub et ne peut
  partir que vers le faux GitHub local. `GH_TOKEN` et `GITHUB_MERGE_TOKEN` restent vides.

## Écritures directes dans la base de test

Quelques prérequis ne sont pas rejouables par l'interface ou l'API sans Internet ni worker. Ils sont écrits en SQL
(`better-sqlite3`) **uniquement dans `DB_FILE`** (`e2e/.data/e2e.db`, recréée à chaque lancement), jamais dans une autre base :

- `e2e/support/blog.ts` (`preparerSiteBlog`) : prérequis d'un blog par mot-clé. Dépôt relié et fait métier validé passent
  par l'API ; seul l'inventaire du site (un `SiteAudit` réussi et ses `AuditPage`) est écrit en SQL, un vrai audit
  explorant le site sur Internet.
- `e2e/support/alertes.ts` (`amorcerAlertes`) : alertes SEO (`SeoAlert`), créées en production par le seul moteur du
  worker. Mêmes clés de dédoublonnage et même format de détail que le moteur (`src/lib/seo/alerts/types.ts`).
