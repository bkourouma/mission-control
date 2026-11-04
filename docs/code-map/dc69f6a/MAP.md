# Carte du code : dc69f6a

Référence : `origin/master`, commit `dc69f6a9ff80c5c5b65e91fe52444a4f8ba1e4bd`.

Analyse statique des fichiers suivis : les secrets, la base locale, les fichiers non suivis et les services distants ne sont pas lus. Les lignes incluent commentaires et lignes vides. Les cycles incluent les imports de types. Un import non résolu vers le client Prisma généré est attendu dans cette archive sans génération.

| Indicateur | Nombre |
|---|---:|
| Fichiers suivis | 2308 |
| Fichiers de code src/scripts hors tests | 1450 |
| Lignes de code | 189007 |
| Fichiers de tests | 748 |
| Pages | 58 |
| Route Handlers | 210 |
| Méthodes HTTP explicites | 288 |
| Modèles Prisma | 84 |
| Migrations | 29 |
| Modules analysés par dependency-cruiser | 1450 |
| Avertissements de cycles (types inclus) | 0 |

## Domaines

| Dossier | Fichiers | Lignes |
|---|---:|---:|
| scripts/collect-github.mjs | 1 | 381 |
| scripts/integration | 6 | 2231 |
| scripts/migrate-accounts-to-prod.mjs | 1 | 205 |
| scripts/relay | 12 | 2588 |
| scripts/relay-claude.mjs | 1 | 1472 |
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
| src/app/api/alerts | 3 | 81 |
| src/app/api/analytics | 9 | 254 |
| src/app/api/auth | 3 | 106 |
| src/app/api/cards | 2 | 32 |
| src/app/api/emails | 4 | 103 |
| src/app/api/ingest | 8 | 282 |
| src/app/api/oauth | 4 | 173 |
| src/app/api/projects | 4 | 74 |
| src/app/api/runs | 3 | 43 |
| src/app/api/seo | 169 | 5580 |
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
| src/app/runs | 1 | 23 |
| src/app/seo | 98 | 2901 |
| src/app/sessions | 2 | 19 |
| src/app/setup | 1 | 15 |
| src/app/sites | 2 | 25 |
| src/app/youtube | 4 | 41 |
| src/components/accounts | 4 | 807 |
| src/components/alerts | 1 | 324 |
| src/components/app-shell.tsx | 1 | 138 |
| src/components/auth | 4 | 318 |
| src/components/dashboard | 5 | 397 |
| src/components/email | 9 | 1262 |
| src/components/projects | 6 | 1367 |
| src/components/providers.tsx | 1 | 28 |
| src/components/runs | 2 | 374 |
| src/components/seo | 509 | 69645 |
| src/components/sessions | 3 | 390 |
| src/components/sites | 1 | 141 |
| src/components/ui | 18 | 1272 |
| src/components/youtube | 6 | 1828 |
| src/lib/agent | 3 | 134 |
| src/lib/alerts | 6 | 751 |
| src/lib/analytics-hooks.ts | 1 | 56 |
| src/lib/analytics.ts | 1 | 212 |
| src/lib/api-client.ts | 1 | 48 |
| src/lib/async.ts | 1 | 35 |
| src/lib/auth-config.ts | 1 | 90 |
| src/lib/auth-session.ts | 1 | 49 |
| src/lib/auth.ts | 1 | 44 |
| src/lib/claude-run-events.ts | 1 | 297 |
| src/lib/claude-runs.ts | 1 | 580 |
| src/lib/claude-session-state.ts | 1 | 68 |
| src/lib/claude-sessions.ts | 1 | 216 |
| src/lib/crypto.ts | 1 | 57 |
| src/lib/dashboard.ts | 1 | 51 |
| src/lib/dataforseo | 15 | 1781 |
| src/lib/db.ts | 1 | 33 |
| src/lib/digest.ts | 1 | 84 |
| src/lib/email | 15 | 2198 |
| src/lib/env.ts | 1 | 65 |
| src/lib/format.ts | 1 | 43 |
| src/lib/gsc.ts | 1 | 325 |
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
| src/lib/schemas.ts | 1 | 363 |
| src/lib/search.ts | 1 | 179 |
| src/lib/seo-audits.ts | 1 | 366 |
| src/lib/seo-autopilot.ts | 1 | 419 |
| src/lib/seo-hooks.ts | 1 | 61 |
| src/lib/seo-keywords.ts | 1 | 449 |
| src/lib/seo-markdown.ts | 1 | 359 |
| src/lib/seo.ts | 1 | 631 |
| src/lib/seo/actions | 11 | 2792 |
| src/lib/seo/ai | 7 | 1206 |
| src/lib/seo/ai-visibility | 14 | 2040 |
| src/lib/seo/alerts | 19 | 2856 |
| src/lib/seo/audit | 63 | 12544 |
| src/lib/seo/autopilote | 26 | 7900 |
| src/lib/seo/backlinks | 13 | 2298 |
| src/lib/seo/competitors-data.ts | 1 | 407 |
| src/lib/seo/competitors-gap.ts | 1 | 185 |
| src/lib/seo/competitors-labs.ts | 1 | 541 |
| src/lib/seo/competitors-rank.ts | 1 | 436 |
| src/lib/seo/competitors-schemas.ts | 1 | 86 |
| src/lib/seo/competitors-types.ts | 1 | 388 |
| src/lib/seo/dashboard-filter.ts | 1 | 42 |
| src/lib/seo/dashboard-health.ts | 1 | 109 |
| src/lib/seo/dashboard-logic.ts | 1 | 208 |
| src/lib/seo/dashboard-overview.ts | 1 | 220 |
| src/lib/seo/dashboard-types.ts | 1 | 179 |
| src/lib/seo/dashboard.ts | 1 | 152 |
| src/lib/seo/ga4-import.ts | 1 | 262 |
| src/lib/seo/ga4.ts | 1 | 184 |
| src/lib/seo/gsc-aggregates.ts | 1 | 67 |
| src/lib/seo/gsc-import.ts | 1 | 473 |
| src/lib/seo/gsc-queries-types.ts | 1 | 169 |
| src/lib/seo/gsc-queries.ts | 1 | 535 |
| src/lib/seo/keyword-import.ts | 1 | 177 |
| src/lib/seo/keyword-metrics.ts | 1 | 172 |
| src/lib/seo/keywords-research | 29 | 5173 |
| src/lib/seo/originality | 36 | 4062 |
| src/lib/seo/page-originality | 12 | 1220 |
| src/lib/seo/period.ts | 1 | 242 |
| src/lib/seo/purge.ts | 1 | 202 |
| src/lib/seo/rank-collect-logic.ts | 1 | 177 |
| src/lib/seo/rank-collect-testkit.ts | 1 | 201 |
| src/lib/seo/rank-collect.ts | 1 | 443 |
| src/lib/seo/rank-cost.ts | 1 | 114 |
| src/lib/seo/rank-ctr.ts | 1 | 31 |
| src/lib/seo/rank-demo-data.ts | 1 | 302 |
| src/lib/seo/rank-feature-holders.ts | 1 | 100 |
| src/lib/seo/rank-filters.ts | 1 | 241 |
| src/lib/seo/rank-keyword-admin.ts | 1 | 52 |
| src/lib/seo/rank-keywords-import.ts | 1 | 44 |
| src/lib/seo/rank-metrics-core.ts | 1 | 382 |
| src/lib/seo/rank-metrics-types.ts | 1 | 587 |
| src/lib/seo/rank-metrics.ts | 1 | 689 |
| src/lib/seo/rank-place.ts | 1 | 23 |
| src/lib/seo/rank-queries.ts | 1 | 560 |
| src/lib/seo/rank-retention.ts | 1 | 120 |
| src/lib/seo/rank-settings.ts | 1 | 80 |
| src/lib/seo/rank-share-of-voice.ts | 1 | 53 |
| src/lib/seo/rank-test-helpers.ts | 1 | 86 |
| src/lib/seo/rank-types.ts | 1 | 320 |
| src/lib/seo/reports | 34 | 5937 |
| src/lib/seo/safe-url.ts | 1 | 19 |
| src/lib/seo/scope-filter.ts | 1 | 192 |
| src/lib/seo/site-keywords.ts | 1 | 668 |
| src/lib/seo/sites-schemas.ts | 1 | 283 |
| src/lib/seo/sites-sources.ts | 1 | 57 |
| src/lib/seo/sites-types.ts | 1 | 171 |
| src/lib/seo/sites.ts | 1 | 452 |
| src/lib/seo/speed | 9 | 1641 |
| src/lib/seo/spend-summary-core.ts | 1 | 174 |
| src/lib/seo/spend-summary.ts | 1 | 75 |
| src/lib/seo/superviseur | 35 | 4963 |
| src/lib/seo/sync-liveness.ts | 1 | 60 |
| src/lib/seo/traffic-types.ts | 1 | 175 |
| src/lib/seo/traffic-umami.ts | 1 | 175 |
| src/lib/seo/traffic-url.ts | 1 | 96 |
| src/lib/seo/traffic.ts | 1 | 767 |
| src/lib/seo/types.ts | 1 | 94 |
| src/lib/seo/wordpress | 10 | 1892 |
| src/lib/seo/writing | 34 | 7025 |
| src/lib/serp.ts | 1 | 245 |
| src/lib/session-hooks.ts | 1 | 84 |
| src/lib/session.ts | 1 | 69 |
| src/lib/totp.ts | 1 | 84 |
| src/lib/ttl-cache.ts | 1 | 27 |
| src/lib/types.ts | 1 | 282 |
| src/lib/umami.ts | 1 | 226 |
| src/lib/utils.ts | 1 | 2 |
| src/lib/youtube | 8 | 2725 |
| src/lib/youtube-hooks.ts | 1 | 59 |
| src/proxy.ts | 1 | 64 |
| src/worker/index.ts | 1 | 603 |

## Points de couplage

| Fichier | Imports entrants |
|---|---:|
| src/lib/http.ts | 237 |
| src/lib/utils.ts | 205 |
| src/lib/db.ts | 195 |
| src/components/ui/button.tsx | 179 |
| src/components/ui/skeleton.tsx | 80 |
| src/components/seo/ui/format.ts | 73 |
| src/lib/api-client.ts | 72 |
| src/lib/seo/keywords-research/types.ts | 67 |
| src/components/ui/input.tsx | 64 |
| src/lib/seo/audit/types.ts | 64 |
| src/lib/seo/rank-types.ts | 64 |
| src/lib/seo/superviseur/types.ts | 64 |
| src/lib/seo/writing/types.ts | 64 |
| src/lib/seo/audit/score-route.ts | 62 |
| src/components/ui/native-select.tsx | 55 |
| src/lib/seo/reports/types.ts | 52 |
| src/lib/types.ts | 47 |
| src/components/ui/label.tsx | 45 |
| src/lib/seo/originality/types.ts | 45 |
| src/lib/seo/writing/route-kit.ts | 44 |
| src/lib/seo/autopilote/types.ts | 43 |
| src/components/seo/ui/index.ts | 41 |
| src/lib/seo/period.ts | 41 |
| src/lib/seo/types.ts | 41 |
| src/components/seo/ui/section-header.tsx | 38 |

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
| /api/analytics/[id]/autopilot | handler | GET, PUT | src/app/api/analytics/[id]/autopilot/route.ts |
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
| /api/seo/[siteId]/actions/idees/[ideaId] | handler | GET, PATCH | src/app/api/seo/[siteId]/actions/idees/[ideaId]/route.ts |
| /api/seo/[siteId]/actions/idees/[ideaId]/tache | handler | POST | src/app/api/seo/[siteId]/actions/idees/[ideaId]/tache/route.ts |
| /api/seo/[siteId]/actions/idees/actualiser | handler | POST | src/app/api/seo/[siteId]/actions/idees/actualiser/route.ts |
| /api/seo/[siteId]/actions/idees | handler | GET | src/app/api/seo/[siteId]/actions/idees/route.ts |
| /api/seo/[siteId]/actions/marqueurs | handler | GET | src/app/api/seo/[siteId]/actions/marqueurs/route.ts |
| /api/seo/[siteId]/actions/taches/[taskId] | handler | GET, PATCH, DELETE | src/app/api/seo/[siteId]/actions/taches/[taskId]/route.ts |
| /api/seo/[siteId]/actions/taches/depuis-alerte | handler | POST | src/app/api/seo/[siteId]/actions/taches/depuis-alerte/route.ts |
| /api/seo/[siteId]/actions/taches/depuis-audit | handler | POST | src/app/api/seo/[siteId]/actions/taches/depuis-audit/route.ts |
| /api/seo/[siteId]/actions/taches | handler | GET, POST | src/app/api/seo/[siteId]/actions/taches/route.ts |
| /api/seo/[siteId]/alertes/[alertId] | handler | PATCH | src/app/api/seo/[siteId]/alertes/[alertId]/route.ts |
| /api/seo/[siteId]/alertes/reglages | handler | GET, PUT | src/app/api/seo/[siteId]/alertes/reglages/route.ts |
| /api/seo/[siteId]/alertes/regles/[ruleId] | handler | PATCH, DELETE | src/app/api/seo/[siteId]/alertes/regles/[ruleId]/route.ts |
| /api/seo/[siteId]/alertes/regles | handler | GET, POST | src/app/api/seo/[siteId]/alertes/regles/route.ts |
| /api/seo/[siteId]/alertes | handler | GET | src/app/api/seo/[siteId]/alertes/route.ts |
| /api/seo/[siteId]/audit/checks/[checkId] | handler | PATCH | src/app/api/seo/[siteId]/audit/checks/[checkId]/route.ts |
| /api/seo/[siteId]/audit/checks | handler | GET | src/app/api/seo/[siteId]/audit/checks/route.ts |
| /api/seo/[siteId]/audit/compare/evolution | handler | GET | src/app/api/seo/[siteId]/audit/compare/evolution/route.ts |
| /api/seo/[siteId]/audit/compare/historique | handler | GET | src/app/api/seo/[siteId]/audit/compare/historique/route.ts |
| /api/seo/[siteId]/audit/compare/pages | handler | GET | src/app/api/seo/[siteId]/audit/compare/pages/route.ts |
| /api/seo/[siteId]/audit/compare/problemes | handler | GET | src/app/api/seo/[siteId]/audit/compare/problemes/route.ts |
| /api/seo/[siteId]/audit/compare | handler | GET | src/app/api/seo/[siteId]/audit/compare/route.ts |
| /api/seo/[siteId]/audit/custom-checks/[checkId] | handler | GET, PATCH, DELETE | src/app/api/seo/[siteId]/audit/custom-checks/[checkId]/route.ts |
| /api/seo/[siteId]/audit/custom-checks/apercu | handler | POST | src/app/api/seo/[siteId]/audit/custom-checks/apercu/route.ts |
| /api/seo/[siteId]/audit/custom-checks | handler | GET, POST | src/app/api/seo/[siteId]/audit/custom-checks/route.ts |
| /api/seo/[siteId]/audit/donnees-structurees/export | handler | GET | src/app/api/seo/[siteId]/audit/donnees-structurees/export/route.ts |
| /api/seo/[siteId]/audit/donnees-structurees/page | handler | GET | src/app/api/seo/[siteId]/audit/donnees-structurees/page/route.ts |
| /api/seo/[siteId]/audit/donnees-structurees/problemes | handler | GET | src/app/api/seo/[siteId]/audit/donnees-structurees/problemes/route.ts |
| /api/seo/[siteId]/audit/donnees-structurees | handler | GET | src/app/api/seo/[siteId]/audit/donnees-structurees/route.ts |
| /api/seo/[siteId]/audit/export/pages-controle | handler | GET | src/app/api/seo/[siteId]/audit/export/pages-controle/route.ts |
| /api/seo/[siteId]/audit/export/pages | handler | GET, POST | src/app/api/seo/[siteId]/audit/export/pages/route.ts |
| /api/seo/[siteId]/audit/export/problemes | handler | GET | src/app/api/seo/[siteId]/audit/export/problemes/route.ts |
| /api/seo/[siteId]/audit/issues/pages | handler | GET | src/app/api/seo/[siteId]/audit/issues/pages/route.ts |
| /api/seo/[siteId]/audit/issues/rapports | handler | GET | src/app/api/seo/[siteId]/audit/issues/rapports/route.ts |
| /api/seo/[siteId]/audit/issues/repartitions | handler | GET | src/app/api/seo/[siteId]/audit/issues/repartitions/route.ts |
| /api/seo/[siteId]/audit/issues | handler | GET | src/app/api/seo/[siteId]/audit/issues/route.ts |
| /api/seo/[siteId]/audit/issues/top | handler | GET | src/app/api/seo/[siteId]/audit/issues/top/route.ts |
| /api/seo/[siteId]/audit/pages/colonnes | handler | GET | src/app/api/seo/[siteId]/audit/pages/colonnes/route.ts |
| /api/seo/[siteId]/audit/pages | handler | GET, POST | src/app/api/seo/[siteId]/audit/pages/route.ts |
| /api/seo/[siteId]/audit/recalcul | handler | GET | src/app/api/seo/[siteId]/audit/recalcul/route.ts |
| /api/seo/[siteId]/audit/runs/[runId]/cancel | handler | POST | src/app/api/seo/[siteId]/audit/runs/[runId]/cancel/route.ts |
| /api/seo/[siteId]/audit/runs/[runId] | handler | GET | src/app/api/seo/[siteId]/audit/runs/[runId]/route.ts |
| /api/seo/[siteId]/audit/runs | handler | GET, POST | src/app/api/seo/[siteId]/audit/runs/route.ts |
| /api/seo/[siteId]/audit/settings | handler | GET, PATCH | src/app/api/seo/[siteId]/audit/settings/route.ts |
| /api/seo/[siteId]/audit/speed/mesure | handler | POST | src/app/api/seo/[siteId]/audit/speed/mesure/route.ts |
| /api/seo/[siteId]/audit/speed/page | handler | GET | src/app/api/seo/[siteId]/audit/speed/page/route.ts |
| /api/seo/[siteId]/audit/speed | handler | GET | src/app/api/seo/[siteId]/audit/speed/route.ts |
| /api/seo/[siteId]/autopilote/politique | handler | GET, PUT | src/app/api/seo/[siteId]/autopilote/politique/route.ts |
| /api/seo/[siteId]/autopilote/politique/suspension | handler | POST | src/app/api/seo/[siteId]/autopilote/politique/suspension/route.ts |
| /api/seo/[siteId]/autopilote/rapports/[weekKey] | handler | GET | src/app/api/seo/[siteId]/autopilote/rapports/[weekKey]/route.ts |
| /api/seo/[siteId]/autopilote/rapports | handler | GET | src/app/api/seo/[siteId]/autopilote/rapports/route.ts |
| /api/seo/[siteId]/backlinks/concurrents | handler | GET, POST | src/app/api/seo/[siteId]/backlinks/concurrents/route.ts |
| /api/seo/[siteId]/backlinks/domaines | handler | GET | src/app/api/seo/[siteId]/backlinks/domaines/route.ts |
| /api/seo/[siteId]/backlinks/ecarts | handler | GET | src/app/api/seo/[siteId]/backlinks/ecarts/route.ts |
| /api/seo/[siteId]/backlinks/export | handler | GET | src/app/api/seo/[siteId]/backlinks/export/route.ts |
| /api/seo/[siteId]/backlinks/liens | handler | GET | src/app/api/seo/[siteId]/backlinks/liens/route.ts |
| /api/seo/[siteId]/backlinks/releve | handler | POST | src/app/api/seo/[siteId]/backlinks/releve/route.ts |
| /api/seo/[siteId]/backlinks | handler | GET | src/app/api/seo/[siteId]/backlinks/route.ts |
| /api/seo/[siteId]/concurrents/domaine | handler | GET, POST | src/app/api/seo/[siteId]/concurrents/domaine/route.ts |
| /api/seo/[siteId]/concurrents/ecart | handler | GET, POST | src/app/api/seo/[siteId]/concurrents/ecart/route.ts |
| /api/seo/[siteId]/ia | handler | GET, PATCH | src/app/api/seo/[siteId]/ia/route.ts |
| /api/seo/[siteId]/mots-cles/[keywordId] | handler | PATCH, DELETE | src/app/api/seo/[siteId]/mots-cles/[keywordId]/route.ts |
| /api/seo/[siteId]/mots-cles/collecte | handler | GET | src/app/api/seo/[siteId]/mots-cles/collecte/route.ts |
| /api/seo/[siteId]/mots-cles/envoi | handler | POST | src/app/api/seo/[siteId]/mots-cles/envoi/route.ts |
| /api/seo/[siteId]/mots-cles/export | handler | GET, POST | src/app/api/seo/[siteId]/mots-cles/export/route.ts |
| /api/seo/[siteId]/mots-cles/import-search-console | handler | POST | src/app/api/seo/[siteId]/mots-cles/import-search-console/route.ts |
| /api/seo/[siteId]/mots-cles/import | handler | POST | src/app/api/seo/[siteId]/mots-cles/import/route.ts |
| /api/seo/[siteId]/mots-cles/listes/[listId]/elements/[itemId] | handler | PATCH, DELETE | src/app/api/seo/[siteId]/mots-cles/listes/[listId]/elements/[itemId]/route.ts |
| /api/seo/[siteId]/mots-cles/listes/[listId]/elements | handler | POST, DELETE | src/app/api/seo/[siteId]/mots-cles/listes/[listId]/elements/route.ts |
| /api/seo/[siteId]/mots-cles/listes/[listId] | handler | GET, PATCH, DELETE | src/app/api/seo/[siteId]/mots-cles/listes/[listId]/route.ts |
| /api/seo/[siteId]/mots-cles/listes | handler | GET, POST | src/app/api/seo/[siteId]/mots-cles/listes/route.ts |
| /api/seo/[siteId]/mots-cles/rattacher | handler | POST | src/app/api/seo/[siteId]/mots-cles/rattacher/route.ts |
| /api/seo/[siteId]/mots-cles/recherche/fiche | handler | GET, POST | src/app/api/seo/[siteId]/mots-cles/recherche/fiche/route.ts |
| /api/seo/[siteId]/mots-cles/recherche/idees | handler | GET, POST | src/app/api/seo/[siteId]/mots-cles/recherche/idees/route.ts |
| /api/seo/[siteId]/mots-cles/recherche/serp | handler | GET, POST | src/app/api/seo/[siteId]/mots-cles/recherche/serp/route.ts |
| /api/seo/[siteId]/mots-cles | handler | GET, POST | src/app/api/seo/[siteId]/mots-cles/route.ts |
| /api/seo/[siteId]/mots-cles/strategie/[strategyId] | handler | GET | src/app/api/seo/[siteId]/mots-cles/strategie/[strategyId]/route.ts |
| /api/seo/[siteId]/mots-cles/strategie | handler | GET, POST | src/app/api/seo/[siteId]/mots-cles/strategie/route.ts |
| /api/seo/[siteId]/originalite-pages/[scanId]/annuler | handler | POST | src/app/api/seo/[siteId]/originalite-pages/[scanId]/annuler/route.ts |
| /api/seo/[siteId]/originalite-pages/[scanId] | handler | GET | src/app/api/seo/[siteId]/originalite-pages/[scanId]/route.ts |
| /api/seo/[siteId]/originalite-pages | handler | GET, POST | src/app/api/seo/[siteId]/originalite-pages/route.ts |
| /api/seo/[siteId]/rapports/[reportId]/apercu | handler | GET | src/app/api/seo/[siteId]/rapports/[reportId]/apercu/route.ts |
| /api/seo/[siteId]/rapports/[reportId] | handler | GET, PATCH, DELETE | src/app/api/seo/[siteId]/rapports/[reportId]/route.ts |
| /api/seo/[siteId]/rapports/[reportId]/runs/[runId]/envoi | handler | POST | src/app/api/seo/[siteId]/rapports/[reportId]/runs/[runId]/envoi/route.ts |
| /api/seo/[siteId]/rapports/[reportId]/runs/[runId]/pdf | handler | GET | src/app/api/seo/[siteId]/rapports/[reportId]/runs/[runId]/pdf/route.ts |
| /api/seo/[siteId]/rapports/[reportId]/runs/[runId] | handler | GET, PATCH | src/app/api/seo/[siteId]/rapports/[reportId]/runs/[runId]/route.ts |
| /api/seo/[siteId]/rapports/[reportId]/runs | handler | GET, POST | src/app/api/seo/[siteId]/rapports/[reportId]/runs/route.ts |
| /api/seo/[siteId]/rapports | handler | GET, POST | src/app/api/seo/[siteId]/rapports/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/brief | handler | POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/brief/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/commande | handler | POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/commande/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/export | handler | GET | src/app/api/seo/[siteId]/redaction/documents/[docId]/export/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/generer | handler | POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/generer/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/originalite/devis | handler | GET | src/app/api/seo/[siteId]/redaction/documents/[docId]/originalite/devis/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/originalite/rapport-pdf | handler | GET | src/app/api/seo/[siteId]/redaction/documents/[docId]/originalite/rapport-pdf/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/originalite/reecriture/devis | handler | POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/originalite/reecriture/devis/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/originalite/reecriture | handler | POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/originalite/reecriture/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/originalite | handler | GET, POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/originalite/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/publier | handler | GET, POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/publier/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId] | handler | GET, PATCH, DELETE | src/app/api/seo/[siteId]/redaction/documents/[docId]/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/versions/[versionId]/restaurer | handler | POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/versions/[versionId]/restaurer/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/versions/[versionId] | handler | GET | src/app/api/seo/[siteId]/redaction/documents/[docId]/versions/[versionId]/route.ts |
| /api/seo/[siteId]/redaction/documents/[docId]/versions | handler | GET, POST | src/app/api/seo/[siteId]/redaction/documents/[docId]/versions/route.ts |
| /api/seo/[siteId]/redaction/documents | handler | GET, POST | src/app/api/seo/[siteId]/redaction/documents/route.ts |
| /api/seo/[siteId]/redaction/fiche-site | handler | GET, PUT | src/app/api/seo/[siteId]/redaction/fiche-site/route.ts |
| /api/seo/[siteId]/redaction/optimiser | handler | POST | src/app/api/seo/[siteId]/redaction/optimiser/route.ts |
| /api/seo/[siteId]/redaction/titres | handler | POST | src/app/api/seo/[siteId]/redaction/titres/route.ts |
| /api/seo/[siteId]/search-console/sync | handler | POST, GET | src/app/api/seo/[siteId]/search-console/sync/route.ts |
| /api/seo/[siteId]/trafic | handler | GET | src/app/api/seo/[siteId]/trafic/route.ts |
| /api/seo/[siteId]/trafic/umami | handler | GET | src/app/api/seo/[siteId]/trafic/umami/route.ts |
| /api/seo/[siteId]/visibilite-ia/devis | handler | GET | src/app/api/seo/[siteId]/visibilite-ia/devis/route.ts |
| /api/seo/[siteId]/visibilite-ia/export | handler | GET | src/app/api/seo/[siteId]/visibilite-ia/export/route.ts |
| /api/seo/[siteId]/visibilite-ia/invites/[promptId] | handler | PATCH, DELETE | src/app/api/seo/[siteId]/visibilite-ia/invites/[promptId]/route.ts |
| /api/seo/[siteId]/visibilite-ia/invites/import | handler | POST | src/app/api/seo/[siteId]/visibilite-ia/invites/import/route.ts |
| /api/seo/[siteId]/visibilite-ia/invites | handler | GET, POST | src/app/api/seo/[siteId]/visibilite-ia/invites/route.ts |
| /api/seo/[siteId]/visibilite-ia/releves/[runId]/annuler | handler | POST | src/app/api/seo/[siteId]/visibilite-ia/releves/[runId]/annuler/route.ts |
| /api/seo/[siteId]/visibilite-ia/releves/[runId] | handler | GET | src/app/api/seo/[siteId]/visibilite-ia/releves/[runId]/route.ts |
| /api/seo/[siteId]/visibilite-ia/releves | handler | POST | src/app/api/seo/[siteId]/visibilite-ia/releves/route.ts |
| /api/seo/[siteId]/visibilite-ia/reponses/[resultId] | handler | GET | src/app/api/seo/[siteId]/visibilite-ia/reponses/[resultId]/route.ts |
| /api/seo/[siteId]/visibilite-ia | handler | GET | src/app/api/seo/[siteId]/visibilite-ia/route.ts |
| /api/seo/[siteId]/wordpress | handler | GET, PUT, DELETE | src/app/api/seo/[siteId]/wordpress/route.ts |
| /api/seo/[siteId]/wordpress/terms | handler | GET | src/app/api/seo/[siteId]/wordpress/terms/route.ts |
| /api/seo/[siteId]/wordpress/test | handler | POST | src/app/api/seo/[siteId]/wordpress/test/route.ts |
| /api/seo/autopilote/evenements | handler | GET | src/app/api/seo/autopilote/evenements/route.ts |
| /api/seo/autopilote/politique | handler | GET, PUT | src/app/api/seo/autopilote/politique/route.ts |
| /api/seo/branding/logo | handler | GET | src/app/api/seo/branding/logo/route.ts |
| /api/seo/branding | handler | GET, PUT | src/app/api/seo/branding/route.ts |
| /api/seo/mots-cles-orphelins | handler | GET | src/app/api/seo/mots-cles-orphelins/route.ts |
| /api/seo/sites/[siteId]/archive | handler | POST | src/app/api/seo/sites/[siteId]/archive/route.ts |
| /api/seo/sites/[siteId]/concurrents/[competitorId] | handler | DELETE | src/app/api/seo/sites/[siteId]/concurrents/[competitorId]/route.ts |
| /api/seo/sites/[siteId]/concurrents | handler | GET, POST | src/app/api/seo/sites/[siteId]/concurrents/route.ts |
| /api/seo/sites/[siteId] | handler | GET, PATCH, DELETE | src/app/api/seo/sites/[siteId]/route.ts |
| /api/seo/sites/folders/[folderId] | handler | PATCH, DELETE | src/app/api/seo/sites/folders/[folderId]/route.ts |
| /api/seo/sites/folders/ordre | handler | PUT | src/app/api/seo/sites/folders/ordre/route.ts |
| /api/seo/sites/folders | handler | GET, POST | src/app/api/seo/sites/folders/route.ts |
| /api/seo/sites/gsc-properties | handler | GET | src/app/api/seo/sites/gsc-properties/route.ts |
| /api/seo/sites/import-umami | handler | POST | src/app/api/seo/sites/import-umami/route.ts |
| /api/seo/sites | handler | GET, POST | src/app/api/seo/sites/route.ts |
| /api/seo/sites/umami-websites | handler | GET | src/app/api/seo/sites/umami-websites/route.ts |
| /api/seo/superviseur/passage | handler | GET, POST | src/app/api/seo/superviseur/passage/route.ts |
| /api/seo/superviseur/pr-status | handler | POST | src/app/api/seo/superviseur/pr-status/route.ts |
| /api/seo/superviseur/recommandations/[id]/appliquer | handler | POST | src/app/api/seo/superviseur/recommandations/[id]/appliquer/route.ts |
| /api/seo/superviseur/recommandations/[id]/fait | handler | POST | src/app/api/seo/superviseur/recommandations/[id]/fait/route.ts |
| /api/seo/superviseur/recommandations/[id]/journal | handler | GET | src/app/api/seo/superviseur/recommandations/[id]/journal/route.ts |
| /api/seo/superviseur/recommandations/[id]/rejeter | handler | POST | src/app/api/seo/superviseur/recommandations/[id]/rejeter/route.ts |
| /api/seo/superviseur/recommandations/[id] | handler | GET | src/app/api/seo/superviseur/recommandations/[id]/route.ts |
| /api/seo/superviseur/recommandations/[id]/rouvrir | handler | POST | src/app/api/seo/superviseur/recommandations/[id]/rouvrir/route.ts |
| /api/seo/superviseur/recommandations | handler | GET | src/app/api/seo/superviseur/recommandations/route.ts |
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
| /seo/[siteId]/actions | page | — | src/app/seo/[siteId]/actions/page.tsx |
| /seo/[siteId]/agent | page | — | src/app/seo/[siteId]/agent/page.tsx |
| /seo/[siteId]/alertes | page | — | src/app/seo/[siteId]/alertes/page.tsx |
| /seo/[siteId]/audit/comparaison | page | — | src/app/seo/[siteId]/audit/comparaison/page.tsx |
| /seo/[siteId]/audit/donnees-structurees | page | — | src/app/seo/[siteId]/audit/donnees-structurees/page.tsx |
| /seo/[siteId]/audit | page | — | src/app/seo/[siteId]/audit/page.tsx |
| /seo/[siteId]/audit/pages | page | — | src/app/seo/[siteId]/audit/pages/page.tsx |
| /seo/[siteId]/audit/problemes | page | — | src/app/seo/[siteId]/audit/problemes/page.tsx |
| /seo/[siteId]/audit/rapports | page | — | src/app/seo/[siteId]/audit/rapports/page.tsx |
| /seo/[siteId]/audit/synthese | page | — | src/app/seo/[siteId]/audit/synthese/page.tsx |
| /seo/[siteId]/audit/vitesse | page | — | src/app/seo/[siteId]/audit/vitesse/page.tsx |
| /seo/[siteId]/autopilote | page | — | src/app/seo/[siteId]/autopilote/page.tsx |
| /seo/[siteId]/backlinks | page | — | src/app/seo/[siteId]/backlinks/page.tsx |
| /seo/[siteId]/concurrents | page | — | src/app/seo/[siteId]/concurrents/page.tsx |
| /seo/[siteId]/mots-cles/idees | page | — | src/app/seo/[siteId]/mots-cles/idees/page.tsx |
| /seo/[siteId]/mots-cles/listes | page | — | src/app/seo/[siteId]/mots-cles/listes/page.tsx |
| /seo/[siteId]/mots-cles | page | — | src/app/seo/[siteId]/mots-cles/page.tsx |
| /seo/[siteId]/mots-cles/strategie | page | — | src/app/seo/[siteId]/mots-cles/strategie/page.tsx |
| /seo/[siteId]/originalite | page | — | src/app/seo/[siteId]/originalite/page.tsx |
| /seo/[siteId] | page | — | src/app/seo/[siteId]/page.tsx |
| /seo/[siteId]/parametres | page | — | src/app/seo/[siteId]/parametres/page.tsx |
| /seo/[siteId]/positions/cannibalisation | page | — | src/app/seo/[siteId]/positions/cannibalisation/page.tsx |
| /seo/[siteId]/positions/elements-serp | page | — | src/app/seo/[siteId]/positions/elements-serp/page.tsx |
| /seo/[siteId]/positions | page | — | src/app/seo/[siteId]/positions/page.tsx |
| /seo/[siteId]/positions/pages | page | — | src/app/seo/[siteId]/positions/pages/page.tsx |
| /seo/[siteId]/positions/vue-ensemble | page | — | src/app/seo/[siteId]/positions/vue-ensemble/page.tsx |
| /seo/[siteId]/rapports/[reportId] | page | — | src/app/seo/[siteId]/rapports/[reportId]/page.tsx |
| /seo/[siteId]/rapports | page | — | src/app/seo/[siteId]/rapports/page.tsx |
| /seo/[siteId]/redaction/[docId] | page | — | src/app/seo/[siteId]/redaction/[docId]/page.tsx |
| /seo/[siteId]/redaction/fiche-site | page | — | src/app/seo/[siteId]/redaction/fiche-site/page.tsx |
| /seo/[siteId]/redaction/optimiser | page | — | src/app/seo/[siteId]/redaction/optimiser/page.tsx |
| /seo/[siteId]/redaction | page | — | src/app/seo/[siteId]/redaction/page.tsx |
| /seo/[siteId]/search-console | page | — | src/app/seo/[siteId]/search-console/page.tsx |
| /seo/[siteId]/trafic | page | — | src/app/seo/[siteId]/trafic/page.tsx |
| /seo/[siteId]/visibilite-ia | page | — | src/app/seo/[siteId]/visibilite-ia/page.tsx |
| /seo/autopilote | page | — | src/app/seo/autopilote/page.tsx |
| /seo/autopilote/reglages | page | — | src/app/seo/autopilote/reglages/page.tsx |
| /seo/dossiers | page | — | src/app/seo/dossiers/page.tsx |
| /seo/nouveau | page | — | src/app/seo/nouveau/page.tsx |
| /seo | page | — | src/app/seo/page.tsx |
| /seo/superviseur | page | — | src/app/seo/superviseur/page.tsx |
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
- SeoRankCheck
- SeoKeywordMetric
- DataForSeoSpend
- SeoLabsCache
- SiteFolder
- Site
- SiteCompetitor
- GscRow
- GscQueryDay
- GscPageDay
- GscCountryDay
- GscDay
- Ga4DailyPage
- SeoSyncRun
- SiteAuditSettings
- SiteAudit
- AuditPage
- AuditLink
- AuditIssue
- SiteCheckOverride
- SiteCustomCheck
- PageSpeedMeasure
- SeoKeywordList
- SeoKeywordListItem
- SeoContentStrategy
- SeoWritingProfile
- SeoWritingDocument
- SeoOriginalityRun
- SeoWritingVersion
- SeoAiSpend
- SeoAiSettings
- SeoAlert
- SeoAlertRule
- SeoSiteAlertSettings
- SeoPageProbe
- SeoIdea
- SeoTask
- SeoReport
- SeoReportRun
- SeoBranding
- SeoAutopilot
- SeoRecommendation
- SeoActionRun
- SeoSupervisorPass
- AutopilotPolicy
- AutopilotSitePolicy
- AutopilotSiteState
- AutopilotRecState
- AutopilotEvent
- AutopilotStatusReport
- AuditStructuredIssue
- SeoBacklinkSnapshot
- SeoBacklink
- SeoReferringDomain
- SeoAiPrompt
- SeoAiVisibilityRun
- SeoAiVisibilityResult
- SeoWordPressConnection
- SeoPageOriginalityScan
- SeoPageOriginality

## Fichiers complémentaires

- `index.json` : inventaire exhaustif, exports publics, routes, modèles, migrations, noms des variables d'environnement.
- `dependencies.json` : graphe brut de dependency-cruiser, avec dépendances de types et avertissements.
- `domains.mmd` : graphe agrégé des dépendances les plus fréquentes entre dossiers (une vue filtrée, pas le flux d'exécution).
