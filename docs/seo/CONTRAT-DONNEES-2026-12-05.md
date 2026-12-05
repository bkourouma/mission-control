# Contrat de données du chantier « seo-rivaliser » (lot 0, 5 décembre 2026)

Ce document décrit **tout** ce que la migration `prisma/migrations/20261205090000_seo_rivaliser_fondations` ajoute à la base,
lot par lot. Les lots 1 à 7 lisent ce contrat et s'y tiennent.

## Règles pour les lots 1 à 7

1. **Ne touchez pas à `prisma/`** : ni `schema.prisma`, ni `migrations/`, ni `prisma.config.ts`. Une seule migration est prévue pour
   tout le chantier, elle est déjà écrite. Une seconde migration écrite en parallèle par un lot entrerait en conflit avec les autres
   et partirait en production sans relecture commune (la fusion sur `master` déploie automatiquement, base réelle comprise).
2. **Un champ manque, un type ne convient pas, une valeur autorisée est à ajouter : demandez au superviseur** avant de coder un
   contournement. Ne stockez pas une donnée « en attendant » dans un champ prévu pour autre chose, ni dans un JSON fourre-tout.
3. Les valeurs énumérées sont stockées **en texte** (comme le reste du module SEO) : la liste fermée des valeurs autorisées vit dans
   le code du lot (constante `as const` + validation zod à l'entrée). Écrivez exactement les valeurs listées ici (casse comprise).
4. Dates « jour » : texte `AAAA-MM-JJ` ; mois : texte `AAAA-MM` ; horodatages : `DateTime` Prisma.
5. Tout champ ajouté à une table existante est **facultatif** (`null` = « pas encore mesuré / non renseigné ») ou a une valeur par
   défaut. Le code doit lire `null` sans planter : les lignes antérieures au chantier n'ont pas ces valeurs.
6. Les colonnes JSON sont du texte : `JSON.parse` toujours protégé (une valeur illisible = valeur vide, jamais une exception).
7. Après `git pull` de cette base : `npx prisma generate` (le client est dans `src/generated/prisma`, non versionné).

### Suppression d'un site, purge Search Console

- Toutes les nouvelles tables rattachées à un site ont une clé étrangère vers `Site` en **cascade** : `deleteSite`
  (`src/lib/seo/sites.ts`) les vide sans code supplémentaire. Les deux plus volumineuses (`SeoBotVisitDay`, `SeoWebVitalDay`)
  sont d'abord vidées **par lots** (`SITE_BATCH_TABLES`), comme les données d'audit.
- `SeoCtrCurve` est calculée sur Search Console : elle est vidée avec les données Search Console quand la propriété du site change
  (`PURGE_TABLES.GSC` dans `src/lib/seo/purge.ts`). Le lot 2 doit la recalculer ensuite.
- Une annotation sans site (`SeoChartAnnotation.siteId = null`) n'est jamais supprimée avec un site.

---

## Lot 1 — Audit

### `AuditPage` (colonnes ajoutées, toutes facultatives)

| Champ | Type | Contenu |
|---|---|---|
| `simhash` | `String?` | Empreinte de quasi-doublon, 64 bits en **hexadécimal minuscule, 16 caractères** (zéros à gauche conservés). |
| `securityHeaders` | `String?` | JSON compact `{"hsts":bool,"csp":bool,"xContentTypeOptions":bool,"xFrameOptions":bool,"referrerPolicy":bool}` (en-tête présent ou non). |
| `imagesLegacyFormat` | `Int?` | Nombre d'images ni WebP, ni AVIF, ni SVG. |
| `imagesWithoutSize` | `Int?` | Nombre d'images sans attributs `width` et `height` (nom demandé : `imagesMissingDimensions`). |

`null` = page explorée avant ces mesures (ou page non HTML). Aucun index n'est ajouté (la comparaison de simhash se fait en mémoire,
audit par audit).

`AuditPageData` (`src/lib/seo/audit/types.ts`) porte ces quatre champs, facultatifs (`securityHeaders` y est un objet
`SecurityHeadersFacts`, encodé en JSON compact dans la colonne). `encodeAuditPage` (`checks-logic-codec.ts`) les accepte
comme facultatifs (type `RivaliserPageColumns`).

### `SiteAudit` (colonne ajoutée)

| Champ | Type | Contenu |
|---|---|---|
| `optimizationScore` | `Float?` | Score 0-100 qui compte aussi les avertissements, à côté de `healthScore` (inchangé). `null` = audit antérieur. |

---

## Lot 2 — Positions et mots-clés

### `SeoChartAnnotation` (nouvelle table) — annotations des courbes

| Champ | Type | Contenu |
|---|---|---|
| `id` | `String` (cuid) | |
| `siteId` | `String?` → `Site` (cascade) | `null` = annotation valable pour **tous** les sites. |
| `date` | `String` | `AAAA-MM-JJ`. |
| `type` | `String` | `deploy` \| `google_update` \| `content` \| `manual` |
| `label` | `String` | Libellé court affiché sur la courbe. |
| `url` | `String?` | Lien utile (annonce, PR, page). |
| `source` | `String`, défaut `"manual"` | `manual` \| `autopilot` |
| `createdAt` | `DateTime`, défaut maintenant | |

Index : `(siteId, date)`. Pour lire les annotations d'un site : `where: { OR: [{ siteId }, { siteId: null }], date: { gte, lte } }`.

### `SeoPaaQuestion` (nouvelle table) — « Autres questions posées »

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade) | |
| `keywordId` | `String?` → `SeoKeyword` (**SetNull**) | Mot-clé suivi d'origine ; relation Prisma `keywordRef` (côté `SeoKeyword` : `paaQuestions`). |
| `keyword` | `String` | Texte du mot-clé, minuscules, espaces normalisés. |
| `question` | `String` | Question telle qu'affichée par Google. |
| `locationCode` | `Int?` | Code lieu DataForSEO. |
| `languageCode` | `String?` | `fr`… |
| `firstSeenAt` / `lastSeenAt` | `DateTime`, défaut maintenant | |
| `seenCount` | `Int`, défaut 1 | Nombre de relevés où la question est apparue. |

Unique : `(siteId, keyword, question)` → utiliser `upsert` sur `siteId_keyword_question` (incrémenter `seenCount`, mettre à jour
`lastSeenAt`). Index : `(keywordId)`.

### `SeoCtrCurve` (nouvelle table) — courbe de clics calibrée

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade) | |
| `device` | `String` | `all` \| `desktop` \| `mobile` |
| `points` | `String` (JSON) | Tableau de **20 nombres**, CTR en fraction 0..1 des positions 1 à 20 (indice 0 = position 1). |
| `sampleImpressions` | `Int`, défaut 0 | Impressions de l'échantillon. |
| `computedAt` | `DateTime`, défaut maintenant | |

Unique : `(siteId, device)` → `upsert` sur `siteId_device`. Vidée par la purge Search Console (voir plus haut).

### `SeoKeyword` : libellé du lieu

**Déjà existant** : `SeoKeyword.locationLabel String?` (« libellé du lieu, pour l'affichage »), à côté de `locationCode`. Rien
d'ajouté : utilisez ce champ.

---

## Lot 3 — Search Console et contenus

### `Site` (colonne ajoutée)

| Champ | Type | Contenu |
|---|---|---|
| `brandTerms` | `String?` | JSON : tableau de termes de marque **en minuscules** (`["alliance consultants","alliance"]`). `null` = aucun terme saisi (aucune requête n'est alors classée « de marque »). |

---

## Lot 4 — Backlinks et concurrents

### `SeoCompetitorSnapshot` (nouvelle table) — instantané mensuel d'un concurrent

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade) | |
| `domain` | `String` | Comme `SiteCompetitor.domain` (sans protocole ni `www.`). |
| `month` | `String` | `AAAA-MM`. |
| `organicTraffic` | `Float?` | Trafic organique mensuel estimé. |
| `keywordsCount` | `Int?` | Mots-clés positionnés. |
| `top3` / `top10` | `Int?` | Mots-clés en positions 1-3 / 1-10. |
| `authority` | `Int?` | Autorité 0-100. |
| `referringDomains` | `Int?` | Domaines référents. |
| `capturedAt` | `DateTime`, défaut maintenant | |

Unique : `(siteId, domain, month)` → `upsert` sur `siteId_domain_month`. Métrique `null` = inconnue à la capture (ne pas écrire 0).
Le domaine du site lui-même peut aussi y être relevé (même table) si le lot en a besoin pour comparer.

### `SeoCompetitorPage` (nouvelle table) — veille des pages par différence de sitemap

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade) | |
| `domain` | `String` | Domaine du concurrent. |
| `url` | `String` | URL complète normalisée. |
| `title` | `String?` | Titre s'il a été lu. |
| `firstSeenAt` / `lastSeenAt` | `DateTime`, défaut maintenant | |

Unique : `(siteId, url)`. Index : `(siteId, domain, firstSeenAt)` (nouvelles pages d'un concurrent).

### `SiteCompetitor` (colonnes ajoutées, facultatives)

| Champ | Type | Contenu |
|---|---|---|
| `sitemapUrl` | `String?` | Sitemap suivi ; `null` = à découvrir. |
| `sitemapCheckedAt` | `DateTime?` | Dernier contrôle. |
| `sitemapStatus` | `String?` | `ok` \| `not_found` \| `error` |

### `SeoDisavow` (nouvelle table) — désaveu

| Champ | Type | Contenu |
|---|---|---|
| `id` | `String` (cuid) | |
| `siteId` | `String` → `Site` (cascade) | |
| `type` | `String` | `domain` \| `url` |
| `value` | `String` | Domaine (sans protocole ni `www.`) ou URL complète. |
| `note` | `String?` | Motif libre. |
| `createdAt` | `DateTime`, défaut maintenant | |

Unique : `(siteId, type, value)`.

---

## Lot 5 — Rédaction et publication

### `SeoWritingDocument` (colonnes ajoutées, toutes facultatives)

| Champ | Type | Contenu |
|---|---|---|
| `authorName` | `String?` | Auteur affiché de l'article. **Ne pas confondre** avec `author` (existant, défaut `"vous"`) qui désigne l'utilisateur de l'outil. |
| `authorBio` | `String?` | Courte biographie. |
| `sources` | `String?` | JSON : `[{ "titre": string, "url": string }]`. |
| `slug` | `String?` | Minuscules, tirets, sans barre oblique. |
| `structuredData` | `String?` | JSON-LD généré (texte JSON : un objet ou un tableau d'objets). |
| `seoTitle` | `String?` | Balise `<title>` retenue. `title` (existant) reste le titre/H1 du document. |
| `metaDescription` | `String?` | Méta-description retenue. |

Vérifié : aucun titre SEO ni méta-description n'existait sur le document (le `brief` JSON n'en contient pas).

### `SeoWritingProfile` (colonnes ajoutées) — auteur par défaut du site

| Champ | Type | Contenu |
|---|---|---|
| `authorName` | `String?` | Nom de l'auteur par défaut (nom demandé : « auteur par défaut »). |
| `authorBio` | `String?` | Biographie de l'auteur par défaut. |

---

## Lot 6 — IA et terrain

### `SeoAiPrompt` (colonne ajoutée)

| Champ | Type | Contenu |
|---|---|---|
| `persona` | `String?` | Profil de la personne qui pose la question (texte libre). |

### `SeoAiVisibilityResult` (colonnes ajoutées)

| Champ | Type | Contenu |
|---|---|---|
| `sentiment` | `String?` | `positive` \| `neutral` \| `negative` ; `null` = non évalué. |
| `brandRank` | `Int?` | Rang de la marque parmi les marques citées dans le texte (1 = première) ; `null` = non citée ou non évalué. |

### `SeoAiVisibilitySchedule` (nouvelle table) — planification de la visibilité IA

| Champ | Type | Contenu |
|---|---|---|
| `id` | `String` (cuid) | |
| `siteId` | `String` **unique** → `Site` (cascade) | Relation Prisma côté `Site` : `aiVisibilityPlan`. |
| `frequency` | `String`, défaut `"none"` | `none` \| `weekly` \| `monthly` |
| `day` | `Int`, défaut 1 | `weekly` : 1 = lundi … 7 = dimanche ; `monthly` : jour du mois 1 à 28. |
| `maxCostUsd` | `Float?` | Coût maximal d'un relevé, en dollars. `null` = aucun plafond fixé. |
| `lastRunAt` / `nextRunAt` | `DateTime?` | Dernier passage / prochain passage prévu. |
| `lastRunId` | `String?` | `SeoAiVisibilityRun` lancé en dernier (sans clé étrangère). |
| `lastError` | `String?` | Motif du dernier refus ou échec, en français, sans secret. |
| `createdAt` / `updatedAt` | `DateTime` | |

Index : `(nextRunAt)`. Règle prudente recommandée : **ne lancer aucun relevé automatique tant que `maxCostUsd` est `null`** (à
confirmer avec le superviseur), et ne jamais dépasser le plafond mensuel IA existant (`SeoAiSettings`).

### `SeoBotVisitDay` (nouvelle table) — passages des robots, tous robots

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade, vidée par lots) | |
| `day` | `String` | `AAAA-MM-JJ` (UTC). |
| `bot` | `String` | Nom canonique : `GPTBot`, `ClaudeBot`, `PerplexityBot`, `OAI-SearchBot`, `Bingbot`, `Googlebot`… (liste fermée dans le code du lot). |
| `path` | `String` | Chemin **sans paramètres** (`/tarifs`). |
| `status` | `Int` | Code HTTP. |
| `hits` | `Int`, défaut 0 | Nombre de passages. |

Unique : `(siteId, day, bot, path, status)` → `upsert` avec `hits: { increment: n }`. Index : `(siteId, bot, day)`.
Ni adresse IP, ni user-agent brut, ni paramètres d'URL. **`SeoCollectionRobotDay` existe déjà et n'est pas modifiée** : ne pas
l'utiliser pour ce besoin.

### `SeoAiReferralDay` (nouvelle table) — visites venues des assistants IA

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade) | |
| `day` | `String` | `AAAA-MM-JJ`. |
| `source` | `String` | `chatgpt` \| `perplexity` \| `gemini` \| `copilot` \| `claude` \| `other` |
| `visits` | `Int`, défaut 0 | |

Unique : `(siteId, day, source)`.

### IndexNow

- `Site.indexNowKey` : `String?` — clé IndexNow du site (publique : servie à la racine du site). `null` = non configuré.
- `SeoIndexNowSubmission` (nouvelle table) — journal des envois :

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade) | |
| `urlCount` | `Int` | Nombre d'URL envoyées. |
| `urlsSample` | `String` (JSON), défaut `"[]"` | Échantillon **borné** des URL (20 au plus conseillé). |
| `httpStatus` | `Int?` | Code HTTP de la réponse ; `null` = pas de réponse. |
| `ok` | `Boolean`, défaut `false` | |
| `error` | `String?` | Motif en français, borné, sans secret. |
| `createdAt` | `DateTime`, défaut maintenant | |

Index : `(siteId, createdAt)`.

### Vitesse réelle mesurée chez les visiteurs (Web Vitals)

- `Site.webVitalsKey` : `String?` **unique** — clé publique du script de mesure (présente dans le HTML du site, ce n'est pas un
  secret). Plusieurs sites peuvent ne pas en avoir (`null`). Recherche : `prisma.site.findUnique({ where: { webVitalsKey } })`.
- `SeoWebVitalDay` (nouvelle table) :

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade, vidée par lots) | |
| `day` | `String` | `AAAA-MM-JJ` (UTC). |
| `path` | `String` | Chemin sans paramètres. |
| `device` | `String` | `desktop` \| `mobile` \| `tablet` |
| `metric` | `String` | `LCP` \| `INP` \| `CLS` \| `FCP` \| `TTFB` |
| `p75` | `Float` | 75e centile : millisecondes (LCP, INP, FCP, TTFB), score sans unité (CLS). |
| `goodCount` / `needsImprovementCount` / `poorCount` | `Int`, défaut 0 | Mesures bonnes / à améliorer / mauvaises. |
| `samples` | `Int`, défaut 0 | Total des mesures. |

Unique : `(siteId, day, path, device, metric)`. Index : `(siteId, metric, day)`.

---

## Lot 7 — Pilotage

### `SeoSiteAlertSettings` (colonnes ajoutées)

| Champ | Type | Contenu |
|---|---|---|
| `emailEnabled` | `Boolean`, défaut `false` | Alertes envoyées aussi par e-mail. Désactivé pour toutes les lignes existantes. |
| `emailTo` | `String?` | Destinataire ; `null` = aucun (pas d'envoi même si `emailEnabled`). |

### `SeoIdea` (colonne ajoutée)

| Champ | Type | Contenu |
|---|---|---|
| `opportunityScore` | `Float?` | Score d'opportunité ; `null` = non calculé (trier les `null` en dernier). |

---

## Récapitulatif de la migration

- 11 `CREATE TABLE` : `SeoChartAnnotation`, `SeoPaaQuestion`, `SeoCtrCurve`, `SeoCompetitorSnapshot`, `SeoCompetitorPage`,
  `SeoDisavow`, `SeoAiVisibilitySchedule`, `SeoBotVisitDay`, `SeoAiReferralDay`, `SeoIndexNowSubmission`, `SeoWebVitalDay`.
- 17 `CREATE INDEX` (dont 10 uniques), tous sur les nouvelles tables, sauf `Site_webVitalsKey_key` (unicité de la nouvelle colonne).
- 28 `ALTER TABLE … ADD COLUMN`, tous facultatifs sauf `SeoSiteAlertSettings.emailEnabled` (`NOT NULL DEFAULT false`).
- Aucun `DROP`, aucune table recréée, aucun index existant modifié, aucune donnée écrite.
- Test de garde : `src/lib/seo/rivaliser-migration.integration.test.ts`.
