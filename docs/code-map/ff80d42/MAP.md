# Carte du code : ff80d42

Référence : `HEAD`, commit `ff80d424c274932b87ae19ee8525b37f772b347f`.

Analyse statique des fichiers suivis : les secrets, la base locale, les fichiers non suivis et les services distants ne sont pas lus. Les lignes incluent commentaires et lignes vides. Les cycles incluent les imports de types. Un import non résolu vers le client Prisma généré est attendu dans cette archive sans génération.

| Indicateur | Nombre |
|---|---:|
| Fichiers suivis | 339 |
| Fichiers de code src/scripts hors tests | 240 |
| Lignes de code | 27086 |
| Fichiers de tests | 37 |
| Pages | 17 |
| Route Handlers | 63 |
| Méthodes HTTP explicites | 82 |
| Modèles Prisma | 24 |
| Migrations | 12 |
| Modules analysés par dependency-cruiser | 240 |
| Avertissements de cycles (types inclus) | 0 |

## Domaines

| Dossier | Fichiers | Lignes |
|---|---:|---:|
| scripts/collect-github.mjs | 1 | 381 |
| scripts/migrate-accounts-to-prod.mjs | 1 | 205 |
| scripts/relay-claude.mjs | 1 | 918 |
| scripts/relay-outbox.mjs | 1 | 193 |
| scripts/reset-2fa.ts | 1 | 11 |
| scripts/seed-demo.ts | 1 | 287 |
| scripts/seed-github-projects.ts | 1 | 54 |
| scripts/seed-youtube-demo.ts | 1 | 25 |
| scripts/sync-claude-sessions.mjs | 1 | 544 |
| src/app/accounts | 1 | 14 |
| src/app/alerts | 1 | 9 |
| src/app/api/accounts | 4 | 83 |
| src/app/api/agent | 5 | 102 |
| src/app/api/alerts | 3 | 78 |
| src/app/api/analytics | 8 | 219 |
| src/app/api/auth | 3 | 106 |
| src/app/api/cards | 2 | 32 |
| src/app/api/emails | 4 | 103 |
| src/app/api/ingest | 8 | 276 |
| src/app/api/oauth | 4 | 173 |
| src/app/api/projects | 4 | 70 |
| src/app/api/runs | 3 | 40 |
| src/app/api/sessions | 2 | 25 |
| src/app/api/stats | 1 | 8 |
| src/app/api/youtube | 11 | 163 |
| src/app/inbox | 1 | 28 |
| src/app/layout.tsx | 1 | 34 |
| src/app/login | 1 | 22 |
| src/app/manifest.ts | 1 | 22 |
| src/app/page.tsx | 1 | 49 |
| src/app/projects | 2 | 19 |
| src/app/pwa-icon | 1 | 30 |
| src/app/runs | 1 | 10 |
| src/app/sessions | 2 | 19 |
| src/app/setup | 1 | 15 |
| src/app/sites | 2 | 22 |
| src/app/youtube | 4 | 41 |
| src/components/accounts | 4 | 807 |
| src/components/alerts | 1 | 300 |
| src/components/app-shell.tsx | 1 | 138 |
| src/components/auth | 4 | 318 |
| src/components/dashboard | 5 | 397 |
| src/components/email | 9 | 1262 |
| src/components/projects | 6 | 1367 |
| src/components/providers.tsx | 1 | 28 |
| src/components/runs | 2 | 373 |
| src/components/sessions | 3 | 390 |
| src/components/sites | 11 | 2078 |
| src/components/ui | 18 | 1272 |
| src/components/youtube | 6 | 1828 |
| src/lib/agent | 3 | 134 |
| src/lib/alerts | 5 | 724 |
| src/lib/analytics-hooks.ts | 1 | 56 |
| src/lib/analytics.ts | 1 | 212 |
| src/lib/api-client.ts | 1 | 37 |
| src/lib/async.ts | 1 | 35 |
| src/lib/auth-config.ts | 1 | 90 |
| src/lib/auth-session.ts | 1 | 49 |
| src/lib/auth.ts | 1 | 44 |
| src/lib/claude-run-events.ts | 1 | 297 |
| src/lib/claude-runs.ts | 1 | 285 |
| src/lib/claude-session-state.ts | 1 | 68 |
| src/lib/claude-sessions.ts | 1 | 216 |
| src/lib/crypto.ts | 1 | 57 |
| src/lib/dashboard.ts | 1 | 51 |
| src/lib/db.ts | 1 | 24 |
| src/lib/digest.ts | 1 | 84 |
| src/lib/email | 15 | 2118 |
| src/lib/env.ts | 1 | 67 |
| src/lib/format.ts | 1 | 43 |
| src/lib/gsc.ts | 1 | 267 |
| src/lib/hooks.ts | 1 | 87 |
| src/lib/http.ts | 1 | 46 |
| src/lib/kanban-hooks.ts | 1 | 30 |
| src/lib/kanban.ts | 1 | 79 |
| src/lib/login-guard.ts | 1 | 58 |
| src/lib/navigate.ts | 1 | 8 |
| src/lib/presets.ts | 1 | 65 |
| src/lib/projects.ts | 1 | 270 |
| src/lib/repos.ts | 1 | 76 |
| src/lib/run-hooks.ts | 1 | 84 |
| src/lib/schemas.ts | 1 | 360 |
| src/lib/search.ts | 1 | 179 |
| src/lib/seo-audits.ts | 1 | 349 |
| src/lib/seo-hooks.ts | 1 | 49 |
| src/lib/seo-keywords.ts | 1 | 268 |
| src/lib/seo-markdown.ts | 1 | 358 |
| src/lib/seo.ts | 1 | 627 |
| src/lib/serp.ts | 1 | 261 |
| src/lib/serper.ts | 1 | 56 |
| src/lib/session-hooks.ts | 1 | 84 |
| src/lib/session.ts | 1 | 69 |
| src/lib/totp.ts | 1 | 84 |
| src/lib/ttl-cache.ts | 1 | 27 |
| src/lib/types.ts | 1 | 264 |
| src/lib/umami.ts | 1 | 226 |
| src/lib/utils.ts | 1 | 2 |
| src/lib/youtube | 8 | 2725 |
| src/lib/youtube-hooks.ts | 1 | 59 |
| src/proxy.ts | 1 | 63 |
| src/worker/index.ts | 1 | 227 |

## Points de couplage

| Fichier | Imports entrants |
|---|---:|
| src/lib/http.ts | 80 |
| src/lib/types.ts | 42 |
| src/lib/db.ts | 34 |
| src/components/ui/button.tsx | 31 |
| src/lib/schemas.ts | 31 |
| src/lib/utils.ts | 31 |
| src/lib/api-client.ts | 30 |
| src/lib/env.ts | 21 |
| src/lib/format.ts | 21 |
| src/components/ui/skeleton.tsx | 19 |
| src/lib/analytics.ts | 18 |
| src/lib/email/types.ts | 18 |
| src/components/ui/input.tsx | 17 |
| src/lib/auth.ts | 17 |
| src/lib/repos.ts | 16 |
| src/components/ui/label.tsx | 15 |
| src/lib/youtube/core.ts | 15 |
| src/lib/projects.ts | 13 |
| src/lib/search.ts | 13 |
| src/lib/email/accounts.ts | 12 |
| src/lib/hooks.ts | 12 |
| src/components/ui/native-select.tsx | 11 |
| src/lib/email/errors.ts | 10 |
| src/components/ui/dialog.tsx | 9 |
| src/components/ui/textarea.tsx | 9 |

## Routes

Les méthodes implicites HEAD/OPTIONS de Next.js ne sont pas comptées.

| URL | Type | Méthodes explicites | Fichier |
|---|---|---|---|
| /accounts | page | — | src/app/accounts/page.tsx |
| /alerts | page | — | src/app/alerts/page.tsx |
| /api/accounts/[id] | handler | PATCH, DELETE | src/app/api/accounts/[id]/route.ts |
| /api/accounts/[id]/sync | handler | POST | src/app/api/accounts/[id]/sync/route.ts |
| /api/accounts | handler | GET, POST | src/app/api/accounts/route.ts |
| /api/accounts/test | handler | POST | src/app/api/accounts/test/route.ts |
| /api/agent/cards/[id] | handler | PATCH | src/app/api/agent/cards/[id]/route.ts |
| /api/agent/projects/[ref]/cards | handler | POST | src/app/api/agent/projects/[ref]/cards/route.ts |
| /api/agent/projects/[ref] | handler | GET | src/app/api/agent/projects/[ref]/route.ts |
| /api/agent/projects | handler | GET, POST | src/app/api/agent/projects/route.ts |
| /api/agent/summary | handler | GET | src/app/api/agent/summary/route.ts |
| /api/alerts | handler | GET | src/app/api/alerts/route.ts |
| /api/alerts/settings | handler | PUT | src/app/api/alerts/settings/route.ts |
| /api/alerts/test | handler | POST | src/app/api/alerts/test/route.ts |
| /api/analytics/[id]/audits | handler | GET, POST | src/app/api/analytics/[id]/audits/route.ts |
| /api/analytics/[id]/keywords/[keywordId] | handler | PATCH | src/app/api/analytics/[id]/keywords/[keywordId]/route.ts |
| /api/analytics/[id]/keywords | handler | GET, POST | src/app/api/analytics/[id]/keywords/route.ts |
| /api/analytics/[id]/repo | handler | GET, PUT | src/app/api/analytics/[id]/repo/route.ts |
| /api/analytics/[id] | handler | GET | src/app/api/analytics/[id]/route.ts |
| /api/analytics/[id]/search/keyword | handler | GET | src/app/api/analytics/[id]/search/keyword/route.ts |
| /api/analytics/[id]/search | handler | GET | src/app/api/analytics/[id]/search/route.ts |
| /api/analytics | handler | GET | src/app/api/analytics/route.ts |
| /api/auth/2fa/begin | handler | POST | src/app/api/auth/2fa/begin/route.ts |
| /api/auth/2fa/confirm | handler | POST | src/app/api/auth/2fa/confirm/route.ts |
| /api/auth/login | handler | POST, DELETE | src/app/api/auth/login/route.ts |
| /api/cards/[id]/move | handler | POST | src/app/api/cards/[id]/move/route.ts |
| /api/cards/[id] | handler | PATCH, DELETE | src/app/api/cards/[id]/route.ts |
| /api/emails/[id]/attachments/[index] | handler | GET | src/app/api/emails/[id]/attachments/[index]/route.ts |
| /api/emails/[id]/reply | handler | POST | src/app/api/emails/[id]/reply/route.ts |
| /api/emails/[id] | handler | GET, PATCH | src/app/api/emails/[id]/route.ts |
| /api/emails | handler | GET | src/app/api/emails/route.ts |
| /api/ingest/openclaw | handler | POST | src/app/api/ingest/openclaw/route.ts |
| /api/ingest/outbox | handler | GET, POST | src/app/api/ingest/outbox/route.ts |
| /api/ingest/repos | handler | GET, POST | src/app/api/ingest/repos/route.ts |
| /api/ingest/runs/[id]/publication | handler | GET | src/app/api/ingest/runs/[id]/publication/route.ts |
| /api/ingest/runs/[id] | handler | POST | src/app/api/ingest/runs/[id]/route.ts |
| /api/ingest/runs/claim | handler | POST | src/app/api/ingest/runs/claim/route.ts |
| /api/ingest/sessions | handler | GET, POST | src/app/api/ingest/sessions/route.ts |
| /api/ingest/whatsapp | handler | POST | src/app/api/ingest/whatsapp/route.ts |
| /api/oauth/google/callback | handler | GET | src/app/api/oauth/google/callback/route.ts |
| /api/oauth/google/start | handler | GET | src/app/api/oauth/google/start/route.ts |
| /api/oauth/youtube/callback | handler | GET | src/app/api/oauth/youtube/callback/route.ts |
| /api/oauth/youtube/start | handler | GET | src/app/api/oauth/youtube/start/route.ts |
| /api/projects/[id]/cards | handler | POST | src/app/api/projects/[id]/cards/route.ts |
| /api/projects/[id] | handler | GET, PATCH, DELETE | src/app/api/projects/[id]/route.ts |
| /api/projects/[id]/runs | handler | GET, POST | src/app/api/projects/[id]/runs/route.ts |
| /api/projects | handler | GET, POST | src/app/api/projects/route.ts |
| /api/runs/[id]/markdown | handler | GET | src/app/api/runs/[id]/markdown/route.ts |
| /api/runs/[id] | handler | GET | src/app/api/runs/[id]/route.ts |
| /api/runs/[id]/stop | handler | POST | src/app/api/runs/[id]/stop/route.ts |
| /api/sessions/[id] | handler | GET | src/app/api/sessions/[id]/route.ts |
| /api/sessions | handler | GET | src/app/api/sessions/route.ts |
| /api/stats | handler | GET | src/app/api/stats/route.ts |
| /api/youtube/channels/[id]/breakdowns | handler | GET | src/app/api/youtube/channels/[id]/breakdowns/route.ts |
| /api/youtube/channels/[id]/comments | handler | GET | src/app/api/youtube/channels/[id]/comments/route.ts |
| /api/youtube/channels/[id] | handler | GET, DELETE | src/app/api/youtube/channels/[id]/route.ts |
| /api/youtube/channels/[id]/sync | handler | POST | src/app/api/youtube/channels/[id]/sync/route.ts |
| /api/youtube/competitors | handler | POST | src/app/api/youtube/competitors/route.ts |
| /api/youtube/ideas/[id]/kanban | handler | POST | src/app/api/youtube/ideas/[id]/kanban/route.ts |
| /api/youtube/ideas/[id] | handler | PATCH | src/app/api/youtube/ideas/[id]/route.ts |
| /api/youtube/ideas | handler | GET, POST | src/app/api/youtube/ideas/route.ts |
| /api/youtube | handler | GET | src/app/api/youtube/route.ts |
| /api/youtube/videos/[videoId]/localizations | handler | POST | src/app/api/youtube/videos/[videoId]/localizations/route.ts |
| /api/youtube/videos/[videoId] | handler | GET, PATCH | src/app/api/youtube/videos/[videoId]/route.ts |
| /inbox | page | — | src/app/inbox/page.tsx |
| /login | page | — | src/app/login/page.tsx |
| / | page | — | src/app/page.tsx |
| /projects/[id] | page | — | src/app/projects/[id]/page.tsx |
| /projects | page | — | src/app/projects/page.tsx |
| /pwa-icon/[size] | handler | GET | src/app/pwa-icon/[size]/route.tsx |
| /runs/[id] | page | — | src/app/runs/[id]/page.tsx |
| /sessions/[id] | page | — | src/app/sessions/[id]/page.tsx |
| /sessions | page | — | src/app/sessions/page.tsx |
| /setup/2fa | page | — | src/app/setup/2fa/page.tsx |
| /sites/[id] | page | — | src/app/sites/[id]/page.tsx |
| /sites | page | — | src/app/sites/page.tsx |
| /youtube/[id] | page | — | src/app/youtube/[id]/page.tsx |
| /youtube/ideas | page | — | src/app/youtube/ideas/page.tsx |
| /youtube | page | — | src/app/youtube/page.tsx |
| /youtube/videos/[videoId] | page | — | src/app/youtube/videos/[videoId]/page.tsx |

## Données

- Account
- Email
- OpenClawTask
- SystemHeartbeat
- WhatsAppMessage
- Project
- ProjectRepo
- Milestone
- ClaudeRun
- ClaudeRunEvent
- ClaudeSession
- ClaudeSessionEvent
- AlertSettings
- AlertLog
- AuthConfig
- YoutubeChannel
- YoutubeChannelDay
- YoutubeChannelSnapshot
- YoutubeVideo
- YoutubeVideoSnapshot
- YoutubeReachDay
- YoutubeIdea
- SeoKeyword
- SerpCheck

## Fichiers complémentaires

- `index.json` : inventaire exhaustif, exports publics, routes, modèles, migrations, noms des variables d'environnement.
- `dependencies.json` : graphe brut de dependency-cruiser, avec dépendances de types et avertissements.
- `domains.mmd` : graphe agrégé des dépendances les plus fréquentes entre dossiers (une vue filtrée, pas le flux d'exécution).
