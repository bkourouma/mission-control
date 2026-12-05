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

## Lot 1 : Audit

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

## Lot 2 : Positions et mots-clés

### `SeoChartAnnotation` (nouvelle table) : annotations des courbes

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

### `SeoPaaQuestion` (nouvelle table) : « Autres questions posées »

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

### `SeoCtrCurve` (nouvelle table) : courbe de clics calibrée

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade) | |
| `device` | `String` | `all` \| `desktop` \| `mobile` |
| `points` | `String` (JSON) | Tableau de **20 nombres**, CTR en fraction 0..1 des positions 1 à 20 (indice 0 = position 1). |
| `sampleImpressions` | `Int`, défaut 0 | Impressions de l'échantillon. |
| `computedAt` | `DateTime`, défaut maintenant | |

Unique : `(siteId, device)` → `upsert` sur `siteId_device`. Vidée par la purge Search Console (voir plus haut).

Écart connu entre les deux lectures de la courbe, laissé tel quel pour ne changer aucun gain : au-delà de la position 20, Search Console (`ctrFromCurve`, `src/lib/seo/rank-ctr.ts`) plafonne le taux à la valeur du point 20, alors que les Actions (`src/lib/seo/actions/opportunity.ts`) gardent la courbe standard sans plafond ; une courbe de plus de 20 points est tronquée par les Actions et refusée par Search Console.

### `SeoKeyword` : libellé du lieu

**Déjà existant** : `SeoKeyword.locationLabel String?` (« libellé du lieu, pour l'affichage »), à côté de `locationCode`. Rien
d'ajouté : utilisez ce champ.

---

## Lot 3 : Search Console et contenus

### `Site` (colonne ajoutée)

| Champ | Type | Contenu |
|---|---|---|
| `brandTerms` | `String?` | JSON : tableau de termes de marque **en minuscules** (`["alliance consultants","alliance"]`). `null` = aucun terme saisi (aucune requête n'est alors classée « de marque »). |

---

## Lot 4 : Backlinks et concurrents

### `SeoCompetitorSnapshot` (nouvelle table) : instantané mensuel d'un concurrent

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

### `SeoCompetitorPage` (nouvelle table) : veille des pages par différence de sitemap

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

### `SeoDisavow` (nouvelle table) : désaveu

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

## Lot 5 : Rédaction et publication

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

### `SeoWritingProfile` (colonnes ajoutées) : auteur par défaut du site

| Champ | Type | Contenu |
|---|---|---|
| `authorName` | `String?` | Nom de l'auteur par défaut (nom demandé : « auteur par défaut »). |
| `authorBio` | `String?` | Biographie de l'auteur par défaut. |

---

## Lot 6 : IA et terrain

### `SeoAiPrompt` (colonne ajoutée)

| Champ | Type | Contenu |
|---|---|---|
| `persona` | `String?` | Profil de la personne qui pose la question (texte libre). |

### `SeoAiVisibilityResult` (colonnes ajoutées)

| Champ | Type | Contenu |
|---|---|---|
| `sentiment` | `String?` | `positive` \| `neutral` \| `negative` ; `null` = non évalué. |
| `brandRank` | `Int?` | Rang de la marque parmi les marques citées dans le texte (1 = première) ; `null` = non citée ou non évalué. |

### `SeoAiVisibilitySchedule` (nouvelle table) : planification de la visibilité IA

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

### `SeoBotVisitDay` (nouvelle table) : passages des robots, tous robots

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

### `SeoAiReferralDay` (nouvelle table) : visites venues des assistants IA

| Champ | Type | Contenu |
|---|---|---|
| `id` | `Int` (auto) | |
| `siteId` | `String` → `Site` (cascade) | |
| `day` | `String` | `AAAA-MM-JJ`. |
| `source` | `String` | `chatgpt` \| `perplexity` \| `gemini` \| `copilot` \| `claude` \| `other` |
| `visits` | `Int`, défaut 0 | |

Unique : `(siteId, day, source)`.

### IndexNow

- `Site.indexNowKey` : `String?` : clé IndexNow du site (publique : servie à la racine du site). `null` = non configuré.
- `SeoIndexNowSubmission` (nouvelle table) : journal des envois :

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

- `Site.webVitalsKey` : `String?` **unique** : clé publique du script de mesure (présente dans le HTML du site, ce n'est pas un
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

## Lot 7 : Pilotage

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
- 17 index : 7 `CREATE INDEX` et 10 `CREATE UNIQUE INDEX`, tous sur les nouvelles tables, sauf `Site_webVitalsKey_key` (unicité de la nouvelle colonne).
- 26 colonnes ajoutées, par 26 `ALTER TABLE … ADD COLUMN` (une colonne par instruction), toutes facultatives sauf `SeoSiteAlertSettings.emailEnabled` (`NOT NULL DEFAULT false`). Par table : `AuditPage` 4, `SiteAudit` 1, `SeoAiPrompt` 1, `SeoAiVisibilityResult` 2, `SeoIdea` 1, `SeoWritingDocument` 7, `SeoWritingProfile` 2, `Site` 3 (`brandTerms`, `indexNowKey`, `webVitalsKey`), `SeoSiteAlertSettings` 2, `SiteCompetitor` 3.
- Aucun `DROP`, aucune table recréée (pas de technique « new_ » de Prisma dans ce fichier : 11 `CREATE TABLE` = 11 vraies nouvelles tables), aucun index existant modifié, aucune donnée écrite.
- Test de garde : `src/lib/seo/rivaliser-migration.integration.test.ts` (il vérifie les 17 index).

Méthode de comptage : `grep -c "^CREATE TABLE"`, `grep -c "^CREATE INDEX"`, `grep -c "^CREATE UNIQUE INDEX"` et `grep -c "^ALTER TABLE .* ADD COLUMN"` sur le fichier de migration, avec l'ancre `^` pour ne pas compter les lignes de commentaire qui citent ces mots. Un `grep -c "ADD COLUMN"` sans ancre donne 28 à cause de deux lignes de commentaire (ligne 2, l'en-tête, et ligne 40, avant l'ajout de `SeoSiteAlertSettings.emailEnabled`) ; c'était l'erreur de la version précédente de ce document, qui annonçait 28 colonnes.

---

## Usage des données depuis les lots 10 à 13 (sans changement de schéma)

Aucune colonne ni table n'a été ajoutée depuis la migration (la seule migration du chantier reste `20261205090000_seo_rivaliser_fondations`). Les lots 10 à 13 ont précisé la façon d'écrire et de lire des champs existants. Tout ce qui suit est tiré du code.

- **Tâche née d'un problème d'audit** : `SeoTask.sourceKind = "audit_issue"` et `sourceId = "check:<identifiant du contrôle>"` (par exemple `check:title-missing`, ou `check:custom:<id>` pour un contrôle personnalisé), plafonné à 100 caractères (`src/lib/seo/actions/tasks.ts`). L'identifiant est celui du contrôle, pas d'une occurrence : les occurrences sont recréées à chaque calcul de l'audit. Il y a au plus une tâche non faite par contrôle et par site. Les anciennes tâches dont `sourceId` est un nombre (identifiant d'une occurrence) sont encore reconnues : si leur occurrence a le même `checkId`, elles comptent comme la tâche du contrôle.
- **Priorité d'une idée d'audit** : plafonnée par la gravité (ERROR : haute au plus, WARNING : moyenne, NOTICE : basse), puis abaissée d'un cran si les pages touchées pèsent moins de 1 % des impressions du site (`src/lib/seo/actions/generators-audit.ts`). Ce n'est pas stocké en plus : la priorité va dans `SeoIdea` / `SeoTask` comme avant.
- **Score de spam d'un domaine ou d'un lien (backlinks)** : il n'a pas de colonne. `SeoBacklink` et `SeoReferringDomain` n'ont pas de champ de score ; le score est dérivé à la lecture de la réponse mise en cache du dernier relevé (`SeoLabsCache`, vue par `src/lib/seo/backlinks/spam-scores.ts`). Cache absent, illisible ou en erreur : score `null`, affiché comme un tiret, jamais d'appel payant. Le cache est lu même périmé.
- **Rétention de 13 mois des données de terrain** : `SeoWebVitalDay` et `SeoBotVisitDay` sont purgées par le worker (`pruneSeoFieldData`, `src/lib/seo/field-retention.ts`) : les lignes dont `day` est antérieur au même quantième 13 mois plus tôt sont supprimées, par lots de 5 000, au démarrage du worker puis une fois par jour. Les écrans ne lisent que 90 jours. Ne pas compter sur un historique plus ancien dans ces deux tables.
- **Jour en cours des passages de robots** : les totaux et la courbe de `SeoBotVisitDay` ne comptent que des jours pleins (UTC) jusqu'à hier (`src/lib/seo/bots/read.ts`). Le jour en cours existe en base mais n'entre pas dans les totaux ; seul « Dernier passage » le prend en compte. Les jours où des passages ont été regroupés sous « (autres pages) » (plafond de 200 pages distinctes par jour) sont comptés à la lecture (`groupedDays`) pour avertir sous « Pages importantes jamais lues ».
- **Instantanés mensuels des concurrents** : `SeoCompetitorSnapshot` peut contenir une ligne dont `domain` est le domaine du site lui-même, à côté de ceux de ses concurrents suivis (`domainsToRefresh`, `src/lib/seo/competitors-history.ts`). Le site n'est relevé que s'il a au moins un concurrent suivi. Les lignes sont écrites par le relevé mensuel automatique (seulement si `SEO_COMPETITOR_HISTORY_AUTO=1`) ou à l'ouverture de la vue d'un domaine.
- **Désaveu** : `SeoDisavow.value` est normalisé à l'écriture (domaine en minuscules et en punycode ; pour une adresse, seul l'hôte est normalisé) (`src/lib/seo/backlinks/disavow.ts`).
- **Tonalité IA** : `SeoAiVisibilityResult.sentiment` n'est lue à l'écran que si `brandRank` n'est pas `null`, c'est-à-dire si la marque est nommée dans la réponse (`effectiveSentiment`, `src/lib/seo/ai-visibility/brand-insights.ts`). La valeur stockée n'est pas modifiée.
- **Alertes de trafic** : le suivi des e-mails d'alerte n'a pas de colonne dédiée : il passe par le journal `AlertLog`, avec des clés `seomail:<id de l'alerte>` (et `seomail:batch:<siteId>:<millisecondes>` pour la limite horaire par site) (`src/lib/seo/alerts/email-logic.ts`). Une alerte déjà envoyée ne repart pas, même si le journal contient beaucoup de lignes d'autres sites. Les hausses ne partent jamais par WhatsApp ni par e-mail, elles restent visibles à l'écran.
- **JSON-LD d'un texte** : `SeoWritingDocument.structuredData` : le JSON-LD enregistré n'est ajouté au contenu WordPress que sur demande (case « Inclure les données structurées »), et la publication automatique refuse un brouillon qui en contient (`src/lib/seo/operations/publication.ts`).
